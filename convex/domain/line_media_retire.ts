/** Hides files at once on unsend, withdrawal or expiry, and has them removed afterwards. */
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { retentionHeld } from "../../shared/pilot-settings";
import { internal } from "../_generated/api";
import { mediaCleanupEnabled } from "../pilot_access";
import {
  hideMedia,
  listIntakeMediaRows,
  mediaMessageUnsent,
  sweepLimit,
  type MediaId,
} from "./line_media";
import { MEDIA_WRITE_WINDOW_MS } from "./line_media_writes";

/** Immediately hides media for an unsent message and leaves its file to the gated cleanup. */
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
 * to `withdrawn`. Never removes a file itself.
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

  // Also sweep active ready rows whose message was unsent or intake withdrawn so cleanup can remove their files.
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
 * Hands files nobody may see any more to `line_capture_media:clear`, behind
 * MEDIA_CLEANUP_ENABLED: a mutation cannot reach the bucket. Only names written on a
 * row are ever removed, and a retention hold keeps everything.
 */
export async function reclaimMediaFiles(ctx: MutationCtx, options?: { now?: number; limit?: number }): Promise<number> {
  if (!await mediaCleanupEnabled(ctx) || retentionHeld(process.env)) return 0;
  const now = options?.now ?? Date.now();
  const due = await ctx.db.query("intakeMedia")
    .withIndex("by_reclaim", q => q.gte("reclaimAfter", 0).lte("reclaimAfter", now))
    .take(sweepLimit(options?.limit, 30));
  // Comes back by itself when the action does not finish.
  for (const row of due) await ctx.db.patch(row._id, { reclaimAfter: row.dropped.length ? now + MEDIA_WRITE_WINDOW_MS : undefined });
  const files = due.filter(row => row.dropped.length).map(row => ({ mediaId: row._id, keys: row.dropped }));
  if (files.length) await ctx.scheduler.runAfter(0, internal.line_capture_media.clear, { files });
  return due.length;
}

/** These files are gone. */
export async function finishMediaCleanup(ctx: MutationCtx, files: { mediaId: MediaId; keys: string[] }[]) {
  for (const { mediaId, keys } of files) {
    const row = await ctx.db.get(mediaId);
    if (!row) continue;
    const dropped = row.dropped.filter(key => !keys.includes(key));
    await ctx.db.patch(mediaId, { dropped, reclaimAfter: dropped.length ? row.reclaimAfter : undefined, updatedAt: Date.now() });
  }
}
