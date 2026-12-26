"use node";

import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalJobAction } from "./functions";
import { createLine } from "./adapters/line";
import { openLineSecret } from "./line_crypto";
import { optimizeImage } from "../shared/node/optimize-image";
import { smallCopy } from "../shared/node/small-copy";
import { sendMedia, type SendRequest } from "../shared/send-media";

const request: SendRequest = async (method, url, { headers, body, signal }) => {
  const response = await fetch(url, { method, headers, body, signal });
  return { status: response.status, body: await response.json().catch(() => null) };
};

/**
 * Takes photos from LINE and puts them on their Ticket, made ready as the app makes them: the size cut
 * down, and where and on which phone they were taken removed. One that fails is left out by itself.
 */
export const copy = internalJobAction({
  name: "line_file_actions:copy", args: { copyId: v.id("lineFileCopies") },
  handler: async (ctx, { copyId }): Promise<void> => {
    const plan = await ctx.runQuery(internal.line_files.plan, { copyId });
    if (!plan) return;
    const line = createLine(await openLineSecret(plan.tokenCipher));
    for (const [index, { messageId }] of plan.files.entries()) {
      try {
        const { bytes, mimeType } = await line.getContent(messageId);
        // The app's own preparing reads the bytes: what is no picture is refused there, however it was sent.
        const ready = await optimizeImage(new File([new Uint8Array(bytes)], "LINE photo", { type: mimeType }));
        const picture = new File([ready], `LINE photo ${index + 1}.${ready.type === "image/jpeg" ? "jpg" : ready.type.split("/")[1]}`, { type: ready.type });
        const sending = await ctx.runMutation(internal.line_files.reserve, {
          copyId, messageId, file: { name: picture.name, size: picture.size, type: picture.type },
        });
        if (!sending) continue;
        const [{ receipt }] = await sendMedia([{ target: sending.target, file: picture }], { host: sending.host, resumed: false, request, small: smallCopy });
        await ctx.runMutation(internal.line_files.attach, { copyId, messageId, intentId: sending.intentId, receipt });
      } catch {
        await ctx.runMutation(internal.line_files.miss, { copyId, messageId });
      }
    }
  },
});
