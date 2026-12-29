"use node";

import { imageTransfer, INLINE_BYTES, packImage, unpackImage } from "./image_transfer";
import { ConvexError, v } from "convex/values";
import { internalJobAction } from "./functions";
import {
  pageContentType,
  isPageHtml,
  PAGE_LIMITS,
} from "../shared/ticket-pages";
import { optimizeImage } from "../shared/node/optimize-image";
import { prepareTemplatePicture, smallPreview } from "../shared/node/template-picture";
import type { Box } from "../shared/page-templates/types";
import { validatePreparedRaster } from "../shared/node/validate-raster";
import { optimizeEmbeddedImages } from "../shared/html-images";
import { IMAGE_SIDE, inspectRaster } from "../shared/image-optimization";
import { rasterTraits } from "../shared/raster-structure";

/** Embedded images a client prepared are validated, never re-encoded. */
async function acceptPrepared(file: File) {
  await validatePreparedRaster(new Uint8Array(await file.arrayBuffer()));
  return file;
}

/** Server-converted embedded images pass the same validation as client-prepared ones. */
async function convertEmbedded(file: File) {
  return acceptPrepared(await optimizeImage(file));
}

async function prepareBytes(
  path: string,
  sourceBytes: ArrayBuffer,
  prepared: boolean,
): Promise<{ bytes?: ArrayBuffer; rasterType?: string }> {
  const file = new File([sourceBytes], path, {
    type: pageContentType(path),
  });
  try {
    if (isPageHtml(path)) {
      const html = await optimizeEmbeddedImages(
        file,
        prepared ? acceptPrepared : convertEmbedded,
      );
      if (html.size > PAGE_LIMITS.maxTotalBytes)
        throw new Error("PAGE_TOO_LARGE");
      return html === file ? {} : { bytes: await html.arrayBuffer() };
    }
    const source = new Uint8Array(sourceBytes);
    const { type, width, height } = inspectRaster(source);
    const tiny =
      source.length <= 512 &&
      width <= IMAGE_SIDE &&
      height <= IMAGE_SIDE &&
      rasterTraits(source, type).clean;
    if (prepared || tiny)
      return { rasterType: await validatePreparedRaster(source) };
    const output = await optimizeImage(file);
    if (output.size > PAGE_LIMITS.maxTotalBytes)
      throw new Error("PAGE_TOO_LARGE");
    const bytes = await output.arrayBuffer();
    return {
      bytes,
      rasterType: await validatePreparedRaster(new Uint8Array(bytes)),
    };
  } catch (error) {
    if (error instanceof Error && error.message === "PAGE_TOO_LARGE")
      throw new ConvexError({ code: "PAGE_TOO_LARGE" });
    throw new ConvexError({ code: "PAGE_IMAGE_INVALID" });
  }
}

export const prepare = internalJobAction({
  name: "page_image_actions:prepare",
  args: { path: v.string(), bytes: imageTransfer, prepared: v.boolean() },
  handler: async (
    _ctx,
    args,
  ): Promise<{
    bytes?: Awaited<ReturnType<typeof packImage>>;
    rasterType?: string;
  }> => {
    const sourceBytes = await unpackImage(args.bytes);
    const output = await prepareBytes(args.path, sourceBytes, args.prepared);
    return {
      rasterType: output.rasterType,
      bytes: output.bytes ? await packImage(output.bytes) : undefined,
    };
  },
});

type Transfer = Awaited<ReturnType<typeof packImage>>;
export type TemplatePictureResult = { name: string } & (
  | { error: string }
  | { bytes: Transfer; type: "image/avif" | "image/webp"; width: number; height: number; papers: Record<string, string>; preview?: string }
);

/** Pictures of a template page: another size rule than HTML pages, and the colour around the places the page covers. */
export const prepareTemplate = internalJobAction({
  name: "page_image_actions:prepareTemplate",
  args: { pictures: v.array(v.object({ name: v.string(), bytes: imageTransfer, preview: v.optional(v.boolean()),
    places: v.array(v.object({ box: v.array(v.number()), beside: v.boolean() })) })) },
  handler: async (_ctx, { pictures }): Promise<TemplatePictureResult[]> => {
    const results: TemplatePictureResult[] = [];
    let room = INLINE_BYTES;
    // One after another: each picture is a few megabytes of pixels while it is open.
    for (const { name, bytes, places, preview } of pictures) {
      const source = new Uint8Array(await unpackImage(bytes));
      try {
        const { bytes: done, type, width, height, papers } = await prepareTemplatePicture(source, places.map(place => ({ box: place.box as Box, beside: place.beside })));
        const packed = await packImage(done.buffer, room);
        if (typeof packed !== "string") room -= packed.byteLength;
        results.push({ name, bytes: packed, type, width, height, papers, ...(preview ? { preview: await smallPreview(done) } : {}) });
      } catch (error) { results.push({ name, error: error instanceof Error ? error.message : "" }); }
    }
    return results;
  },
});
