/** The steps of one copy of LINE photos and videos onto a Ticket. `line_file_actions.copy` runs them. */
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { internalJobMutation, internalJobQuery } from "./functions";
import { pendingFileValidator } from "./schema";
import { validateFiles } from "../shared/media-policy";
import { MEDIA_POLICY } from "../shared/ticket-contracts";
import { copyTarget, doneWith, leaveOut, withdrawn } from "./domain/line_files";
import { acceptMedia, attachIntentAssets } from "./domain/media";
import { fullAddress, grantFor, newMediaKey } from "./domain/media_files";
import { applyTicketChange } from "./domain/tickets";

const copyId = v.id("lineFileCopies");
const file = { copyId, messageId: v.string() };
const UPLOAD_MS = 10 * 60_000;

export const plan = internalJobQuery({
  name: "line_files:plan", args: { copyId },
  handler: async (ctx, { copyId }) => {
    const copy = await ctx.db.get(copyId), bot = copy && await ctx.db.get(copy.botId);
    return copy && bot ? { tokenCipher: bot.tokenCipher, files: copy.files, createdAt: copy.createdAt } : null;
  },
});

/** The copy, if this file of it may still go on its Ticket. One that may not is dropped here. */
async function allowed(ctx: MutationCtx, id: Id<"lineFileCopies">, messageId: string) {
  const copy = await ctx.db.get(id);
  if (!copy?.files.some(item => item.messageId === messageId)) return null;
  const gone = await withdrawn(ctx, copy, messageId), ticket = gone ? undefined : await copyTarget(ctx, copy);
  if (ticket) return { copy, ticket };
  await doneWith(ctx, copy, messageId, !gone);
  return null;
}

/** Asked before a video is fetched: it is large, so not for nothing, and not for a Ticket that is full. */
export const still = internalJobMutation({
  name: "line_files:still", args: file,
  handler: async (ctx, { copyId, messageId }) => {
    const found = await allowed(ctx, copyId, messageId);
    if (!found) return false;
    const full = found.ticket.media.filter(item => item.type.startsWith("video/")).length >= MEDIA_POLICY.video.maxCount;
    if (full) await doneWith(ctx, found.copy, messageId, true);
    return !full;
  },
});

/** An upload of one file, as the app would start it, so it can be cleaned up like any other. */
export const reserve = internalJobMutation({
  name: "line_files:reserve", args: { ...file, file: pendingFileValidator },
  handler: async (ctx, args): Promise<{ intentId: Id<"uploadIntents">; host: string; target: Doc<"tickets">["media"][number] & { grant: string } } | null> => {
    const found = await allowed(ctx, args.copyId, args.messageId);
    if (!found) return null;
    const { copy, ticket } = found, now = Date.now();
    validateFiles([...ticket.media, args.file]);
    const stored = { key: newMediaKey(), ...args.file };
    const intentId = await ctx.db.insert("uploadIntents", {
      sessionId: copy.sessionId, secret: newMediaKey(), idempotencyKey: `line:${copy._id}:${args.messageId}`, files: [stored], status: "pending",
      actorRole: "customer", actorCustomerId: copy.customerId, createdAt: now, expiresAt: now + UPLOAD_MS, updatedAt: now,
    });
    await ctx.db.insert("mediaAssets", { key: stored.key, intentId, lifecycle: "pending", createdAt: now, updatedAt: now });
    return { intentId, host: fullAddress(""), target: { ...stored, grant: await grantFor(stored, now + UPLOAD_MS) } };
  },
});

export const attach = internalJobMutation({
  name: "line_files:attach", args: { ...file, intentId: v.id("uploadIntents"), receipt: v.string() },
  handler: async (ctx, { copyId, messageId, intentId, receipt }) => {
    const found = await allowed(ctx, copyId, messageId), intent = found && await ctx.db.get(intentId);
    if (!found || !intent) return;
    const { copy, ticket } = found;
    const media = [...ticket.media, ...await acceptMedia(ctx, intent, [{ key: intent.files[0].key, receipt }])];
    validateFiles(media);
    await applyTicketChange(ctx, {
      doc: ticket, expectedVersion: ticket.version, changes: { media }, action: "media_attached",
      // Sent by our own team, the photo is the team's in the history, with no staff account on it.
      author: { sessionId: copy.sessionId, createdVia: "line",
        ...(copy.teamMessageId ? { actorRole: "staff" as const } : { actorRole: "customer" as const, actorCustomerId: copy.customerId }) }, now: Date.now(),
    });
    // The customer reads it with the team's words, and not among the files of the issue they wrote.
    const words = copy.teamMessageId && await ctx.db.get(copy.teamMessageId);
    if (words) {
      const { key } = intent.files[0];
      await ctx.db.patch(words._id, { mediaKeys: [...(words.mediaKeys ?? []), key] });
      await ctx.db.patch(ticket._id, { replyMediaKeys: [...(ticket.replyMediaKeys ?? []), key] });
    }
    await attachIntentAssets(ctx, intent, ticket._id);
    await doneWith(ctx, copy, messageId, false);
  },
});

export const miss = internalJobMutation({
  name: "line_files:miss", args: file,
  handler: async (ctx, { copyId, messageId }) => {
    const found = await allowed(ctx, copyId, messageId);
    if (found) await doneWith(ctx, found.copy, messageId, true);
  },
});

/** Whatever the copy did not finish is counted as left out. */
export const giveUp = internalJobMutation({
  name: "line_files:giveUp", args: { copyId },
  handler: async (ctx, { copyId }) => {
    let copy = await ctx.db.get(copyId);
    for (const { messageId } of copy?.files ?? []) {
      copy = await ctx.db.get(copyId);
      if (copy) await doneWith(ctx, copy, messageId, !await withdrawn(ctx, copy, messageId));
    }
  },
});
