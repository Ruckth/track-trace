/**
 * The page Worker: the only door to the page files in Cloudflare R2. It serves a
 * file when the address carries a fresh pass, or when Convex says the address is
 * open. It takes writes only from our own Convex deployment. It keeps no list of
 * pages and knows nothing about Tickets. See docs/page-files.md.
 */
import { PAGE_FOLDER, pageViewPath, readPass, WORK_FOLDER, type PageView } from "../../shared/page-pass";
import { checkRequest, isOtherContent, signRequest } from "../../shared/signing";
import { encodePagePath, isPageHtml, normalizePagePath, PAGE_SOURCE, pageSecurityHeaders, sha256Hex, SPOT_STYLE, TEMPLATE_SANDBOX } from "../../shared/ticket-pages";

/** The few things we use of Cloudflare's R2 binding. */
type StoredFile = { size: number; httpEtag: string; httpMetadata?: { contentType?: string }; body?: ReadableStream };
type Bucket = {
  get(name: string, options?: { onlyIf: Headers }): Promise<StoredFile | null>;
  put(name: string, body: ReadableStream | null, options: { sha256: string; httpMetadata: { contentType: string } }): Promise<unknown>;
  delete(names: string[]): Promise<void>;
};
export type PageWorkerEnv = {
  PAGES: Bucket;
  /** The same secret as in Convex. */
  PAGE_FILES_SECRET: string;
  CONVEX_SITE_URL: string;
  /** How long an answer from Convex counts, in seconds. Shorter only in tests. */
  REMEMBER_SECONDS?: string;
};

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_REMEMBERED = 5_000;
/** Answers from Convex, for this copy of the Worker only. */
const remembered = new Map<string, { until: number; view: PageView | null }>();

/**
 * May this address open, and what does it show? Convex decides; for the files of a page the answer counts for a
 * minute. The page itself asks every time, so a page that was taken back is gone at once.
 */
async function ask(env: PageWorkerEnv, key: string, every: boolean): Promise<PageView | null> {
  const now = Date.now(), known = remembered.get(key);
  if (!every && known && known.until > now) return known.view;
  const path = pageViewPath(key);
  const response = await fetch(`${env.CONVEX_SITE_URL.replace(/\/+$/, "")}${path}`, {
    headers: await signRequest(env.PAGE_FILES_SECRET, { method: "GET", path }), redirect: "manual", signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok && response.status !== 404) throw new Error(`Convex answered ${response.status}`);
  const view = response.ok ? await response.json() as PageView : null;
  if (remembered.size >= MAX_REMEMBERED) remembered.clear();
  remembered.set(key, { until: now + Number(env.REMEMBER_SECONDS ?? 60) * 1000, view });
  return view;
}

function closed(headers: Record<string, string>, status: 404 | 503) {
  return new Response(status === 404 ? "This page is not available." : "This page cannot open right now. Try again.", {
    status, headers: { ...headers, "Content-Type": "text/plain; charset=utf-8", ...(status === 503 ? { "Retry-After": "2" } : {}) },
  });
}

/** `/p/{address}` opens the first file of the page, and `/p/{address}/folder/` the `index.html` in it. */
async function serve(request: Request, url: URL, env: PageWorkerEnv) {
  const [, , segment = "", ...rest] = url.pathname.split("/");
  const locked = pageSecurityHeaders(url.origin, "invalid"), first = rest.join("") === "";
  const address = await readPass(env.PAGE_FILES_SECRET, segment);
  let path = "";
  try { if (!first) path = normalizePagePath(rest.map(decodeURIComponent).join("/").replace(/\/$/, "/index.html")); } catch { return closed(locked, 404); }
  if (!address) return closed(locked, 404);
  let view: Omit<PageView, "entry"> & { entry?: string } | null;
  if (address.pass && address.pass.until * 1000 > Date.now() && !first) view = address.pass;
  else try { view = await ask(env, address.key, isPageHtml(path)); } catch (error) {
    console.error("page view check failed", error instanceof Error ? error.message : error);
    return closed(locked, 503);
  }
  if (!view || !PAGE_FOLDER.test(view.folder)) return closed(locked, 404);

  const headers = pageSecurityHeaders(url.origin, segment, view.frames, view.drawn ? TEMPLATE_SANDBOX : undefined);
  if (first) return new Response(null, { status: 302, headers: { ...headers, Location: `/p/${segment}/${encodePagePath(view.entry ?? "")}` } });
  const file = await env.PAGES.get(`${view.folder}/${path}`, { onlyIf: request.headers });
  if (!file) return closed(locked, 404);
  // The files behind an address never change, except when a page we draw gets a new version. Its pictures are
  // named after their content, so a stored copy is always right. The page itself is never stored.
  if (!isPageHtml(path)) headers["Cache-Control"] = "private, max-age=3600, immutable";
  headers["ETag"] = file.httpEtag;
  if (!file.body) return new Response(null, { status: 304, headers });
  headers["Content-Type"] = file.httpMetadata?.contentType ?? "application/octet-stream";
  // Staff jump from a step to a place in an agent's page. Our own pages mark the place themselves.
  if (view.frames.length && !view.drawn && isPageHtml(path)) return new Response(file.body.pipeThrough(ending(SPOT_STYLE)), { headers });
  return new Response(file.body, { headers: { ...headers, "Content-Length": String(file.size) } });
}

/** Lets a file through and adds a text at its end. */
const ending = (text: string) => new TransformStream<Uint8Array, Uint8Array>({ flush(controller) { controller.enqueue(new TextEncoder().encode(text)); } });

const refuse = (status: number) => new Response(null, { status });

/** The name in the bucket, or `null` for a name we do not make. */
function storedName(folder: string, path: string) {
  if (folder === WORK_FOLDER) return /^[0-9a-f]{32}$/.test(path) ? `${folder}/${path}` : null;
  if (!PAGE_FOLDER.test(folder)) return null;
  try { return `${folder}/${path === PAGE_SOURCE ? path : normalizePagePath(path)}`; } catch { return null; }
}

/**
 * Only for Convex: `PUT /files/{folder}/{path}` stores one file, `GET` reads one back,
 * and `DELETE /files/{folder}` removes the files named in its body.
 */
async function keep(request: Request, url: URL, env: PageWorkerEnv) {
  const signed = await checkRequest(env.PAGE_FILES_SECRET, request);
  if (!signed) return refuse(403);
  let parts: string[];
  try { parts = url.pathname.slice("/files/".length).split("/").map(decodeURIComponent); } catch { return refuse(400); }
  const depth = parts[0] === WORK_FOLDER ? 1 : 3, folder = parts.slice(0, depth).join("/");
  if (request.method === "DELETE") {
    const body = await request.arrayBuffer();
    if (await sha256Hex(body) !== signed.sha256) return refuse(422);
    let names: (string | null)[];
    try { names = (JSON.parse(new TextDecoder().decode(body)) as string[]).map(path => storedName(folder, path)); } catch { return refuse(400); }
    if (parts.length !== depth || names.includes(null)) return refuse(400);
    if (names.length) await env.PAGES.delete(names as string[]);
    return refuse(204);
  }
  const name = storedName(folder, parts.slice(depth).join("/"));
  if (!name) return refuse(400);
  if (request.method === "GET") {
    const file = await env.PAGES.get(name);
    return file?.body ? new Response(file.body, { headers: { "Content-Type": "application/octet-stream", "Content-Length": String(file.size), "Cache-Control": "no-store" } }) : refuse(404);
  }
  if (Number(request.headers.get("content-length") ?? Infinity) > MAX_FILE_BYTES) return refuse(413);
  const contentType = request.headers.get("content-type") ?? "application/octet-stream";
  // R2 compares the content with the signed hash and stores nothing when they differ.
  try { await env.PAGES.put(name, request.body, { sha256: signed.sha256, httpMetadata: { contentType } }); } catch (error) {
    console.error("page file not stored", error instanceof Error ? error.message : error);
    return refuse(isOtherContent(error) ? 422 : 503);
  }
  return refuse(201);
}

export default {
  async fetch(request: Request, env: PageWorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/files/") && ["GET", "PUT", "DELETE"].includes(request.method)) return await keep(request, url, env);
    if (url.pathname.startsWith("/p/") && request.method === "GET") return await serve(request, url, env);
    return refuse(url.pathname.startsWith("/p/") || url.pathname.startsWith("/files/") ? 405 : 404);
  },
};
