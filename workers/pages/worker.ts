/**
 * The page Worker: the only door to the page files in Cloudflare R2. It serves a
 * file when the address carries a fresh pass, or when Convex says the address is
 * open. It takes writes only from our own Convex deployment. It keeps no list of
 * pages and knows nothing about Tickets. See docs/page-files.md.
 */
import { PAGE_FOLDER, pageViewPath, readPass, type PageView } from "../../shared/page-pass";
import { checkRequest, signRequest } from "../../shared/signing";
import { isPageHtml, normalizePagePath, pageSecurityHeaders, sha256Hex, TEMPLATE_SANDBOX } from "../../shared/ticket-pages";

/** The few things we use of Cloudflare's R2 binding. */
type StoredFile = { size: number; httpEtag: string; httpMetadata?: { contentType?: string }; body?: ReadableStream };
type Bucket = {
  get(name: string, options: { onlyIf: Headers }): Promise<StoredFile | null>;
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

/** May this address open, and what does it show? Convex decides; the answer counts for a minute. */
async function ask(env: PageWorkerEnv, key: string): Promise<PageView | null> {
  const now = Date.now(), known = remembered.get(key);
  if (known && known.until > now) return known.view;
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

async function serve(request: Request, url: URL, env: PageWorkerEnv) {
  const [, , segment = "", ...rest] = url.pathname.split("/");
  const locked = pageSecurityHeaders(url.origin, "invalid");
  const address = await readPass(env.PAGE_FILES_SECRET, segment);
  let path: string;
  try { path = normalizePagePath(rest.map(decodeURIComponent).join("/")); } catch { return closed(locked, 404); }
  if (!address) return closed(locked, 404);
  let view: PageView | null;
  if (address.pass && address.pass.until * 1000 > Date.now()) view = address.pass;
  else try { view = await ask(env, address.key); } catch (error) {
    console.error("page view check failed", error instanceof Error ? error.message : error);
    return closed(locked, 503);
  }
  if (!view || !PAGE_FOLDER.test(view.folder)) return closed(locked, 404);

  const file = await env.PAGES.get(`${view.folder}/${path}`, { onlyIf: request.headers });
  if (!file) return closed(locked, 404);
  const headers = pageSecurityHeaders(url.origin, segment, view.frames, TEMPLATE_SANDBOX);
  // Pictures are named after their content, so a stored copy is always right. The page itself is never stored.
  if (!isPageHtml(path)) headers["Cache-Control"] = "private, max-age=3600, immutable";
  headers["ETag"] = file.httpEtag;
  if (!file.body) return new Response(null, { status: 304, headers });
  return new Response(file.body, { headers: { ...headers, "Content-Type": file.httpMetadata?.contentType ?? "application/octet-stream", "Content-Length": String(file.size) } });
}

const refuse = (status: number) => new Response(null, { status });

/** `PUT /files/{folder}/{path}` stores one file. `DELETE /files/{folder}` removes the files named in its body. */
async function change(request: Request, url: URL, env: PageWorkerEnv) {
  const signed = await checkRequest(env.PAGE_FILES_SECRET, request);
  if (!signed) return refuse(403);
  let name: string;
  try { name = url.pathname.slice("/files/".length).split("/").map(decodeURIComponent).join("/"); } catch { return refuse(400); }
  const folder = name.split("/").slice(0, 3).join("/");
  if (!PAGE_FOLDER.test(folder)) return refuse(400);
  const inFolder = (path: string) => `${folder}/${normalizePagePath(path)}`;
  if (request.method === "PUT") {
    if (Number(request.headers.get("content-length") ?? Infinity) > MAX_FILE_BYTES) return refuse(413);
    const contentType = request.headers.get("content-type") ?? "application/octet-stream";
    try { name = inFolder(name.slice(folder.length + 1)); } catch { return refuse(400); }
    // R2 compares the content with the signed hash and stores nothing when they differ.
    try { await env.PAGES.put(name, request.body, { sha256: signed.sha256, httpMetadata: { contentType } }); } catch (error) {
      console.error("page file not stored", error instanceof Error ? error.message : error);
      return refuse(422);
    }
    return refuse(201);
  }
  const body = await request.arrayBuffer();
  if (await sha256Hex(body) !== signed.sha256) return refuse(422);
  let names: string[];
  try { names = (JSON.parse(new TextDecoder().decode(body)) as string[]).map(inFolder); } catch { return refuse(400); }
  if (names.length) await env.PAGES.delete(names);
  return refuse(204);
}

export default {
  async fetch(request: Request, env: PageWorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/files/") && ["PUT", "DELETE"].includes(request.method)) return await change(request, url, env);
    if (url.pathname.startsWith("/p/") && request.method === "GET") return await serve(request, url, env);
    return refuse(url.pathname.startsWith("/p/") || url.pathname.startsWith("/files/") ? 405 : 404);
  },
};
