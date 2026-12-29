import { CHAT_PICTURE_BYTES, CHAT_PICTURE_SIDE } from "../../../shared/chat-picture";
import { withoutMetadata } from "../../../shared/raster-structure";

/** The copy of a photo a LINE group may see: a new JPEG, at most 1024 px and 1 MB, without camera notes. */
export async function chatCopy(source: string | Blob) {
  let blob = source;
  if (typeof blob === "string") {
    const response = await fetch(blob);
    if (!response.ok) throw new Error("MEDIA_UNAVAILABLE");
    blob = await response.blob();
  }
  const image = await createImageBitmap(blob, { imageOrientation: "from-image" });
  const scale = Math.min(1, CHAT_PICTURE_SIDE / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const paint = canvas.getContext("2d")!;
  // JPEG has no see-through parts.
  paint.fillStyle = "#fff";
  paint.fillRect(0, 0, canvas.width, canvas.height);
  paint.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  for (const quality of [0.82, 0.68, 0.52, 0.36]) {
    const picture = await new Promise<Blob | null>(done => canvas.toBlob(done, "image/jpeg", quality));
    const bytes = picture && withoutMetadata(new Uint8Array(await picture.arrayBuffer()), "image/jpeg");
    if (bytes && bytes.length <= CHAT_PICTURE_BYTES) return bytes.buffer;
  }
  throw new Error("IMAGE_INVALID");
}
