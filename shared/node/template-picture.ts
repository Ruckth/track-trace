import sharp from "sharp";
import { IMAGE_ERRORS, IMAGE_SOURCE_BYTES, IMAGE_SOURCE_PIXELS, imageErrorCode, inspectRaster, nearlySamePixels } from "../image-optimization";
import { boxKey } from "../page-templates/draw";
import { TALL, TEMPLATE_PICTURE } from "../page-templates/limits";
import type { Box } from "../page-templates/types";
import { rasterTraits } from "../raster-structure";

export type TemplatePicture = {
  bytes: Uint8Array<ArrayBuffer>;
  type: "image/avif" | "image/webp";
  width: number;
  height: number;
  /** The colour around each asked place, by `boxKey`. */
  papers: Record<string, string>;
  /** Places without one clear background colour. */
  uneven: Box[];
};
type Pixels = { data: Uint8Array; width: number; height: number };

const LIKE = 12;
const channels = 3;

/** The most common colour in a part of the picture, and how much of the part looks like it. */
function commonColour({ data, width, height }: Pixels, left: number, top: number, right: number, bottom: number, skip?: Box) {
  const counts = new Map<number, number>();
  const each = (run: (at: number) => void) => {
    for (let y = Math.max(0, top); y < Math.min(height, bottom); y++) for (let x = Math.max(0, left); x < Math.min(width, right); x++) {
      if (skip && x >= skip[0] && x < skip[2] && y >= skip[1] && y < skip[3]) continue;
      run((y * width + x) * channels);
    }
  };
  let total = 0;
  each(at => { const colour = data[at] << 16 | data[at + 1] << 8 | data[at + 2]; counts.set(colour, (counts.get(colour) ?? 0) + 1); total++; });
  if (!total) return undefined;
  const [colour] = [...counts].reduce((best, entry) => entry[1] > best[1] ? entry : best);
  const [red, green, blue] = [colour >> 16, colour >> 8 & 255, colour & 255];
  let alike = 0;
  each(at => { if (Math.abs(data[at] - red) <= LIKE && Math.abs(data[at + 1] - green) <= LIKE && Math.abs(data[at + 2] - blue) <= LIKE) alike++; });
  return { colour: `rgb(${red},${green},${blue})`, share: alike / total };
}

function paper(pixels: Pixels, [left, top, width, height]: Box, beside: boolean) {
  const x1 = Math.floor(left * pixels.width / 100), y1 = Math.floor(top * pixels.height / 100);
  const x2 = Math.ceil((left + width) * pixels.width / 100), y2 = Math.ceil((top + height) * pixels.height / 100);
  if (!beside) return commonColour(pixels, x1, y1, x2, y2);
  const edge = Math.max(4, Math.round(pixels.width * 0.01));
  return commonColour(pixels, x1 - edge, y1 - edge, x2 + edge, y2 + edge, [x1, y1, x2, y2]) ?? commonColour(pixels, x1, y1, x2, y2);
}

/** The largest size a template picture keeps: enough to stay sharp when the page zooms in. */
export function templatePictureSize(width: number, height: number) {
  const box = height > width * TALL ? TEMPLATE_PICTURE.tall : TEMPLATE_PICTURE.wide;
  const scale = Math.min(1, box.width / width, box.height / height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** The top of a picture as a data address of about 2 KB, for a message that names the page. */
export async function smallPreview(picture: Uint8Array<ArrayBuffer>) {
  const small = await sharp(Buffer.from(picture.buffer, picture.byteOffset, picture.byteLength)).resize({ width: 144, height: 144, fit: "cover", position: "top" }).webp({ quality: 60 }).toBuffer();
  return `data:image/webp;base64,${small.toString("base64")}`;
}

/**
 * One picture for a template page: full size, AVIF with full colour, or lossless
 * WebP when AVIF would change it. An AVIF that is already clean and small enough
 * stays byte for byte, so the command and the server end with the same file.
 * Throws one of `IMAGE_ERRORS`.
 */
export async function prepareTemplatePicture(source: Uint8Array<ArrayBuffer>, places: readonly { box: Box; beside: boolean }[] = []): Promise<TemplatePicture> {
  try {
    if (source.length > IMAGE_SOURCE_BYTES) throw new Error(IMAGE_ERRORS.invalid);
    const info = inspectRaster(source);
    if (info.type === "image/x-icon") throw new Error(IMAGE_ERRORS.format);
    const traits = rasterTraits(source, info.type);
    if (traits.animated) throw new Error(IMAGE_ERRORS.animation);
    // Sharp recognises only Buffers from its own realm.
    const buffer = Buffer.from(source.buffer, source.byteOffset, source.byteLength);
    const { data, info: raw } = await sharp(buffer, { limitInputPixels: IMAGE_SOURCE_PIXELS, failOn: "warning" })
      .rotate().toColourspace("srgb").flatten({ background: "#fff" }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const size = templatePictureSize(raw.width, raw.height), same = size.width === raw.width && size.height === raw.height;
    const pixels: Pixels = same ? { data, ...size }
      : { data: await sharp(data, { raw: { width: raw.width, height: raw.height, channels } }).resize({ ...size, fit: "fill" }).raw().toBuffer(), ...size };
    const papers: Record<string, string> = {}, uneven: Box[] = [];
    for (const { box, beside } of places) {
      const found = paper(pixels, box, beside);
      if (!found) continue;
      papers[boxKey(box)] = found.colour;
      if (!beside && found.share < 0.5) uneven.push(box);
    }
    const done = (bytes: Uint8Array, type: TemplatePicture["type"]): TemplatePicture => ({ bytes: new Uint8Array(bytes), type, ...size, papers, uneven });
    if (same && info.type === "image/avif" && traits.clean) return done(source, "image/avif");
    const picture = sharp(pixels.data, { raw: { ...size, channels } });
    for (const quality of [80, 92]) {
      const bytes = await picture.clone().avif({ quality, effort: 4, chromaSubsampling: "4:4:4" }).toBuffer();
      if (nearlySamePixels(pixels.data, await sharp(bytes).removeAlpha().raw().toBuffer(), TEMPLATE_PICTURE.strayValues)) return done(bytes, "image/avif");
    }
    return done(await picture.clone().webp({ lossless: true, effort: 4 }).toBuffer(), "image/webp");
  } catch (error) {
    throw new Error(imageErrorCode(error));
  }
}
