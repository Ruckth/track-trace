/**
 * The app Worker: it serves the app, and it is the only door to the photos and videos
 * of Tickets in Cloudflare R2. It stores a file when its grant from Convex is good and the file
 * is what the grant says. It shows a file when Convex says this person may read
 * this Ticket. Screenshots from LINE are here too, for staff only. The one thing it
 * shows to anyone is a chosen picture for a LINE group. It keeps no list
 * and knows nothing else. See docs/media-files.md.
 */
import {
  GRANT_HEADER, LINE_BYTES, LINE_FILE, lineViewPath, makeReceipt, MEDIA_KEY, MEDIA_PARTS, mediaObject, mediaViewPath, PIECE_BYTES, readGrant, readMediaAddress, SMALL_BYTES, SMALL_PIXELS,
  type LineView, type MediaGrant, type MediaViewer,
} from "../../shared/media-pass";
import { CHAT_FILE, CHAT_PICTURE_BYTES, CHAT_PICTURE_PATH, CHAT_PICTURE_SIDE, chatFile, chatPictureCheckPath } from "../../shared/chat-picture";
import { isMediaType, isVideoStart } from "../../shared/media-policy";
import { assertPreparedRaster } from "../../shared/raster-structure";
import { checkRequest, isOtherContent, signRequest } from "../../shared/signing";
import { sha256Hex } from "../../shared/ticket-pages";

/** The few things we use of Cloudflare's R2 binding. */
type Stored = { size: number; httpEtag: string; httpMetadata?: { contentType?: string }; body?: ReadableStream; arrayBuffer?(): Promise<ArrayBuffer> };
type Metadata = { httpMetadata: { contentType: string } };
type Pieces = { uploadId: string; abort(): Promise<void>; uploadPart(number: number, body: ReadableStream): Promise<{ etag: string }>; complete(parts: { partNumber: number; etag: string }[]): Promise<Stored> };
type Bucket = {
  head(name: string): Promise<Stored | null>;
  get(name: string, options?: { onlyIf?: Headers; range?: { offset: number; length: number } }): Promise<Stored | null>;
  put(name: string, body: ArrayBuffer | ReadableStream | string, options: Metadata & { onlyIf?: Headers; sha256?: string }): Promise<Stored | null>;
  delete(names: string[]): Promise<void>;
  createMultipartUpload(name: string, options: Metadata): Promise<Pieces>;
  resumeMultipartUpload(name: string, uploadId: string): Pieces;
};
export type AppWorkerEnv = {
  MEDIA: Bucket;
  /** The built app. */
  ASSETS: { fetch(request: Request): Promise<Response> };
  /** The same secret as in Convex. */
  MEDIA_FILES_SECRET: string;
  CONVEX_SITE_URL: string;
  /** How long a yes from Convex counts, in seconds. Shorter only in tests. */
  REMEMBER_SECONDS?: string;
};

/** Stored bytes are shown as what they are and can never act as a page. */
const SAFE = {
  "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex",
  "Cross-Origin-Resource-Policy": "same-origin", "Content-Security-Policy": "default-src 'none'; sandbox; frame-ancestors 'none'",
};
const answer = (status: number, body?: object) => new Response(body ? JSON.stringify(body) : null, {
  status, headers: { ...SAFE, "Cache-Control": "no-store", ...(body ? { "Content-Type": "application/json" } : {}) },
});
const problem = (what: string, error: unknown) => console.error(what, error instanceof Error ? error.message : error);

// ---------------------------------------------------------------------------
// Looking

const MAX_REMEMBERED = 5_000;
/** A no is asked again soon, so a person who just got access does not wait. */
const NO_SECONDS = 5;
/** Answers from Convex, for this copy of the Worker only. */
const remembered = new Map<string, { until: number; yes: boolean }>();

const askConvex = async (env: AppWorkerEnv, path: string, search = "", more: Record<string, string> = {}) => await fetch(`${env.CONVEX_SITE_URL.replace(/\/+$/, "")}${path}${search}`, {
  headers: { ...await signRequest(env.MEDIA_FILES_SECRET, { method: "GET", path }), ...more }, redirect: "manual", signal: AbortSignal.timeout(5_000),
});

/** May this person read this Ticket now? Convex decides; a yes counts for a minute. */
async function mayRead(env: AppWorkerEnv, viewer: MediaViewer) {
  const now = Date.now(), path = mediaViewPath(viewer), known = remembered.get(path);
  if (known && known.until > now) return known.yes;
  const response = await askConvex(env, path);
  if (!response.ok && response.status !== 404) throw new Error(`Convex answered ${response.status}`);
  const yes = response.ok, seconds = Number(env.REMEMBER_SECONDS ?? 60);
  if (remembered.size >= MAX_REMEMBERED) remembered.clear();
  remembered.set(path, { until: now + (yes ? seconds : Math.min(seconds, NO_SECONDS)) * 1000, yes });
  return yes;
}

/** `bytes=0-99`, `bytes=100-` and `bytes=-50`. Anything else gets the whole file. */
function readRange(header: string | null, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header ?? "");
  if (!match || !match[1] && !match[2]) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start <= end ? { start, end } : "outside" as const;
}

async function show(request: Request, url: URL, env: AppWorkerEnv) {
  const address = await readMediaAddress(env.MEDIA_FILES_SECRET, url.pathname);
  if (!address) return answer(404);
  const { key, size } = address, header = request.headers.get("range");
  const read = async () => {
    let name = mediaObject(key, size);
    // Players ask for parts of a video. The part depends on the size, so look at that first.
    if (header || request.method === "HEAD") {
      let known = await env.MEDIA.head(name);
      if (!known && size === "small") {
        known = await env.MEDIA.head(name = mediaObject(key, "file"));
        if (!isImage(known?.httpMetadata?.contentType ?? "")) known = null;
      }
      const range = known && header ? readRange(header, known.size) : null;
      if (!known || range === "outside" || request.method === "HEAD") return { file: known, range };
      if (range) return { file: await env.MEDIA.get(name, { range: { offset: range.start, length: range.end - range.start + 1 } }), range };
    }
    // A photo without a small picture stands for itself.
    const file = await env.MEDIA.get(name, { onlyIf: request.headers })
      ?? (size === "small" ? await env.MEDIA.get(mediaObject(key, "file"), { onlyIf: request.headers }) : null);
    // The still of a video is missing: nothing stands for it.
    if (file && size === "small" && !isImage(file.httpMetadata?.contentType ?? "")) { await file.body?.cancel(); return { file: null, range: null }; }
    return { file, range: null };
  };
  let yes: boolean, found: Awaited<ReturnType<typeof read>>;
  try { [yes, found] = await Promise.all([mayRead(env, address), read()]); } catch (error) {
    problem("media not shown", error);
    return new Response(null, { status: 503, headers: { ...SAFE, "Cache-Control": "no-store", "Retry-After": "2" } });
  }
  const { file, range } = found, type = file?.httpMetadata?.contentType ?? "";
  if (!yes || !file || !isMediaType(type)) {
    await file?.body?.cancel();
    return answer(404);
  }
  // A name is used once, so a stored copy is always right. Only this person's browser keeps one.
  const headers: Record<string, string> = { ...SAFE, "Cache-Control": "private, max-age=604800, immutable", "Content-Type": type, "ETag": file.httpEtag, "Accept-Ranges": "bytes" };
  if (range === "outside") return new Response(null, { status: 416, headers: { ...headers, "Cache-Control": "no-store", "Content-Range": `bytes */${file.size}` } });
  if (request.method === "HEAD") return new Response(null, { headers: { ...headers, "Content-Length": String(file.size) } });
  if (!file.body) return new Response(null, { status: 304, headers });
  if (!range) return new Response(file.body, { headers: { ...headers, "Content-Length": String(file.size) } });
  return new Response(file.body, { status: 206, headers: { ...headers, "Content-Length": String(range.end - range.start + 1), "Content-Range": `bytes ${range.start}-${range.end}/${file.size}` } });
}

/**
 * `GET /l/{media}?revision=`: a screenshot from a LINE group, for staff only. The app
 * sends the reader's sign-in, Convex checks everything again for every look, and
 * nobody keeps a copy.
 */
async function showLine(request: Request, url: URL, env: AppWorkerEnv) {
  const [, , media = "", ...rest] = url.pathname.split("/"), authorization = request.headers.get("authorization");
  if (rest.length || !/^[a-z0-9]{1,64}$/.test(media)) return answer(400);
  if (!authorization) return answer(401, { ok: false, code: "AUTH_REQUIRED" });
  try {
    const response = await askConvex(env, lineViewPath(media), url.search, { authorization });
    if (response.status >= 400 && response.status < 500) return answer(response.status, await response.json());
    if (response.status !== 200) throw new Error(`Convex answered ${response.status}`);
    const { key } = await response.json() as LineView, file = LINE_FILE.test(key) ? await env.MEDIA.get(key) : null, type = file?.httpMetadata?.contentType ?? "";
    if (!file?.body || !isImage(type)) return answer(404, { ok: false, code: "MEDIA_UNAVAILABLE" });
    return new Response(file.body, { headers: { ...SAFE, "Cache-Control": "no-store", "Content-Type": type, "Content-Length": String(file.size) } });
  } catch (error) {
    problem("LINE screenshot not shown", error);
    return answer(503);
  }
}

// ---------------------------------------------------------------------------
// The one open door

/** Short, so a picture taken back is gone from stores along the way too. */
const CHAT_SECONDS = 600;

/**
 * `GET /v1/chat-picture/{name}.jpg`: a picture for a LINE group, open to anyone who
 * has the address. A name that is not here costs Convex nothing; one that is, opens
 * only while Convex says so. Nothing else is told apart: every no is a plain 404.
 */
async function showChatPicture(request: Request, url: URL, env: AppWorkerEnv) {
  const name = CHAT_PICTURE_PATH.exec(url.pathname)?.[1];
  if (!name || url.search) return answer(404);
  if (request.method !== "GET") return answer(405);
  try {
    const file = await env.MEDIA.get(chatFile(name));
    if (!file?.body) return answer(404);
    const response = await askConvex(env, chatPictureCheckPath(name));
    if (response.status !== 200) {
      await file.body.cancel();
      if (response.status === 404) return answer(404);
      throw new Error(`Convex answered ${response.status}`);
    }
    return new Response(file.body, { headers: {
      ...SAFE, "Cross-Origin-Resource-Policy": "cross-origin", "Cache-Control": `public, max-age=${CHAT_SECONDS}`,
      "Content-Type": "image/jpeg", "Content-Length": String(file.size),
    } });
  } catch (error) {
    problem("chat picture not shown", error);
    return answer(503);
  }
}

// ---------------------------------------------------------------------------
// Sending

const NEW_ONLY = () => new Headers({ "If-None-Match": "*" });
const metadata = (contentType: string): Metadata => ({ httpMetadata: { contentType } });
const isImage = (type: string) => type.startsWith("image/");

/** The body, when it has exactly the announced number of bytes and did not take longer than its grant. */
async function exactBody(request: Request, size: number, grant: MediaGrant) {
  if (Number(request.headers.get("content-length") ?? NaN) !== size) return null;
  const bytes = await request.arrayBuffer();
  return bytes.byteLength === size && stillGood(grant) ? bytes : null;
}
/** A body can be held back for a long time. Clean-up counts on nothing being stored after the grant ended. */
const stillGood = (grant: MediaGrant) => grant.until * 1000 > Date.now();

function isPicture(bytes: ArrayBuffer, type: string | null, pixels = Infinity) {
  try {
    const picture = assertPreparedRaster(new Uint8Array(bytes));
    return (!type || picture.type === type) && picture.width <= pixels && picture.height <= pixels ? picture.type : null;
  } catch { return null; }
}

/** `PUT /u/{key}`: a file that fits in one piece. Sending it twice is fine. */
async function storeWhole(request: Request, env: AppWorkerEnv, grant: MediaGrant) {
  if (grant.size > PIECE_BYTES) return answer(413);
  const bytes = await exactBody(request, grant.size, grant);
  if (!bytes) return answer(400);
  if (isImage(grant.type) ? !isPicture(bytes, grant.type) : !isVideoStart(new Uint8Array(bytes, 0, Math.min(16, bytes.byteLength)), grant.type)) return answer(422);
  await env.MEDIA.put(mediaObject(grant.key, "file"), bytes, { ...metadata(grant.type), onlyIf: NEW_ONLY() });
  return await stored(env, grant);
}

/** `PUT /u/{key}/small`: the small picture, made by the sender. */
async function storeSmall(request: Request, env: AppWorkerEnv, grant: MediaGrant) {
  const size = Number(request.headers.get("content-length") ?? NaN);
  if (!(size > 0 && size <= SMALL_BYTES)) return answer(413);
  const bytes = await exactBody(request, size, grant), type = bytes && isPicture(bytes, null, SMALL_PIXELS);
  if (!bytes || !type) return answer(422);
  await env.MEDIA.put(mediaObject(grant.key, "small"), bytes, { ...metadata(type), onlyIf: NEW_ONLY() });
  return answer(204);
}

/** The receipt, once the whole file is there. R2 checks each piece of a video and not the whole, so look at it here. */
async function stored(env: AppWorkerEnv, grant: MediaGrant) {
  const name = mediaObject(grant.key, "file"), image = isImage(grant.type);
  const file = image ? await env.MEDIA.head(name) : await env.MEDIA.get(name, { range: { offset: 0, length: 16 } });
  if (!file) return answer(404);
  const right = file.size === grant.size && (image || isVideoStart(new Uint8Array(await file.arrayBuffer!()), grant.type));
  return right ? answer(200, { receipt: await makeReceipt(env.MEDIA_FILES_SECRET, grant.key) }) : answer(422);
}

/**
 * A longer video. `POST /u/{key}/pieces` starts, `PUT /u/{key}/pieces/{n}` sends
 * piece n, `POST /u/{key}/finish` puts them together. A name has one upload, written
 * down beside it: a second one could replace a video that people have already seen.
 * R2 removes unfinished pieces after some days.
 */
async function storePieces(request: Request, url: URL, env: AppWorkerEnv, grant: MediaGrant, step: string, piece: string | undefined) {
  if (isImage(grant.type) || grant.size <= PIECE_BYTES) return answer(400);
  const name = mediaObject(grant.key, "file"), note = mediaObject(grant.key, "upload"), upload = url.searchParams.get("upload") ?? "";
  if (await env.MEDIA.head(name)) return step === "pieces" && piece ? answer(409) : await stored(env, grant);
  if (step === "pieces" && !piece) {
    const known = async () => { const file = await env.MEDIA.get(note); return file && new TextDecoder().decode(await file.arrayBuffer!()); };
    const before = await known();
    if (before) return answer(201, { upload: before });
    const started = await env.MEDIA.createMultipartUpload(name, metadata(grant.type));
    if (await env.MEDIA.put(note, started.uploadId, { ...metadata("text/plain"), onlyIf: NEW_ONLY() })) return answer(201, { upload: started.uploadId });
    await started.abort();
    return answer(201, { upload: await known() });
  }
  if (!upload) return answer(400);
  const pieces = env.MEDIA.resumeMultipartUpload(name, upload), count = Math.ceil(grant.size / PIECE_BYTES);
  if (step === "pieces") {
    const number = Number(piece), size = number === count ? grant.size - (count - 1) * PIECE_BYTES : PIECE_BYTES;
    if (!Number.isInteger(number) || number < 1 || number > count || Number(request.headers.get("content-length") ?? NaN) !== size || !request.body) return answer(400);
    return answer(200, { etag: (await pieces.uploadPart(number, request.body)).etag });
  }
  const etags = await request.json().catch(() => null);
  if (!Array.isArray(etags) || etags.length !== count || !etags.every(etag => typeof etag === "string")) return answer(400);
  if (!stillGood(grant)) return answer(403);
  await pieces.complete(etags.map((etag: string, index) => ({ partNumber: index + 1, etag })));
  const result = await stored(env, grant);
  if (result.status === 422) await env.MEDIA.delete([name, note]);
  return result;
}

async function send(request: Request, url: URL, env: AppWorkerEnv) {
  const [, , key = "", step, piece, ...rest] = url.pathname.split("/");
  const grant = await readGrant(env.MEDIA_FILES_SECRET, request.headers.get(GRANT_HEADER));
  if (!grant || grant.key !== key || !MEDIA_KEY.test(key) || !isMediaType(grant.type) || rest.length) return answer(403);
  const route = `${request.method} ${step ?? ""}`;
  try {
    if (route === "GET ") return await stored(env, grant);
    if (route === "PUT ") return await storeWhole(request, env, grant);
    if (route === "PUT small" && !piece) return await storeSmall(request, env, grant);
    if (route === "POST pieces" && !piece || route === "PUT pieces" && piece || route === "POST finish" && !piece) return await storePieces(request, url, env, grant, step, piece);
  } catch (error) {
    problem("media not stored", error);
    return answer(503);
  }
  return answer(404);
}

// ---------------------------------------------------------------------------
// Only from our own Convex: `PUT /files/line/{name}` keeps a screenshot from LINE,
// `PUT /files/chat/{name}` a picture for a group, and `DELETE /files` removes the
// files in a signed list.

async function keepLine(request: Request, url: URL, env: AppWorkerEnv) {
  const signed = await checkRequest(env.MEDIA_FILES_SECRET, request);
  if (!signed) return answer(403);
  const name = url.pathname.slice("/files/".length), type = request.headers.get("content-type") ?? "", size = Number(request.headers.get("content-length") ?? NaN);
  if (!LINE_FILE.test(name) || type !== "image/png" && type !== "image/jpeg") return answer(400);
  if (!(size > 0 && size <= LINE_BYTES) || !request.body) return answer(413);
  // R2 compares the content with the signed hash and stores nothing when they differ.
  try { await env.MEDIA.put(name, request.body, { ...metadata(type), sha256: signed.sha256 }); } catch (error) {
    problem("LINE screenshot not stored", error);
    return answer(isOtherContent(error) ? 422 : 503);
  }
  return answer(204);
}

async function keepChatPicture(request: Request, url: URL, env: AppWorkerEnv) {
  const signed = await checkRequest(env.MEDIA_FILES_SECRET, request);
  if (!signed) return answer(403);
  const name = url.pathname.slice("/files/".length), size = Number(request.headers.get("content-length") ?? NaN);
  if (!CHAT_FILE.test(name) || request.headers.get("content-type") !== "image/jpeg") return answer(400);
  if (!(size > 0 && size <= CHAT_PICTURE_BYTES)) return answer(413);
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength !== size || await sha256Hex(bytes) !== signed.sha256) return answer(422);
  // Looked at again here: a small JPEG that carries no camera notes, or nothing is stored.
  if (!isPicture(bytes, "image/jpeg", CHAT_PICTURE_SIDE)) return answer(422);
  try { await env.MEDIA.put(name, bytes, metadata("image/jpeg")); } catch (error) {
    problem("chat picture not stored", error);
    return answer(503);
  }
  return answer(204);
}

async function remove(request: Request, env: AppWorkerEnv) {
  const signed = await checkRequest(env.MEDIA_FILES_SECRET, request);
  if (!signed) return answer(403);
  const body = await request.arrayBuffer();
  if (await sha256Hex(body) !== signed.sha256) return answer(422);
  const keys: unknown = JSON.parse(new TextDecoder().decode(body));
  if (!Array.isArray(keys) || keys.length > 100 || !keys.every(key => typeof key === "string" && (MEDIA_KEY.test(key) || LINE_FILE.test(key) || CHAT_FILE.test(key)))) return answer(400);
  if (keys.length) await env.MEDIA.delete(keys.flatMap((key: string) => MEDIA_KEY.test(key) ? MEDIA_PARTS.map(part => mediaObject(key, part)) : [key]));
  return answer(204);
}

/**
 * Every screen of the app is the same start page; the app reads the address. Files of
 * the build never get here (wrangler.jsonc), so a name with a dot is a file that is gone.
 */
async function startPage(request: Request, url: URL, env: AppWorkerEnv) {
  if (!["GET", "HEAD"].includes(request.method)) return answer(405);
  if (url.pathname.split("/").at(-1)!.includes(".")) return answer(404);
  const page = await env.ASSETS.fetch(new Request(new URL("/", url), request)), headers = new Headers(page.headers);
  headers.set("X-Content-Type-Options", "nosniff");
  return new Response(page.body, { status: page.status, headers });
}

export default {
  async fetch(request: Request, env: AppWorkerEnv): Promise<Response> {
    const url = new URL(request.url), area = url.pathname.split("/")[1];
    if (area === "m") return ["GET", "HEAD"].includes(request.method) ? await show(request, url, env) : answer(405);
    if (area === "u") return await send(request, url, env);
    if (area === "l") return request.method === "GET" ? await showLine(request, url, env) : answer(405);
    if (url.pathname.startsWith("/v1/chat-picture/")) return await showChatPicture(request, url, env);
    if (area === "files" && request.method === "PUT") return await (url.pathname.startsWith("/files/chat/") ? keepChatPicture : keepLine)(request, url, env);
    if (url.pathname === "/files" && request.method === "DELETE") return await remove(request, env);
    // `chat/` is where the pictures lie in the bucket. It is never a screen of the app.
    return ["files", "assets", "chat"].includes(area) ? answer(404) : await startPage(request, url, env);
  },
};
