/**
 * Keeps downloaded screenshots safely: the name of the file is written on the row
 * before a byte is sent, among the names to remove. It leaves that list only when the
 * file is really shown, so one that arrives late or after a crash is always cleaned up.
 */
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { LINE_CAPTURE_MAX_TOTAL_BYTES } from "../line_capture_media_fetch";
import type { IntakeMediaContentType } from "../line_capture_media_schema";
import {
  blockIntakeMediaSet,
  checkMediaAuthority,
  holdsLease,
  isTerminalMediaState,
  listIntakeMediaRows,
  markMediaAmbiguous,
  mediaMessageUnsent,
  RELEASED,
  warnMedia,
  type DbCtx,
  type MediaDoc,
  type MediaId,
} from "./line_media";
import { newLineFile } from "./media_files";

/** An action can send a file only while it runs, and Convex stops an action after 10 minutes. */
export const MEDIA_WRITE_WINDOW_MS = 11 * 60 * 1000;

/** Bytes already staged for the other files on the same message. */
async function otherIntakeMediaBytes(ctx: DbCtx, intakeId: Id<"lineCaptureIntakes">, excludeId: MediaId): Promise<number> {
  const rows = await listIntakeMediaRows(ctx, intakeId);
  return rows.reduce((total, row) => row._id !== excludeId && row.state === "ready" ? total + (row.size ?? 0) : total, 0);
}

/**
 * Gives the file a name BEFORE its bytes are sent. Also enforces the 8 MiB combined
 * intake budget (blocking the set with a warning rather than silently keeping a
 * partial subset).
 */
export async function reserveMediaWrite(
  ctx: MutationCtx,
  input: { mediaId: MediaId; leaseId: string; size: number; now?: number },
): Promise<{ ok: true; key: string } | { ok: false; code: string }> {
  const now = input.now ?? Date.now();
  const row = await ctx.db.get(input.mediaId);
  if (!holdsLease(row, input.leaseId, now)) return { ok: false, code: "LEASE_EXPIRED" };
  if (!Number.isSafeInteger(input.size) || input.size <= 0) return { ok: false, code: "MEDIA_MALFORMED" };

  const auth = await checkMediaAuthority(ctx, row, now);
  if (auth?.kind === "ambiguous") {
    await markMediaAmbiguous(ctx, row, auth.intakes, now);
    return { ok: false, code: "MEDIA_MATCH_AMBIGUOUS" };
  }
  if (!auth) return { ok: false, code: "AUTHORITY_REVOKED" };

  const otherBytes = await otherIntakeMediaBytes(ctx, auth.intake._id, row._id);
  if (otherBytes + input.size > LINE_CAPTURE_MAX_TOTAL_BYTES) {
    await warnMedia(ctx, row, "MEDIA_SIZE_LIMIT_EXCEEDED", now);
    await blockIntakeMediaSet(ctx, auth.intake._id, "MEDIA_SIZE_LIMIT_EXCEEDED", now, { excludeMediaId: row._id });
    return { ok: false, code: "MEDIA_SIZE_LIMIT_EXCEEDED" };
  }

  const key = newLineFile();
  // Cleanup waits until this file can no longer arrive.
  await ctx.db.patch(row._id, { dropped: [...row.dropped, key], reclaimAfter: now + MEDIA_WRITE_WINDOW_MS, updatedAt: now });
  return { ok: true, key };
}

/**
 * Shows a stored file to staff. If the lease expired, the message was unsent, the row
 * expired, authority ended or the 8 MiB cap was exceeded in the meantime, the file is
 * never shown and stays among the names to remove.
 */
export async function recordStagedMedia(
  ctx: MutationCtx,
  input: {
    mediaId: MediaId;
    leaseId: string;
    key: string;
    sha256: string;
    size: number;
    contentType: IntakeMediaContentType;
    width: number;
    height: number;
    now?: number;
  },
): Promise<{ settled: boolean; state: MediaDoc["state"] }> {
  const now = input.now ?? Date.now();
  const row = await ctx.db.get(input.mediaId);
  if (!row) throw new Error("MEDIA_UNAVAILABLE");
  if (row.key === input.key) return { settled: row.state === "ready", state: row.state };
  // Not a name that was made for this row.
  if (!row.dropped.includes(input.key)) return { settled: false, state: row.state };

  const unsent = await mediaMessageUnsent(ctx, row);
  const checked = !unsent ? await checkMediaAuthority(ctx, row, now) : null;
  const auth = checked?.kind === "authorized" ? checked : null;
  const otherBytes = auth ? await otherIntakeMediaBytes(ctx, auth.intake._id, row._id) : 0;
  const sizeExceeded = otherBytes + input.size > LINE_CAPTURE_MAX_TOTAL_BYTES;
  const leaseHeld = holdsLease(row, input.leaseId, now);

  if (leaseHeld && checked?.kind === "ambiguous") {
    await markMediaAmbiguous(ctx, row, checked.intakes, now);
    return { settled: false, state: "warning" };
  }

  if (!leaseHeld || unsent || row.expiresAt <= now || !auth || sizeExceeded) {
    const mine = row.state === "staging" && row.leaseId === input.leaseId;
    const nextState: MediaDoc["state"] =
      unsent ? "withdrawn"
        : row.expiresAt <= now && !isTerminalMediaState(row.state) ? "expired"
          : sizeExceeded && mine ? "warning"
            : row.state;
    if (nextState !== row.state) await ctx.db.patch(row._id, {
      state: nextState,
      ...(nextState === "withdrawn" ? { withdrawnAt: row.withdrawnAt ?? now } : {}),
      ...(nextState === "warning" ? { warningCode: "MEDIA_SIZE_LIMIT_EXCEEDED" as const } : {}),
      ...RELEASED,
      updatedAt: now,
    });
    if (sizeExceeded && auth && mine) {
      await blockIntakeMediaSet(ctx, auth.intake._id, "MEDIA_SIZE_LIMIT_EXCEEDED", now, { excludeMediaId: row._id });
    }
    return { settled: false, state: nextState };
  }

  const dropped = row.dropped.filter(key => key !== input.key);
  await ctx.db.patch(row._id, {
    state: "ready",
    key: input.key,
    dropped,
    reclaimAfter: dropped.length ? row.reclaimAfter : undefined,
    contentType: input.contentType,
    sha256: input.sha256,
    size: input.size,
    width: input.width,
    height: input.height,
    intakeRevision: auth.intake.revision,
    stagedAt: now,
    ...RELEASED,
    updatedAt: now,
  });
  return { settled: true, state: "ready" };
}
