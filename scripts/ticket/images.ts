import { optimizeImage } from "../../shared/node/optimize-image";
import { validatePreparedRaster } from "../../shared/node/validate-raster";
import { IMAGE_ERRORS, IMAGE_SOURCE_BYTES, IMAGE_SOURCE_PIXELS } from "../../shared/image-optimization";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, extname, join } from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import { SMALL_PIXELS } from "../../shared/media-pass";
import { MediaRefusedError, sendMedia, type MediaTarget, type SendRequest, type StoredMedia } from "../../shared/send-media";
import { inputError, mapInputError, remoteError } from "./errors";

const MAX_TICKET_IMAGES = 10;
const MAX_TICKET_IMAGE_BYTES = 8 * 1024 * 1024;

export interface TicketImages {
  prepare(sources: string[]): Promise<File[]>;
  /** Sends every file to the app Worker and returns its receipts, in the same order. */
  send(files: Array<{ target: MediaTarget; file: File }>, options: { host: string; resumed: boolean }): Promise<StoredMedia[]>;
}

const IMAGE_TYPES: Record<string, string> = {
  ".avif": "image/avif",
  ".gif": "image/gif",
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

function assertImageSize(size: number, limit = IMAGE_SOURCE_BYTES) {
  if (size <= 0 || size > limit) {
    throw inputError("IMAGE_SIZE_INVALID", "Each --image must be larger than zero and within the configured file size limit.");
  }
}

function imageType(name: string, supplied?: string | null) {
  const type = supplied?.split(";", 1)[0]?.trim().toLowerCase();
  if (type?.startsWith("image/")) return type;
  const inferred = IMAGE_TYPES[extname(name).toLowerCase()];
  if (inferred) return inferred;
  throw inputError("IMAGE_TYPE_UNSUPPORTED", `Unsupported image type for "${name}".`);
}

function remoteName(url: URL, type: string, index: number) {
  const pathName = decodeURIComponent(url.pathname.split("/").filter(Boolean).at(-1) ?? "").trim();
  if (pathName) return pathName;
  const extension = Object.entries(IMAGE_TYPES).find(([, candidate]) => candidate === type)?.[0] ?? ".img";
  return `image-${index + 1}${extension}`;
}

async function localImage(source: string) {
  let metadata;
  try {
    metadata = await stat(source);
  } catch {
    throw inputError("IMAGE_FILE_NOT_FOUND", `Image file was not found: ${source}`);
  }
  if (!metadata.isFile()) throw inputError("INVALID_IMAGE_SOURCE", `Image path is not a file: ${source}`);
  assertImageSize(metadata.size);
  const name = basename(source);
  const type = imageType(name);
  return new File([await readFile(source)], name, { type, lastModified: metadata.mtimeMs });
}

async function remoteImage(source: string, index: number, fetcher: typeof fetch) {
  let url: URL;
  try {
    url = new URL(source);
  } catch {
    throw inputError("INVALID_IMAGE_SOURCE", "Image source must be a local path or a valid HTTPS URL.");
  }
  if (url.protocol !== "https:") throw inputError("INVALID_IMAGE_SOURCE", "Remote --image sources must use HTTPS.");

  let response: Response;
  try {
    response = await fetcher(url, { redirect: "follow" });
  } catch {
    throw inputError("IMAGE_DOWNLOAD_FAILED", "Unable to download the image.");
  }
  if (!response.ok) throw inputError("IMAGE_DOWNLOAD_FAILED", `Image download returned HTTP ${response.status}.`);
  const finalUrl = new URL(response.url || url.toString());
  if (finalUrl.protocol !== "https:") throw inputError("INVALID_IMAGE_SOURCE", "Image redirects must remain on HTTPS.");
  const type = imageType(finalUrl.pathname, response.headers.get("content-type"));
  const declaredSize = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredSize) && declaredSize > 0) assertImageSize(declaredSize);
  if (!response.body) throw inputError("IMAGE_SIZE_INVALID", "Empty image response.");
  const reader = response.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > IMAGE_SOURCE_BYTES) { await reader.cancel(); assertImageSize(size); }
    chunks.push(new Uint8Array(value));
  }
  assertImageSize(size);
  const name = remoteName(finalUrl, type, index);
  return new File(chunks, name, { type });
}

/**
 * Sharp's prebuilt binaries cannot decode HEIC/HEIF. On macOS the system `sips`
 * tool converts such a photo to a full-quality JPEG, which is then prepared like
 * any other image (fitted, metadata removed). Elsewhere there is no converter.
 */
async function convertHeic(file: File): Promise<File | undefined> {
  if (process.platform !== "darwin") return undefined;
  const directory = await mkdtemp(join(tmpdir(), "ticket-heic-"));
  try {
    const input = join(directory, "source.heic");
    const output = join(directory, "converted.jpg");
    await writeFile(input, new Uint8Array(await file.arrayBuffer()));
    await promisify(execFile)("/usr/bin/sips", ["-s", "format", "jpeg", "-s", "formatOptions", "best", input, "--out", output], { timeout: 60_000 });
    return new File([await readFile(output)], file.name.replace(/\.[^.]*$/, "") + ".jpg", { type: "image/jpeg", lastModified: file.lastModified });
  } catch {
    return undefined;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/** Optimize one image, converting HEIC first where the system can. */
async function optimizeStaffImage(original: File) {
  try {
    return await optimizeImage(original);
  } catch (error) {
    const converted = error instanceof Error && error.message === IMAGE_ERRORS.format ? await convertHeic(original) : undefined;
    if (!converted) throw mapInputError(error);
    return await optimizeImage(converted).catch(retry => { throw mapInputError(retry); });
  }
}

/**
 * Resolve local paths and HTTPS links into bounded, optimized image files.
 * Each prepared file is checked here as the app Worker will check it, so a file
 * it would refuse is named before anything is sent.
 */
export async function prepareTicketImages(sources: string[], fetcher: typeof fetch = fetch, optimize = optimizeStaffImage) {
  if (sources.length > MAX_TICKET_IMAGES) {
    throw inputError("IMAGE_LIMIT_EXCEEDED", `At most ${MAX_TICKET_IMAGES} --image values are allowed.`);
  }
  const images: File[] = [];
  for (const [index, rawSource] of sources.entries()) {
    const source = rawSource.trim();
    if (!source) throw inputError("INVALID_IMAGE_SOURCE", "--image cannot be blank.");
    const original = await (source.includes("://") ? remoteImage(source, index, fetcher) : localImage(source));
    const image = await optimize(original);
    const type = await validatePreparedRaster(new Uint8Array(await image.arrayBuffer())).catch(() => undefined);
    if (type !== image.type) throw mapInputError(new Error(IMAGE_ERRORS.invalid));
    assertImageSize(image.size, MAX_TICKET_IMAGE_BYTES);
    images.push(image);
  }
  return images;
}

const request: SendRequest = async (method, url, { headers, body, signal }) => {
  const response = await fetch(url, { method, headers, body, signal });
  return { status: response.status, body: await response.json().catch(() => null) };
};

/** The copy lists show: the short side fills a small square on a sharp screen. */
async function smallCopy(file: Blob) {
  const image = sharp(await file.arrayBuffer(), { limitInputPixels: IMAGE_SOURCE_PIXELS }).rotate();
  const { autoOrient: { width, height } } = await image.metadata();
  const scale = Math.min(1, 160 / Math.min(width, height), SMALL_PIXELS / Math.max(width, height));
  const bytes = await image.resize({ width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), fit: "fill" })
    .webp({ quality: 60 }).toBuffer();
  return new Blob([new Uint8Array(bytes)], { type: "image/webp" });
}

export const ticketImages: TicketImages = {
  prepare: sources => prepareTicketImages(sources),
  async send(files, { host, resumed }) {
    try { return await sendMedia(files, { host, resumed, request, small: smallCopy }); }
    catch (error) {
      throw remoteError(error instanceof MediaRefusedError ? "The file store did not accept an image. Retry with the same --request-id."
        : "Image upload outcome is unknown. Retry with the same --request-id.");
    }
  },
};
