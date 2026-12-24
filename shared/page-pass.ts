/**
 * How Convex and the page Worker trust each other. Both hold one secret and
 * nothing else. It signs two things: a pass inside a page's address, and every
 * request between the two. Plain Web Crypto, so the same code runs in Convex, at
 * Cloudflare and in Node.
 */

/** What an address opens. The first minute the Worker believes the address itself. */
export type PagePass = {
  /** The folder in the bucket. */
  folder: string;
  /** When the pass ends, in seconds. Later the Worker asks Convex. */
  until: number;
  /** Who may show the page in a frame. Empty: nobody. */
  frames: string[];
};
/** Convex's answer when the Worker asks about an address. */
export type PageView = Pick<PagePass, "folder" | "frames">;

export const PASS_SECONDS = 60;
/** A signed request older than this is refused. */
const REQUEST_MS = 60_000;
const SECRET_LENGTH = 32;
export const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

export const SIGNED_HEADERS = { at: "x-page-at", sha256: "x-page-sha256", signature: "x-page-signature" } as const;

const encoder = new TextEncoder();
function toBase64Url(bytes: Uint8Array) {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
const fromBase64Url = (text: string) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), letter => letter.charCodeAt(0));

let imported: { secret: string; key: Promise<CryptoKey> } | undefined;
function signingKey(secret: string) {
  if (!secret || secret.length < SECRET_LENGTH) throw new Error("PAGE_HOST_NOT_CONFIGURED");
  if (imported?.secret !== secret) {
    imported = { secret, key: crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]) };
  }
  return imported.key;
}

// The purpose is part of what is signed, so a pass can never stand in for a request.
type Purpose = "pass" | "request";
const signedText = (purpose: Purpose, parts: readonly string[]) => encoder.encode(JSON.stringify([`track-trace-page-${purpose}-1`, ...parts]));

async function sign(secret: string, purpose: Purpose, parts: readonly string[]) {
  return toBase64Url(new Uint8Array(await crypto.subtle.sign("HMAC", await signingKey(secret), signedText(purpose, parts))));
}

async function matches(secret: string, purpose: Purpose, parts: readonly string[], signature: string | null) {
  if (!signature || !/^[A-Za-z0-9_-]{43}$/.test(signature)) return false;
  const key = await signingKey(secret);
  return await crypto.subtle.verify("HMAC", key, fromBase64Url(signature), signedText(purpose, parts));
}

/** `{key}.{pass}.{signature}`: the part of the address between `/p/` and the file. */
export async function makePass(secret: string, key: string, pass: PagePass) {
  const text = toBase64Url(encoder.encode(JSON.stringify([pass.folder, pass.until, pass.frames])));
  return `${key}.${text}.${await sign(secret, "pass", [key, text])}`;
}

/** Splits an address. `null` when it is not one of ours or somebody changed it. An ended pass still names its key. */
export async function readPass(secret: string, segment: string): Promise<{ key: string; pass?: PagePass } | null> {
  const match = /^([A-Za-z0-9_-]{43})(?:\.([A-Za-z0-9_-]{1,2000})\.([A-Za-z0-9_-]{43}))?$/.exec(segment);
  if (!match) return null;
  const [, key, text, signature] = match;
  if (text === undefined) return { key };
  if (!await matches(secret, "pass", [key, text], signature)) return null;
  const [folder, until, frames] = JSON.parse(new TextDecoder().decode(fromBase64Url(text))) as [string, number, string[]];
  return { key, pass: { folder, until, frames } };
}

type SignedRequest = { method: string; path: string; sha256?: string; type?: string };

/** Headers for a request between Convex and the Worker. `sha256` is the hash of the body. */
export async function signRequest(secret: string, { method, path, sha256 = EMPTY_SHA256, type = "" }: SignedRequest, now = Date.now()): Promise<Record<string, string>> {
  const at = String(now);
  return {
    [SIGNED_HEADERS.at]: at, [SIGNED_HEADERS.sha256]: sha256, [SIGNED_HEADERS.signature]: await sign(secret, "request", [method, path, sha256, type, at]),
    ...(type ? { "content-type": type } : {}),
  };
}

/** Checks who sent a request and when. The caller still compares the body with the returned hash. */
export async function checkRequest(secret: string, request: Request, now = Date.now()): Promise<{ sha256: string } | null> {
  const at = request.headers.get(SIGNED_HEADERS.at) ?? "", sha256 = request.headers.get(SIGNED_HEADERS.sha256) ?? "";
  if (!/^\d{1,16}$/.test(at) || !/^[0-9a-f]{64}$/.test(sha256) || Math.abs(now - Number(at)) > REQUEST_MS) return null;
  const parts = [request.method, new URL(request.url).pathname, sha256, request.headers.get("content-type") ?? "", at];
  return await matches(secret, "request", parts, request.headers.get(SIGNED_HEADERS.signature)) ? { sha256 } : null;
}

/** `pages/{page}/{version}`. Made by Convex; the Worker accepts nothing else. */
export const PAGE_FOLDER = /^pages\/[A-Za-z0-9_-]{1,64}\/[0-9a-f]{16}$/;
export const pageViewPath = (key: string) => `/v1/page-views/${key}`;
