/** Pictures of Tickets as small copies that a sub agent can open. Loaded only for `study --pictures`. */
import sharp from "sharp";
import { IMAGE_SOURCE_PIXELS } from "../../shared/image-optimization";

export interface StudyPictures {
  /** The picture behind a link of a Ticket, as a JPEG. */
  small(url: string): Promise<Uint8Array>;
}

/** Text on a screenshot stays readable at this size, and a model pays for every pixel. */
const LONG_SIDE = 1_280;
const MAX_BYTES = 8 * 1024 * 1024;
const WAIT_MS = 20_000;

export const linkedPictures: StudyPictures = {
  async small(url) {
    const { protocol, hostname } = new URL(url);
    if (protocol !== "https:" && hostname !== "127.0.0.1") throw new Error("not a safe link");
    const response = await fetch(url, { signal: AbortSignal.timeout(WAIT_MS) });
    if (!response.ok || Number(response.headers.get("content-length") ?? 0) > MAX_BYTES) throw new Error(`the picture answered ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length > MAX_BYTES) throw new Error("the picture is too large");
    // The first frame of an animation is enough; `rotate` applies the camera's own turn before it is dropped.
    return await sharp(bytes, { limitInputPixels: IMAGE_SOURCE_PIXELS }).rotate()
      .resize({ width: LONG_SIDE, height: LONG_SIDE, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" }).jpeg({ quality: 78 }).toBuffer();
  },
};
