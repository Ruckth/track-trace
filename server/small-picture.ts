import sharp from "sharp";
import { IMAGE_SOURCE_PIXELS } from "../shared/image-optimization.js";

type Environment = Record<string, string | undefined>;

/** The shorter side in pixels: sharp in a 56-pixel box on a phone, and enough to stand in for a photo that is still loading. */
const SIDE = 160;
const ORIGINAL_BYTES = 8 * 1024 * 1024;
/** A week, so a deleted photo does not stay in caches much longer than the photo itself. */
const KEEP = "public, max-age=604800, s-maxage=604800";

/** The storage app this server uploads to. Its token is base64 JSON. */
function storageApp(env: Environment) {
  try {
    const { appId } = JSON.parse(Buffer.from(env.UPLOADTHING_TOKEN ?? "", "base64").toString("utf8")) as { appId?: unknown };
    return typeof appId === "string" && /^[a-z0-9-]+$/i.test(appId) ? appId : undefined;
  } catch {
    return undefined;
  }
}

async function readOriginal(url: URL, read: typeof fetch) {
  const response = await read(url, { redirect: "error", signal: AbortSignal.timeout(10_000) });
  const type = response.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  if (!response.ok || !response.body || Number(response.headers.get("content-length") ?? 0) > ORIGINAL_BYTES
    || (type && !type.startsWith("image/") && type !== "application/octet-stream")) {
    await response.body?.cancel();
    return undefined;
  }
  const parts: Uint8Array[] = [];
  let size = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(parts);
    size += value.length;
    if (size > ORIGINAL_BYTES) {
      await reader.cancel();
      return undefined;
    }
    parts.push(value);
  }
}

/**
 * A few kilobytes of one uploaded photo, for lists that show it as small as a
 * stamp. It takes a file key and never an address, so it can only read this
 * app's own storage, where the same key already opens the whole photo. Any
 * problem answers 404 and the page shows the original instead.
 */
export async function smallPicture(request: Request, env: Environment = process.env, read: typeof fetch = fetch) {
  const missing = () => new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  const app = storageApp(env), key = new URL(request.url).searchParams.get("key") ?? "";
  if (!app || !/^[\w-]{1,200}$/.test(key)) return missing();
  try {
    const original = await readOriginal(new URL(`https://${app}.ufs.sh/f/${key}`), read);
    if (!original) return missing();
    const small = await sharp(original, { limitInputPixels: IMAGE_SOURCE_PIXELS })
      .rotate().resize({ width: SIDE, height: SIDE, fit: "outside", withoutEnlargement: true }).webp({ quality: 60 }).toBuffer();
    return new Response(new Uint8Array(small), { headers: { "Content-Type": "image/webp", "Cache-Control": KEEP, "X-Content-Type-Options": "nosniff" } });
  } catch {
    return missing();
  }
}
