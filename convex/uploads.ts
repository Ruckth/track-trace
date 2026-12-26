import { validateFiles, sameFiles, MAX_MEDIA_FILES } from "../shared/media-policy";
import { actorMutation } from "./functions";
import { v } from "convex/values";
import { pendingFileValidator } from "./schema";
import type { Doc } from "./_generated/dataModel";
import { requireLegacyMedia } from "./pilot_access";
import { actorFields } from "./authz";
import { requireOwnedUploadIntent, reserveIntentAssets } from "./domain/media";
import { fullAddress, grantFor, newMediaKey, receiptFor } from "./domain/media_files";

/** Time to send everything. A phone on a slow line needs most of it for a long video. */
const INTENT_TTL_MS = 60 * 60 * 1000;
/** Uploads one person may start in an hour without using them. Files cost space until they are cleaned up. */
const MAX_UNUSED_PER_HOUR = 40, MAX_UNUSED_BYTES_PER_HOUR = 1024 ** 3;

function makeSecret() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Where every file goes and the right to send it there. A used upload comes with its receipts instead. */
async function handle(intent: Pick<Doc<"uploadIntents">, "_id" | "secret" | "ticketId" | "files" | "expiresAt">, resumed: boolean) {
  return {
    intentId: intent._id, secret: intent.secret, ticketId: intent.ticketId,
    /** Some files may have arrived before, so ask the Worker first. */
    resumed,
    /** For a tool outside the browser. The app itself serves the Worker on its own host. */
    host: fullAddress(""),
    files: await Promise.all(intent.files.map(async file => ({
      ...file, ...(intent.ticketId ? { receipt: await receiptFor(file.key) } : { grant: await grantFor(file, intent.expiresAt) }),
    }))),
  };
}

export const createUploadIntent = actorMutation({
  name: "uploads:createUploadIntent",
  args: {
    idempotencyKey: v.string(),
    files: v.array(pendingFileValidator),
  },
  handler: async (ctx, args) => {
    requireLegacyMedia();
    const { session, actor } = ctx;
    const idempotencyKey = args.idempotencyKey.trim();
    if (idempotencyKey.length < 16 || idempotencyKey.length > 128 || !args.files.length) {
      throw new Error("INVALID_UPLOAD_REQUEST");
    }
    validateFiles(args.files);

    const now = Date.now();
    const existing = await ctx.db
      .query("uploadIntents")
      .withIndex("by_idempotency", (q) => q.eq("actorRole", actor.role).eq("actorCustomerId", actor.customerId)
        .eq("actorStaffId", actor.staffId).eq("idempotencyKey", idempotencyKey))
      .order("desc")
      .first();
    if (existing && (existing.status === "attached" || (existing.status === "pending" && existing.expiresAt > now))) {
      if (!sameFiles(existing.files, args.files)) throw new Error("UPLOAD_REQUEST_CONFLICT");
      if (existing.status === "attached") return await handle(existing, true);
      // A retry gets the full time again.
      const expiresAt = now + INTENT_TTL_MS;
      await ctx.db.patch(existing._id, { expiresAt });
      return await handle({ ...existing, expiresAt }, true);
    }

    const recent = await ctx.db.query("uploadIntents").withIndex("by_actor", q => q.eq("actorRole", actor.role).eq("actorCustomerId", actor.customerId)
      .eq("actorStaffId", actor.staffId).gt("createdAt", now - 60 * 60 * 1000)).order("desc").take(200);
    const unused = recent.filter(intent => intent.status !== "attached");
    const bytes = [args, ...unused].flatMap(({ files }) => files).reduce((sum, file) => sum + file.size, 0);
    if (unused.length >= MAX_UNUSED_PER_HOUR || bytes > MAX_UNUSED_BYTES_PER_HOUR) throw new Error("TOO_MANY_UPLOADS");

    const files = args.files.map(({ name, size, type }) => ({ key: newMediaKey(), name, size, type }));
    const intentId = await ctx.db.insert("uploadIntents", {
      sessionId: session._id,
      secret: makeSecret(),
      idempotencyKey,
      files,
      status: "pending",
      // Recorded so the ticket created from this intent can be checked against
      // the same actor that requested the upload.
      ...actorFields(actor),
      createdAt: now,
      expiresAt: now + INTENT_TTL_MS,
      updatedAt: now,
    });
    for (const { key } of files) await ctx.db.insert("mediaAssets", { key, intentId, lifecycle: "pending", createdAt: now, updatedAt: now });
    return await handle((await ctx.db.get(intentId))!, false);
  },
});

export const cancelUploadIntent = actorMutation({
  name: "uploads:cancelUploadIntent",
  args: {
    intentId: v.string(),
    secret: v.string(),
  },
  handler: async (ctx, args) => {
    requireLegacyMedia();
    const intentId = ctx.db.normalizeId("uploadIntents", args.intentId);
    if (!intentId) throw new Error("UPLOAD_INTENT_NOT_FOUND");
    const intent = requireOwnedUploadIntent(await ctx.db.get(intentId), ctx.actor, args.secret);
    const assets = await ctx.db.query("mediaAssets").withIndex("by_intent", q => q.eq("intentId", intent._id)).take(MAX_MEDIA_FILES);
    const jobIds = await reserveIntentAssets(ctx, intent, assets.filter(asset => !asset.ticketId), "cancellation");
    if (intent.status === "pending" || intent.status === "expiring") await ctx.db.patch(intent._id, { status: "cancelled", updatedAt: Date.now() });
    const jobs = await Promise.all(jobIds.map(id => ctx.db.get(id)));
    // A terminal failure is data, so this response cannot roll back reservations
    // for other assets newly cancelled in this transaction.
    if (jobs.some(job => job?.state === "failed")) return { state: "failed" as const, jobIds };
    return { state: jobs.some(job => job?.state !== "completed") ? "queued" as const : "completed" as const, jobIds };
  },
});
