import sharp from "sharp";
import { smallScale } from "../image-limits";
import { IMAGE_SOURCE_PIXELS } from "../image-optimization";

/** The picture of a few kilobytes that stands for a photo in lists and chats, for a sender that is no browser. */
export async function smallCopy(file: Blob) {
  const image = sharp(await file.arrayBuffer(), { limitInputPixels: IMAGE_SOURCE_PIXELS }).rotate();
  const { autoOrient: { width, height } } = await image.metadata();
  const scale = smallScale(width, height);
  const bytes = await image.resize({ width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), fit: "fill" })
    .webp({ quality: 60 }).toBuffer();
  return new Blob([new Uint8Array(bytes)], { type: "image/webp" });
}
