/** Leases a matched file for download, and ends that lease with a warning, a retry or a recovery. */
import { internal } from "../_generated/api";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { IntakeMediaWarningCode } from "../line_capture_media_schema";
import { flagCaptureWarning, lineCaptureEnabled } from "./line_capture";
import {
  blockIntakeMediaSet,
  checkMediaAuthority,
  hideMedia,
  holdsLease,
  markMediaAmbiguous,
  mediaMessageUnsent,
  RELEASED,
  sweepLimit,
  warnMedia,
  type MediaId,
} from "./line_media";

export const MEDIA_LEASE_MS = 90_000;
const MEDIA_MAX_ATTEMPTS = 2;

/** Claims a fenced lease for bounded media download and staging. */
export async function claimMediaForStaging(
  ctx: MutationCtx,
  input: { mediaId: MediaId; now?: number; scheduleRecovery?: boolean },
) {
  const now = input.now ?? Date.now();
  const row = await ctx.db.get(input.mediaId);
  if (!row || (row.state !== "pending" && row.state !== "staging")) return null;
  if (row.availableAt > now || (row.leaseExpiresAt ?? 0) > now) return null;

  if (await mediaMessageUnsent(ctx, row)) {
    await hideMedia(ctx, row, "withdrawn", now);
    return null;
  }
  if (row.expiresAt <= now) {
    await hideMedia(ctx, row, "expired", now);
    return null;
  }

  const auth = await checkMediaAuthority(ctx, row, now);
  if (auth?.kind === "ambiguous") {
    await markMediaAmbiguous(ctx, row, auth.intakes, now);
    return null;
  }
  if (!auth) {
    await hideMedia(ctx, row, "withdrawn", now);
    return null;
  }

  const attempt = row.attempt + 1;
  if (attempt > MEDIA_MAX_ATTEMPTS) {
    await warnMedia(ctx, row, "MEDIA_DOWNLOAD_UNAVAILABLE", now, { attempt });
    await flagCaptureWarning(ctx, auth.intake._id, "MEDIA_DOWNLOAD_UNAVAILABLE");
    return null;
  }

  const leaseId = crypto.randomUUID();
  await ctx.db.patch(row._id, {
    state: "staging",
    attempt,
    leaseId,
    leaseExpiresAt: now + MEDIA_LEASE_MS,
    updatedAt: now,
  });
  if (input.scheduleRecovery !== false) {
    await ctx.scheduler.runAfter(MEDIA_LEASE_MS, internal.line_capture_media.stage, { mediaId: row._id });
  }
  return {
    mediaId: row._id,
    messageId: row.messageId,
    tokenCipher: auth.bot.tokenCipher,
    leaseId,
    attempt,
  };
}

/** Rechecks active lease, signed authority, unsend fence and tokenCipher immediately before fetching bytes. */
export async function authorizeMediaFetch(
  ctx: QueryCtx,
  input: { mediaId: MediaId; leaseId: string; tokenCipher: string; now?: number },
): Promise<boolean> {
  const now = input.now ?? Date.now();
  const row = await ctx.db.get(input.mediaId);
  if (!holdsLease(row, input.leaseId, now)) return false;
  const auth = await checkMediaAuthority(ctx, row, now);
  return auth?.kind === "authorized" && auth.bot.tokenCipher === input.tokenCipher;
}

/** Records a validation or upstream warning under an active lease (late calls ignored). */
export async function recordMediaWarning(
  ctx: MutationCtx,
  input: {
    mediaId: MediaId;
    leaseId: string;
    warningCode: IntakeMediaWarningCode;
    blockIntakeSet?: boolean;
    now?: number;
  },
): Promise<boolean> {
  const now = input.now ?? Date.now();
  const row = await ctx.db.get(input.mediaId);
  if (!holdsLease(row, input.leaseId, now)) return false;
  if (await mediaMessageUnsent(ctx, row)) {
    await hideMedia(ctx, row, "withdrawn", now);
    return false;
  }
  await warnMedia(ctx, row, input.warningCode, now);
  if (!row.intakeId) return true;
  if (input.blockIntakeSet) {
    await blockIntakeMediaSet(ctx, row.intakeId, input.warningCode, now, { excludeMediaId: row._id });
  } else {
    await flagCaptureWarning(ctx, row.intakeId, input.warningCode);
  }
  return true;
}

/** Handles transient download errors under an active lease with bounded retry. */
export async function failMediaAttempt(
  ctx: MutationCtx,
  input: { mediaId: MediaId; leaseId: string; now?: number; scheduleRetry?: boolean },
): Promise<void> {
  const now = input.now ?? Date.now();
  const row = await ctx.db.get(input.mediaId);
  if (!holdsLease(row, input.leaseId, now)) return;

  if (row.attempt < MEDIA_MAX_ATTEMPTS && row.expiresAt > now) {
    const backoff = 5_000 * row.attempt;
    await ctx.db.patch(row._id, { state: "pending", availableAt: now + backoff, ...RELEASED, updatedAt: now });
    if (input.scheduleRetry !== false) {
      await ctx.scheduler.runAfter(backoff, internal.line_capture_media.stage, { mediaId: row._id });
    }
    return;
  }

  await warnMedia(ctx, row, "MEDIA_DOWNLOAD_UNAVAILABLE", now);
  if (row.intakeId) await flagCaptureWarning(ctx, row.intakeId, "MEDIA_DOWNLOAD_UNAVAILABLE");
}

/** Recovers expired staging leases, stuck pending items and due unmatched retries. */
export async function recoverStagedMedia(
  ctx: MutationCtx,
  options?: { now?: number; limit?: number },
): Promise<{ staged: number; retriedMatch: number }> {
  if (!lineCaptureEnabled()) return { staged: 0, retriedMatch: 0 };
  const now = options?.now ?? Date.now();
  const limit = sweepLimit(options?.limit, 50);

  const [waiting, expiredLeases, unmatched] = await Promise.all([
    ctx.db.query("intakeMedia").withIndex("by_state_available", q => q.eq("state", "pending").lte("availableAt", now)).take(limit),
    ctx.db.query("intakeMedia").withIndex("by_state_lease", q => q.eq("state", "staging").lte("leaseExpiresAt", now)).take(limit),
    ctx.db.query("intakeMedia").withIndex("by_state_available", q => q.eq("state", "unmatched").lte("availableAt", now)).take(limit),
  ]);

  const live = [...waiting, ...expiredLeases].filter(row => row.expiresAt > now);
  for (const row of live) await ctx.scheduler.runAfter(0, internal.line_capture_media.stage, { mediaId: row._id });
  for (const row of unmatched) await ctx.scheduler.runAfter(0, internal.line_capture_media.retryMatch, { mediaId: row._id });
  return { staged: live.length, retriedMatch: unmatched.length };
}
