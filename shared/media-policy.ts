import { MEDIA_POLICY } from "./ticket-contracts";
const IMAGE_MAX_BYTES = MEDIA_POLICY.image.maxBytes;
const VIDEO_MAX_BYTES = MEDIA_POLICY.video.maxBytes;
export const MAX_MEDIA_FILES = MEDIA_POLICY.image.maxCount + MEDIA_POLICY.video.maxCount;

/** What a Ticket can hold: the pictures `assertPreparedRaster` accepts and the videos phones make. */
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif", "image/x-icon"];
const VIDEO_TYPES = ["video/mp4", "video/quicktime", "video/x-m4v", "video/3gpp", "video/webm"];
export const isMediaType = (type: string) => IMAGE_TYPES.includes(type) || VIDEO_TYPES.includes(type);

/** Whether the first bytes belong to a video of this type. */
export function isVideoStart(bytes: Uint8Array, type: string) {
  if (type === "video/webm") return [0x1a, 0x45, 0xdf, 0xa3].every((byte, index) => bytes[index] === byte);
  // The others are boxes with a name. A recording starts with one of these.
  return ["ftyp", "moov", "mdat", "wide", "free", "skip"].includes(String.fromCharCode(...bytes.subarray(4, 8)));
}

export function validateFiles(files: Array<{ name: string; size: number; type: string }>) {
  const images = files.filter((file) => IMAGE_TYPES.includes(file.type));
  const videos = files.filter((file) => VIDEO_TYPES.includes(file.type));
  if (images.length + videos.length !== files.length) throw new Error("IMAGE_VIDEO_ONLY");
  if (images.length > 10 || videos.length > 3) throw new Error("MEDIA_LIMIT_EXCEEDED");
  if (images.some((file) => !Number.isSafeInteger(file.size) || file.size <= 0 || file.size > IMAGE_MAX_BYTES)) {
    throw new Error("IMAGE_TOO_LARGE");
  }
  if (videos.some((file) => !Number.isSafeInteger(file.size) || file.size <= 0 || file.size > VIDEO_MAX_BYTES)) {
    throw new Error("VIDEO_TOO_LARGE");
  }
  if (files.some((file) => !file.name.trim() || file.name.length > 255)) {
    throw new Error("INVALID_FILE_METADATA");
  }
}

export function fileSignature(file: { name: string; size: number; type: string }) {
  return `${file.name}\u0000${file.size}\u0000${file.type}`;
}

export function sameFiles(
  expected: Array<{ name: string; size: number; type: string }>,
  actual: Array<{ name: string; size: number; type: string }>,
) {
  const left = expected.map(fileSignature).sort();
  const right = actual.map(fileSignature).sort();
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

