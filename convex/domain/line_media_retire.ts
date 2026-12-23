/** Hides files at once on unsend, withdrawal or expiry, and clears fixture blobs afterwards. */
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { retentionHeld } from "../../shared/pilot-settings";
import { localFixturesEnabled } from "../local_fixtures";
import {
  hideMedia,
  isTerminalMediaState,
  listIntakeMediaRows,
  mediaMessageUnsent,
  sweepLimit,
  type MediaId,
} from "./line_media";

/** Immediately hides media for an unsent message and marks blobs for gated/fixture reclaim. */
export async function withdrawMediaByMessage(
  ctx: MutationCtx,
  input: { botId: Id<"lineBots">; messageId: string; now?: number },
): Promise<{ withdrawn: boolean; mediaId?: MediaId }> {
  const row = await ctx.db.query("intakeMedia")
    .withIndex("by_bot_message", q => q.eq("botId", input.botId).eq("messageId", input.messageId))
    .unique();
  if (!row) return { withdrawn: false };
  if (row.state === "withdrawn") return { withdrawn: false, mediaId: row._id };
  await hideMedia(ctx, row, "withdrawn", input.now ?? Date.now());
  return { withdrawn: true, mediaId: row._id };
}

/** Immediately hides all media for a withdrawn intake. */
export async function withdrawMediaForIntake(
  ctx: MutationCtx,
  input: { intakeId: Id<"lineCaptureIntakes">; now?: number },
): Promise<{ withdrawnCount: number }> {
  const now = input.now ?? Date.now();
  const rows = (await listIntakeMediaRows(ctx, input.intakeId)).filter(row => row.state !== "withdrawn");
  for (const row of rows) await hideMedia(ctx, row, "withdrawn", now);
  return { withdrawnCount: rows.length };
}

/**
 * Expiry sweep: marks expired rows as `expired` and syncs unsent/withdrawn active rows
 * to `withdrawn`. Never deletes storage blobs itself.
 */
export async function expireStagedMedia(
  ctx: MutationCtx,
  options?: { now?: number; limit?: number },
): Promise<{ expired: number; withdrawn: number }> {
  const now = options?.now ?? Date.now();
  const limit = sweepLimit(options?.limit, 100);
  let expired = 0;
  let withdrawn = 0;

  for (const state of ["unmatched", "pending", "staging", "ready"] as const) {
    const due = await ctx.db.query("intakeMedia")
      .withIndex("by_state_expires", q => q.eq("state", state).lte("expiresAt", now))
      .take(limit);
    for (const row of due) await hideMedia(ctx, row, "expired", now);
    expired += due.length;
  }

  // Also sweep active ready rows whose message was unsent or intake withdrawn so fixture cleanup can reclaim them.
  const activeReady = await ctx.db.query("intakeMedia")
    .withIndex("by_state_expires", q => q.eq("state", "ready").gt("expiresAt", now))
    .take(limit);
  for (const row of activeReady) {
    const unsent = await mediaMessageUnsent(ctx, row);
    const intake = row.intakeId ? await ctx.db.get(row.intakeId) : null;
    const intakeGone = !intake || intake.state === "withdrawn" || intake.state === "dismissed"
      || intake.unsentAt !== undefined || intake.redactedAt !== undefined;
    if (!unsent && !intakeGone) continue;
    await hideMedia(ctx, row, "withdrawn", now);
    withdrawn++;
  }

  return { expired, withdrawn };
}

/**
 * Fixture-only bounded storage reclaim.
 * Deletes ONLY blobs explicitly recorded on `intakeMedia` rows with `source === "fixture"`.
 * Never touches unowned blobs, never touches non-fixture rows, and honors retention holds.
 * Real media cleanup (UploadThing / MEDIA_CLEANUP_ENABLED) stays disabled in preview.
 */
export async function reclaimFixtureMediaStorage(
  ctx: MutationCtx,
  options?: { now?: number; limit?: number },
): Promise<{ rows: number; deletedBlobs: number }> {
  if (!localFixturesEnabled() || retentionHeld(process.env)) return { rows: 0, deletedBlobs: 0 };
  const now = options?.now ?? Date.now();
  const due = await ctx.db.query("intakeMedia")
    .withIndex("by_reclaim", q => q.gte("reclaimAfter", 0).lte("reclaimAfter", now))
    .take(sweepLimit(options?.limit, 50));

  let rows = 0;
  let deletedBlobs = 0;
  /** False when the blob is still there and must be tried again. */
  async function removeBlob(storageId: Id<"_storage">) {
    try {
      if (await ctx.db.system.get("_storage", storageId)) {
        await ctx.storage.delete(storageId);
        deletedBlobs++;
      }
      return true;
    } catch {
      return false;
    }
  }

  for (const row of due) {
    if (row.source !== "fixture") continue;
    // Wait until any in-flight write claims have settled/reconciled.
    if ((row.writes?.length ?? 0) > 0) continue;

    const discarded: Id<"_storage">[] = [];
    for (const storageId of row.discarded) if (!await removeBlob(storageId)) discarded.push(storageId);

    // A file still in use keeps its blob; only its discarded copies go.
    const terminal = isTerminalMediaState(row.state);
    const kept = terminal && row.storageId && !await removeBlob(row.storageId) ? row.storageId : undefined;

    const failed = discarded.length > 0 || kept !== undefined;
    await ctx.db.patch(row._id, {
      discarded,
      ...(terminal ? { storageId: kept } : {}),
      reclaimAfter: failed ? now + 60_000 : undefined,
      updatedAt: now,
    });
    if (!failed) rows++;
  }

  return { rows, deletedBlobs };
}
