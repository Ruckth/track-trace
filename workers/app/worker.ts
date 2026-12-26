/**
 * The app Worker: the only door to the photos and videos of Tickets in
 * Cloudflare R2. It stores a file when its grant from Convex is good and the file
 * is what the grant says. It shows a file when Convex says this person may read
 * this Ticket. It keeps no list and knows nothing else. See docs/media-files.md.
 */
import {
  GRANT_HEADER, makeReceipt, MEDIA_KEY, mediaObject, mediaViewPath, PIECE_BYTES, readGrant, readMediaAddress, SMALL_BYTES, SMALL_PIXELS,
  type MediaGrant, type MediaViewer,
} from "../../shared/media-pass";
import { isMediaType, isVideoStart } from "../../shared/media-policy";
import { assertPreparedRaster } from "../../shared/raster-structure";
import { checkRequest, signRequest } from "../../shared/signing";
import { sha256Hex } from "../../shared/ticket-pages";

/** The few things we use of Cloudflare's R2 binding. */
type Stored = { size: number; httpEtag: string; httpMetadata?: { contentType?: string }; body?: ReadableStream; arrayBuffer?(): Promise<ArrayBuffer> };
type Metadata = { httpMetadata: { contentType: string } };
type Pieces = { uploadId: string; uploadPart(number: number, body: ReadableStream): Promise<{ etag: string }>; complete(parts: { partNumber: number; etag: string }[]): Promise<Stored> };
type Bucket = {
  head(name: string): Promise<Stored | null>;
  get(name: string, options?: { onlyIf?: Headers; range?: { offset: number; length: number } }): Promise<Stored | null>;
  put(name: string, body: ArrayBuffer, options: Metadata & { onlyIf?: Headers }): Promise<Stored | null>;
  delete(names: string[]): Promise<void>;
  createMultipartUpload(name: string, options: Metadata): Promise<Pieces>;
  resumeMultipartUpload(name: string, uploadId: string): Pieces;
};
export type AppWorkerEnv = {
  MEDIA: Bucket;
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

/** May this person read this Ticket now? Convex decides; a yes counts for a minute. */
async function mayRead(env: AppWorkerEnv, viewer: MediaViewer) {
  const now = Date.now(), path = mediaViewPath(viewer), known = remembered.get(path);
  if (known && known.until > now) return known.yes;
  const response = await fetch(`${env.CONVEX_SITE_URL.replace(/\/+$/, "")}${path}`, {
    headers: await signRequest(env.MEDIA_FILES_SECRET, { method: "GET", path }), redirect: "manual", signal: AbortSignal.timeout(5_000),
  });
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
  const { key, size } = address, name = mediaObject(key, size), header = request.headers.get("range");
  const read = async () => {
    // Players ask for parts of a video. The part depends on the size, so look at that first.
    if (header || request.method === "HEAD") {
      const known = await env.MEDIA.head(name), range = known && header ? readRange(header, known.size) : null;
      if (!known || range === "outside" || request.method === "HEAD") return { file: known, range };
      if (range) return { file: await env.MEDIA.get(name, { range: { offset: range.start, length: range.end - range.start + 1 } }), range };
    }
    // A photo without a small picture stands for itself.
    const file = await env.MEDIA.get(name, { onlyIf: request.headers })
      ?? (size === "small" ? await env.MEDIA.get(mediaObject(key, "file"), { onlyIf: request.headers }) : null);
    return { file: file && size === "small" && !file.httpMetadata?.contentType?.startsWith("image/") ? null : file, range: null };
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

// ---------------------------------------------------------------------------
// Sending

const NEW_ONLY = () => new Headers({ "If-None-Match": "*" });
const metadata = (contentType: string): Metadata => ({ httpMetadata: { contentType } });
const isImage = (type: string) => type.startsWith("image/");

/** The body, when it has exactly the announced number of bytes. */
async function exactBody(request: Request, size: number) {
  if (Number(request.headers.get("content-length") ?? NaN) !== size) return null;
  const bytes = await request.arrayBuffer();
  return bytes.byteLength === size ? bytes : null;
}

function isPicture(bytes: ArrayBuffer, type: string | null, pixels = Infinity) {
  try {
    const picture = assertPreparedRaster(new Uint8Array(bytes));
    return (!type || picture.type === type) && picture.width <= pixels && picture.height <= pixels ? picture.type : null;
  } catch { return null; }
}

/** `PUT /u/{key}`: a file that fits in one piece. Sending it twice is fine. */
async function storeWhole(request: Request, env: AppWorkerEnv, grant: MediaGrant) {
  if (grant.size > PIECE_BYTES) return answer(413);
  const bytes = await exactBody(request, grant.size);
  if (!bytes) return answer(400);
  if (isImage(grant.type) ? !isPicture(bytes, grant.type) : !isVideoStart(new Uint8Array(bytes, 0, Math.min(16, bytes.byteLength)), grant.type)) return answer(422);
  await env.MEDIA.put(mediaObject(grant.key, "file"), bytes, { ...metadata(grant.type), onlyIf: NEW_ONLY() });
  return await stored(env, grant);
}

/** `PUT /u/{key}/small`: the small picture, made by the sender. */
async function storeSmall(request: Request, env: AppWorkerEnv, grant: MediaGrant) {
  const size = Number(request.headers.get("content-length") ?? NaN);
  if (!(size > 0 && size <= SMALL_BYTES)) return answer(413);
  const bytes = await exactBody(request, size), type = bytes && isPicture(bytes, null, SMALL_PIXELS);
  if (!bytes || !type) return answer(422);
  await env.MEDIA.put(mediaObject(grant.key, "small"), bytes, { ...metadata(type), onlyIf: NEW_ONLY() });
  return answer(204);
}

/** The receipt, once the whole file is there. */
async function stored(env: AppWorkerEnv, grant: MediaGrant) {
  const file = await env.MEDIA.head(mediaObject(grant.key, "file"));
  if (!file) return answer(404);
  return file.size === grant.size ? answer(200, { receipt: await makeReceipt(env.MEDIA_FILES_SECRET, grant.key) }) : answer(422);
}

/**
 * A longer video. `POST /u/{key}/pieces` starts, `PUT /u/{key}/pieces/{n}` sends
 * piece n, `POST /u/{key}/finish` puts them together. Unfinished pieces are
 * removed by R2 after seven days.
 */
async function storePieces(request: Request, url: URL, env: AppWorkerEnv, grant: MediaGrant, step: string, piece: string | undefined) {
  if (isImage(grant.type)) return answer(400);
  const name = mediaObject(grant.key, "file"), upload = url.searchParams.get("upload") ?? "";
  if (await env.MEDIA.head(name)) return step === "pieces" && piece ? answer(409) : await stored(env, grant);
  if (step === "pieces" && !piece) return answer(201, { upload: (await env.MEDIA.createMultipartUpload(name, metadata(grant.type))).uploadId });
  if (!upload) return answer(400);
  const pieces = env.MEDIA.resumeMultipartUpload(name, upload), count = Math.ceil(grant.size / PIECE_BYTES);
  if (step === "pieces") {
    const number = Number(piece), size = number === count ? grant.size - (count - 1) * PIECE_BYTES : PIECE_BYTES;
    if (!Number.isInteger(number) || number < 1 || number > count || Number(request.headers.get("content-length") ?? NaN) !== size || !request.body) return answer(400);
    return answer(200, { etag: (await pieces.uploadPart(number, request.body)).etag });
  }
  const etags = await request.json().catch(() => null);
  if (!Array.isArray(etags) || etags.length !== count || !etags.every(etag => typeof etag === "string")) return answer(400);
  await pieces.complete(etags.map((etag: string, index) => ({ partNumber: index + 1, etag })));
  // R2 checks each piece, not the whole, so look at what is there now.
  const start = await env.MEDIA.get(name, { range: { offset: 0, length: 16 } });
  if (start?.size !== grant.size || !isVideoStart(new Uint8Array(await start.arrayBuffer!()), grant.type)) {
    await env.MEDIA.delete([name]);
    return answer(422);
  }
  return await stored(env, grant);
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
// Removing: `DELETE /files` with a signed list of keys, only from our own Convex.

async function remove(request: Request, env: AppWorkerEnv) {
  const signed = await checkRequest(env.MEDIA_FILES_SECRET, request);
  if (!signed) return answer(403);
  const body = await request.arrayBuffer();
  if (await sha256Hex(body) !== signed.sha256) return answer(422);
  const keys: unknown = JSON.parse(new TextDecoder().decode(body));
  if (!Array.isArray(keys) || keys.length > 100 || !keys.every(key => typeof key === "string" && MEDIA_KEY.test(key))) return answer(400);
  if (keys.length) await env.MEDIA.delete(keys.flatMap((key: string) => [mediaObject(key, "file"), mediaObject(key, "small")]));
  return answer(204);
}

export default {
  async fetch(request: Request, env: AppWorkerEnv): Promise<Response> {
    const url = new URL(request.url), area = url.pathname.split("/")[1];
    if (area === "m") return ["GET", "HEAD"].includes(request.method) ? await show(request, url, env) : answer(405);
    if (area === "u") return await send(request, url, env);
    if (url.pathname === "/files" && request.method === "DELETE") return await remove(request, env);
    return answer(404);
  },
};
