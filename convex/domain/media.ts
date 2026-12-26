import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { Actor } from "../authz";
import { createMediaJob } from "./media_jobs";
import { receiptIsGood, type MediaFile } from "./media_files";

/** What a client hands in for a file it sent. */
type StoredMedia = { key: string; receipt: string };

/** A file that began to arrive just before its right ended may still land. Nothing is removed before this has passed. */
const LAST_BYTES_MS = 60 * 60 * 1000;

export function requireOwnedUploadIntent(intent: Doc<"uploadIntents"> | null, actor: Actor<Id<"customers">, Id<"staff">>, secret: string) {
  if (!intent || intent.secret !== secret || intent.actorRole !== actor.role || intent.actorCustomerId !== actor.customerId
    || intent.actorStaffId !== actor.staffId) {
    throw new Error("UPLOAD_INTENT_NOT_FOUND");
  }
  return intent;
}

/** Reserve immutable keys and schedule work in the same transaction. */
export async function reserveIntentAssets(ctx: MutationCtx, intent: Doc<"uploadIntents">,
  assets: Doc<"mediaAssets">[], kind: "cancellation" | "intent_expiry"): Promise<Id<"mediaJobs">[]> {
  const jobIds: Id<"mediaJobs">[] = [];
  for (const asset of assets) {
    if (asset.intentId !== intent._id || asset.ticketId || asset.lifecycle === "attached") throw new Error("MEDIA_OWNERSHIP_CONFLICT");
    if (asset.jobId) { jobIds.push(asset.jobId); continue; }
    if (asset.lifecycle === "deleted") continue;
    const now = Date.now();
    const jobId = await createMediaJob(ctx, {
      kind, resourceScope: `asset:${asset._id}`, intentId: intent._id, keys: [asset.key], availableAt: Math.max(now, intent.expiresAt + LAST_BYTES_MS),
    });
    await ctx.db.patch(asset._id, { lifecycle: "deleting", jobId, updatedAt: now });
    jobIds.push(jobId);
  }
  return jobIds;
}

const assetOf = (ctx: MutationCtx, key: string) => ctx.db.query("mediaAssets").withIndex("by_key", q => q.eq("key", key)).unique();

/**
 * The files of an upload, in the order they were handed in, when every one of
 * them is stored. The receipt of the app Worker says so; what the file is was
 * fixed before it was sent.
 */
export async function acceptMedia(ctx: MutationCtx, intent: Doc<"uploadIntents">, media: readonly StoredMedia[]): Promise<MediaFile[]> {
  if (intent.status !== "pending" || intent.expiresAt <= Date.now()) throw new Error("UPLOAD_INTENT_INVALID");
  if (!media.length || media.length !== intent.files.length) throw new Error("UPLOAD_INCOMPLETE");
  if (new Set(media.map(item => item.key)).size !== media.length) throw new Error("UPLOAD_VERIFICATION_FAILED");
  return await Promise.all(media.map(async ({ key, receipt }) => {
    const file = intent.files.find(item => item.key === key), asset = await assetOf(ctx, key);
    if (!file || asset?.intentId !== intent._id || asset.ticketId) throw new Error("MEDIA_OWNERSHIP_CONFLICT");
    if (asset.lifecycle !== "pending" || asset.jobId) throw new Error("MEDIA_NOT_ATTACHABLE");
    if (!await receiptIsGood(key, receipt)) throw new Error("UPLOAD_VERIFICATION_FAILED");
    return file;
  }));
}

/** A repeated request must name the files that request put on the Ticket. */
export async function requireAttachedMedia(ctx: MutationCtx, intentId: Id<"uploadIntents">, media: readonly StoredMedia[], ticketId: Id<"tickets">) {
  for (const { key } of media) {
    const asset = await assetOf(ctx, key);
    if (asset?.intentId !== intentId || asset.ticketId !== ticketId) throw new Error("MEDIA_OWNERSHIP_CONFLICT");
    if (asset.lifecycle !== "attached") throw new Error("MEDIA_NOT_ATTACHABLE");
  }
}

/** Runs in the Ticket command transaction, after `acceptMedia` and before its receipt. */
export async function attachIntentAssets(ctx: MutationCtx, intent: Doc<"uploadIntents">, ticketId: Id<"tickets">) {
  for (const { key } of intent.files) {
    const asset = await assetOf(ctx, key);
    if (asset?.intentId !== intent._id || asset.lifecycle !== "pending" || asset.ticketId) throw new Error("MEDIA_NOT_ATTACHABLE");
    await ctx.db.patch(asset._id, { ticketId, lifecycle: "attached", updatedAt: Date.now() });
  }
  await ctx.db.patch(intent._id, { status: "attached", ticketId, updatedAt: Date.now() });
}
