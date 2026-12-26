"use node";

import sharp from "sharp";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalJobAction } from "./functions";
import { storeChatFile } from "./domain/media_files";
import { readPageFile } from "./domain/page_files";
import { CHAT_PICTURE_BYTES, CHAT_PICTURE_SIDE } from "../shared/chat-picture";
import { IMAGE_SOURCE_PIXELS } from "../shared/image-optimization";
import { smallPreview } from "../shared/node/template-picture";
import { assertPreparedRaster } from "../shared/raster-structure";

/** A new JPEG that LINE takes: at most 1024 px and 1 MB, with nothing but the pixels. */
async function chatCopy(source: ArrayBuffer) {
  const picture = sharp(Buffer.from(source), { limitInputPixels: IMAGE_SOURCE_PIXELS }).rotate().flatten({ background: "#fff" }).toColourspace("srgb")
    .resize({ width: CHAT_PICTURE_SIDE, height: CHAT_PICTURE_SIDE, fit: "inside", withoutEnlargement: true });
  for (const quality of [82, 68, 52, 36]) {
    const bytes = new Uint8Array(await picture.clone().jpeg({ quality }).toBuffer());
    if (bytes.length > CHAT_PICTURE_BYTES) continue;
    const { width, height } = assertPreparedRaster(bytes);
    return { bytes, width, height };
  }
  throw new Error("CHAT_PICTURE_TOO_LARGE");
}

/** Copies a shared page's first pictures. A picture that fails is left out; it never holds back a message. */
export const copyPage = internalJobAction({
  name: "chat_picture_actions:copyPage", args: { pageId: v.id("ticketPages") },
  handler: async (ctx, { pageId }): Promise<void> => {
    const plan = await ctx.runQuery(internal.chat_pictures.pagePlan, { pageId });
    for (const { path, order } of plan?.missing ?? []) {
      let name: string | null = null;
      try {
        const source = await readPageFile(plan!.folder, path);
        if (!source) continue;
        const { bytes, width, height } = await chatCopy(source);
        name = await ctx.runMutation(internal.chat_pictures.reservePageCopy, { pageId, folder: plan!.folder, order, width, height, thumb: await smallPreview(bytes) });
        if (!name) continue;
        await storeChatFile(name, bytes);
        await ctx.runMutation(internal.chat_pictures.keep, { name });
      } catch (error) {
        console.error({ code: "CHAT_PICTURE_NOT_COPIED", errorClass: error instanceof Error ? error.constructor.name : typeof error });
        if (name) await ctx.runMutation(internal.chat_pictures.drop, { name });
      }
    }
  },
});
