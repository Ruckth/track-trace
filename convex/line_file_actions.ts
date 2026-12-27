"use node";

import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import { internalJobAction } from "./functions";
import { createLine } from "./adapters/line";
import { GIVE_UP_MS } from "./domain/line_files";
import { openLineSecret } from "./line_crypto";
import { isMediaType, isVideoStart } from "../shared/media-policy";
import { optimizeImage } from "../shared/node/optimize-image";
import { smallCopy } from "../shared/node/small-copy";
import { sendMedia, type SendRequest } from "../shared/send-media";

const request: SendRequest = async (method, url, { headers, body, signal }) => {
  const response = await fetch(url, { method, headers, body, signal });
  return { status: response.status, body: await response.json().catch(() => null) };
};

type Line = ReturnType<typeof createLine>;
const EXTENSIONS: Record<string, string> = { "video/quicktime": "mov", "video/x-m4v": "m4v", "video/3gpp": "3gp" };

/** A photo, made ready as the app makes it: the size cut down, and where and on which phone it was taken removed. */
async function photo(line: Line, messageId: string, number: number) {
  const { bytes, mimeType } = await line.getContent(messageId);
  // The app's own preparing reads the bytes: what is no picture is refused there, however it was sent.
  const ready = await optimizeImage(new File([new Uint8Array(bytes)], "LINE photo", { type: mimeType }));
  return new File([ready], `LINE photo ${number}.${ready.type === "image/jpeg" ? "jpg" : ready.type.split("/")[1]}`, { type: ready.type });
}

/** A video as LINE hands it out. The app changes no video either, so its bytes stay. */
async function video(line: Line, messageId: string, number: number) {
  const { bytes, mimeType } = await line.getVideo(messageId);
  const said = mimeType?.split(";")[0].trim().toLowerCase();
  const type = !said || said === "application/octet-stream" ? "video/mp4" : said;
  if (!type.startsWith("video/") || !isMediaType(type) || !isVideoStart(bytes, type)) throw new Error("LINE_CONTENT_UNSUPPORTED");
  return new File([bytes], `LINE video ${number}.${EXTENSIONS[type] ?? type.split("/")[1]}`, { type });
}

/** LINE's picture of a video, checked and cut down like any other. */
async function still(line: Line, messageId: string) {
  const { bytes, mimeType } = await line.getPreview(messageId);
  return smallCopy(await optimizeImage(new File([new Uint8Array(bytes)], "LINE preview", { type: mimeType })));
}

async function carry(ctx: ActionCtx, line: Line, copyId: Id<"lineFileCopies">, messageId: string, file: File) {
  const sending = await ctx.runMutation(internal.line_files.reserve, {
    copyId, messageId, file: { name: file.name, size: file.size, type: file.type },
  });
  if (!sending) return;
  const small = file.type.startsWith("video/") ? () => still(line, messageId) : smallCopy;
  const [{ receipt }] = await sendMedia([{ target: sending.target, file }], { host: sending.host, resumed: false, request, small });
  await ctx.runMutation(internal.line_files.attach, { copyId, messageId, intentId: sending.intentId, receipt });
}

/**
 * Takes photos and videos from LINE and puts them on their Ticket. One that fails is left out by itself.
 * One file is held at a time. A video that LINE is still preparing, or did not hand out this time, is asked
 * for again later, so it holds back nothing; `giveUp` ends the asking.
 */
export const copy = internalJobAction({
  name: "line_file_actions:copy", args: { copyId: v.id("lineFileCopies") },
  handler: async (ctx, { copyId }): Promise<void> => {
    const plan = await ctx.runQuery(internal.line_files.plan, { copyId });
    if (!plan) return;
    const line = createLine(await openLineSecret(plan.tokenCipher));
    // Photos first: they are ready at once.
    const files = [...plan.files.entries()].sort(([, a], [, b]) => Number(a.type === "video") - Number(b.type === "video"));
    let preparing = false;
    for (const [index, { messageId, type }] of files) {
      try {
        if (type !== "video") {
          await carry(ctx, line, copyId, messageId, await photo(line, messageId, index + 1));
          continue;
        }
        if (!await ctx.runMutation(internal.line_files.still, { copyId, messageId })) continue;
        const state = await line.preparation(messageId);
        if (state === "processing") preparing = true;
        else if (state === "failed") throw new Error("LINE_CONTENT_EXPIRED");
        else await carry(ctx, line, copyId, messageId, await video(line, messageId, index + 1));
      } catch (error) {
        const code = error instanceof Error ? error.message : "";
        // A long download breaks off more easily than a photo, and there is time to ask again.
        if (code === "LINE_CONTENT_PREPARING" || (type === "video" && code === "LINE_CONTENT_UNAVAILABLE")) preparing = true;
        else await ctx.runMutation(internal.line_files.miss, { copyId, messageId });
      }
    }
    // The pauses grow with the wait, from 5 seconds to a minute.
    const waited = Date.now() - plan.createdAt, pause = Math.min(60_000, Math.max(5_000, waited / 2));
    if (preparing && waited + pause < GIVE_UP_MS) await ctx.scheduler.runAfter(pause, internal.line_file_actions.copy, { copyId });
  },
});
