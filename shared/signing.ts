/**
 * How our own programs trust each other: both sides hold one secret and sign
 * what they send. Plain Web Crypto, so the same code runs in Convex, at
 * Cloudflare and in Node. Pages (`page-pass.ts`) and media (`media-pass.ts`)
 * use different secrets, and a label says what a signature is for.
 */

/** Shorter secrets count as "not set up". */
export const SECRET_LENGTH = 32;
/** A signed request older than this is refused. */
const REQUEST_MS = 60_000;
export const EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
export const SIGNED_HEADERS = { at: "x-signed-at", sha256: "x-signed-sha256", signature: "x-signature" } as const;
/** What a signature looks like: 32 bytes. */
export const SIGNATURE = "[A-Za-z0-9_-]{43}";

const encoder = new TextEncoder();
export function toBase64Url(bytes: Uint8Array) {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export const fromBase64Url = (text: string) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), letter => letter.charCodeAt(0));

let imported: { secret: string; key: Promise<CryptoKey> } | undefined;
function signingKey(secret: string) {
  if (!secret || secret.length < SECRET_LENGTH) throw new Error("SIGNING_SECRET_MISSING");
  if (imported?.secret !== secret) {
    imported = { secret, key: crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]) };
  }
  return imported.key;
}

// The label is part of what is signed, so one kind of signature can never stand in for another.
const signedText = (label: string, parts: readonly (string | number)[]) => encoder.encode(JSON.stringify([label, ...parts]));

export async function sign(secret: string, label: string, parts: readonly (string | number)[]) {
  return toBase64Url(new Uint8Array(await crypto.subtle.sign("HMAC", await signingKey(secret), signedText(label, parts))));
}

export async function signatureMatches(secret: string, label: string, parts: readonly (string | number)[], signature: string | null | undefined) {
  if (!signature || !new RegExp(`^${SIGNATURE}$`).test(signature)) return false;
  return await crypto.subtle.verify("HMAC", await signingKey(secret), fromBase64Url(signature), signedText(label, parts));
}

const REQUEST = "track-trace-request-1";
type SignedRequest = { method: string; path: string; sha256?: string; type?: string };

/** Headers for a request between Convex and a Worker. `sha256` is the hash of the body. */
export async function signRequest(secret: string, { method, path, sha256 = EMPTY_SHA256, type = "" }: SignedRequest, now = Date.now()): Promise<Record<string, string>> {
  const at = String(now);
  return {
    [SIGNED_HEADERS.at]: at, [SIGNED_HEADERS.sha256]: sha256, [SIGNED_HEADERS.signature]: await sign(secret, REQUEST, [method, path, sha256, type, at]),
    ...(type ? { "content-type": type } : {}),
  };
}

/** R2 compares what arrives with the signed hash. Only this problem is final; any other may be tried again. */
export const isOtherContent = (error: unknown) => error instanceof Error && /checksum/i.test(error.message);

/** Checks who sent a request and when. The caller still compares the body with the returned hash. */
export async function checkRequest(secret: string, request: Request, now = Date.now()): Promise<{ sha256: string } | null> {
  const at = request.headers.get(SIGNED_HEADERS.at) ?? "", sha256 = request.headers.get(SIGNED_HEADERS.sha256) ?? "";
  if (!/^\d{1,16}$/.test(at) || !/^[0-9a-f]{64}$/.test(sha256) || Math.abs(now - Number(at)) > REQUEST_MS) return null;
  const parts = [request.method, new URL(request.url).pathname, sha256, request.headers.get("content-type") ?? "", at];
  return await signatureMatches(secret, REQUEST, parts, request.headers.get(SIGNED_HEADERS.signature)) ? { sha256 } : null;
}
