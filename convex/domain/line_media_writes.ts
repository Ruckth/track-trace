/**
 * Stores downloaded bytes safely: a private marker is reserved first, so a blob
 * that arrives late or after a crash is found again and never exposed or orphaned.
 */
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { hexToBase64, LINE_CAPTURE_MAX_TOTAL_BYTES } from "../line_capture_media_fetch";
import type { IntakeMediaContentType, IntakeMediaWrite } from "../line_capture_media_schema";
import {
  blockIntakeMediaSet,
  checkMediaAuthority,
  discardedWith,
  holdsLease,
  isTerminalMediaState,
  listIntakeMediaRows,
  markMediaAmbiguous,
  MEDIA_SWEEP_LIMIT,
  mediaMessageUnsent,
  RELEASED,
  warnMedia,
  type DbCtx,
  type MediaDoc,
  type MediaId,
} from "./line_media";

const MEDIA_WRITE_WINDOW_MS = 11 * 60 * 1000;
const MEDIA_WRITE_SCAN = 100;
const MEDIA_WRITE_SETTLE_MS = 5_000;
const MAX_OPEN_WRITES = 4;

/** Private per-write marker carried in the stored blob's content type. Never served. */
function mediaWriteType(marker: string): string {
  return `application/vnd.line-capture-media-write; write=${marker}`;
}

function makeWriteMarker(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}

/** Bytes already staged for the other files on the same message. */
async function otherIntakeMediaBytes(ctx: DbCtx, intakeId: Id<"lineCaptureIntakes">, excludeId: MediaId): Promise<number> {
  const rows = await listIntakeMediaRows(ctx, intakeId);
  return rows.reduce((total, row) => row._id !== excludeId && row.state === "ready" ? total + (row.size ?? 0) : total, 0);
}

/**
 * Reserves a private write marker BEFORE storing bytes in Convex `_storage`.
 * Also enforces the 8 MiB combined intake budget (blocking the set with a warning
 * rather than silently keeping a partial subset).
 */
export async function reserveMediaWrite(
  ctx: MutationCtx,
  input: {
    mediaId: MediaId;
    leaseId: string;
    sha256: string;
    size: number;
    contentType: IntakeMediaContentType;
    now?: number;
  },
): Promise<
  | { ok: true; marker: string; writeContentType: string }
  | { ok: false; code: string }
> {
  const now = input.now ?? Date.now();
  const row = await ctx.db.get(input.mediaId);
  if (!holdsLease(row, input.leaseId, now)) return { ok: false, code: "LEASE_EXPIRED" };
  if (!/^[0-9a-f]{64}$/.test(input.sha256) || !Number.isSafeInteger(input.size) || input.size <= 0) {
    return { ok: false, code: "MEDIA_MALFORMED" };
  }

  const auth = await checkMediaAuthority(ctx, row, now);
  if (auth?.kind === "ambiguous") {
    await markMediaAmbiguous(ctx, row, auth.intakes, now);
    return { ok: false, code: "MEDIA_MATCH_AMBIGUOUS" };
  }
  if (!auth) return { ok: false, code: "AUTHORITY_REVOKED" };

  const otherBytes = await otherIntakeMediaBytes(ctx, auth.intake._id, row._id);
  if (input.size > LINE_CAPTURE_MAX_TOTAL_BYTES || otherBytes + input.size > LINE_CAPTURE_MAX_TOTAL_BYTES) {
    await warnMedia(ctx, row, "MEDIA_SIZE_LIMIT_EXCEEDED", now);
    await blockIntakeMediaSet(ctx, auth.intake._id, "MEDIA_SIZE_LIMIT_EXCEEDED", now, { excludeMediaId: row._id });
    return { ok: false, code: "MEDIA_SIZE_LIMIT_EXCEEDED" };
  }

  const open = row.writes ?? [];
  if (open.length >= MAX_OPEN_WRITES) return { ok: false, code: "MEDIA_WRITE_BUSY" };

  const marker = makeWriteMarker();
  const write: IntakeMediaWrite = {
    marker,
    sha256: input.sha256,
    size: input.size,
    contentType: input.contentType,
    claimedAt: now,
    scannedTo: now - 1_000,
  };
  await ctx.db.patch(row._id, {
    writes: [...open, write],
    writeCheckAt: row.writeCheckAt ?? now + MEDIA_WRITE_WINDOW_MS,
    updatedAt: now,
  });
  return { ok: true, marker, writeContentType: mediaWriteType(marker) };
}

/**
 * Records a stored blob against its reservation.
 * Ownership is ALWAYS recorded: if the lease expired, the message was unsent,
 * the row expired, authority ended, or the 8 MiB cap was exceeded concurrently,
 * the blob is added to `discarded` (never exposed and never leaving an unowned orphan).
 */
export async function recordStagedMedia(
  ctx: MutationCtx,
  input: {
    mediaId: MediaId;
    leaseId: string;
    marker: string;
    sha256: string;
    size: number;
    contentType: IntakeMediaContentType;
    width: number;
    height: number;
    storageId: Id<"_storage">;
    now?: number;
  },
): Promise<{ settled: boolean; state: MediaDoc["state"] }> {
  const now = input.now ?? Date.now();
  const row = await ctx.db.get(input.mediaId);
  if (!row) throw new Error("MEDIA_UNAVAILABLE");

  // Reconciliation may already have recorded this exact blob.
  if (row.storageId === input.storageId || row.discarded.includes(input.storageId)) {
    return { settled: row.storageId === input.storageId && row.state === "ready", state: row.state };
  }

  const open = row.writes ?? [];
  const write = open.find(item => item.marker === input.marker);
  const blob = write ? await ctx.db.system.get("_storage", input.storageId) : null;
  const owned = !!write
    && !!blob
    && blob.contentType === mediaWriteType(write.marker)
    && blob.size === write.size
    && blob.sha256 === hexToBase64(write.sha256);

  // Never adopt or mark an unverified/unowned storageId for deletion.
  if (!owned) {
    return { settled: false, state: row.state };
  }

  const remaining = open.filter(item => item.marker !== input.marker);
  const writeClaim = { writes: remaining, writeCheckAt: remaining.length ? row.writeCheckAt : undefined };

  const unsent = await mediaMessageUnsent(ctx, row);
  const checked = !unsent ? await checkMediaAuthority(ctx, row, now) : null;
  const auth = checked?.kind === "authorized" ? checked : null;
  const otherBytes = auth ? await otherIntakeMediaBytes(ctx, auth.intake._id, row._id) : 0;
  const sizeExceeded = write.size > LINE_CAPTURE_MAX_TOTAL_BYTES || otherBytes + write.size > LINE_CAPTURE_MAX_TOTAL_BYTES;
  const leaseHeld = holdsLease(row, input.leaseId, now);
  const ambiguous = leaseHeld && checked?.kind === "ambiguous" ? checked.intakes : null;

  const settleable = leaseHeld
    && !unsent
    && row.expiresAt > now
    && !!auth
    && !sizeExceeded
    && input.size === write.size
    && input.sha256 === write.sha256
    && input.contentType === write.contentType;

  if (ambiguous) {
    await ctx.db.patch(row._id, {
      ...writeClaim,
      discarded: discardedWith(row.discarded, input.storageId),
      reclaimAfter: row.reclaimAfter ?? now,
    });
    await markMediaAmbiguous(ctx, row, ambiguous, now);
    return { settled: false, state: "warning" };
  }

  if (!settleable) {
    const discarded = discardedWith(row.discarded, input.storageId);
    const nextState: MediaDoc["state"] =
      unsent ? "withdrawn"
        : row.expiresAt <= now && !isTerminalMediaState(row.state) ? "expired"
          : sizeExceeded && row.state === "staging" && row.leaseId === input.leaseId ? "warning"
            : row.state;
    await ctx.db.patch(row._id, {
      ...writeClaim,
      discarded,
      reclaimAfter: row.reclaimAfter ?? now,
      ...(nextState !== row.state ? {
        state: nextState,
        ...(nextState === "withdrawn" ? { withdrawnAt: row.withdrawnAt ?? now } : {}),
        ...(nextState === "warning" ? { warningCode: "MEDIA_SIZE_LIMIT_EXCEEDED" as const } : {}),
        ...RELEASED,
      } : {}),
      updatedAt: now,
    });
    if (sizeExceeded && auth && row.state === "staging" && row.leaseId === input.leaseId) {
      await blockIntakeMediaSet(ctx, auth.intake._id, "MEDIA_SIZE_LIMIT_EXCEEDED", now, { excludeMediaId: row._id });
    }
    return { settled: false, state: nextState };
  }

  await ctx.db.patch(row._id, {
    ...writeClaim,
    state: "ready",
    storageId: input.storageId,
    contentType: write.contentType,
    sha256: write.sha256,
    size: write.size,
    width: input.width,
    height: input.height,
    intakeRevision: auth!.intake.revision,
    stagedAt: now,
    ...RELEASED,
    updatedAt: now,
  });
  return { settled: true, state: "ready" };
}

/**
 * Resolves unrecorded writes from `_storage` metadata using the exact private marker,
 * size and SHA-256. Never touches or deletes unowned blobs.
 */
export async function reconcileMediaWrites(ctx: MutationCtx, mediaId: MediaId, now = Date.now()) {
  const row = await ctx.db.get(mediaId);
  const writes = row?.writes ?? [];
  if (!row || writes.length === 0) return row;

  const settled = now - MEDIA_WRITE_SETTLE_MS;
  const from = Math.min(...writes.map(write => write.scannedTo));
  const until = Math.min(now, Math.max(...writes.map(write => write.claimedAt + MEDIA_WRITE_WINDOW_MS)));
  const blobs = await ctx.db.system.query("_storage")
    .withIndex("by_creation_time", q => q.gt("_creationTime", from).lte("_creationTime", until))
    .take(MEDIA_WRITE_SCAN);

  const complete = blobs.length < MEDIA_WRITE_SCAN;
  const reached = complete ? Math.min(until, settled) : blobs[blobs.length - 1]._creationTime;
  const byType = new Map(blobs.flatMap(blob => blob.contentType ? [[blob.contentType, blob] as const] : []));

  let storageId = row.storageId;
  let state = row.state;
  let sha256 = row.sha256;
  let size = row.size;
  let contentType = row.contentType;
  let stagedAt = row.stagedAt;
  const discarded = [...row.discarded];
  const remaining: IntakeMediaWrite[] = [];

  const auth = state === "staging" ? await checkMediaAuthority(ctx, row, now) : null;
  const authorized = auth?.kind === "authorized";
  const otherBytes = authorized ? await otherIntakeMediaBytes(ctx, auth.intake._id, row._id) : 0;

  for (const write of writes) {
    const blob = byType.get(mediaWriteType(write.marker));
    const windowEnd = write.claimedAt + MEDIA_WRITE_WINDOW_MS;
    if (!blob) {
      if (reached < windowEnd) remaining.push({ ...write, scannedTo: Math.max(write.scannedTo, reached) });
      continue;
    }
    if (storageId === blob._id || discarded.includes(blob._id)) continue;

    const validBlob = blob.size === write.size && blob.sha256 === hexToBase64(write.sha256);
    const usable = validBlob
      && state === "staging"
      && !storageId
      && authorized
      && otherBytes + write.size <= LINE_CAPTURE_MAX_TOTAL_BYTES;

    if (usable) {
      storageId = blob._id;
      state = "ready";
      sha256 = write.sha256;
      size = write.size;
      contentType = write.contentType;
      stagedAt = now;
    } else {
      discarded.push(blob._id);
    }
  }

  await ctx.db.patch(row._id, {
    state,
    storageId,
    sha256,
    size,
    contentType,
    stagedAt,
    discarded,
    writes: remaining,
    writeCheckAt: remaining.length ? now + 60_000 : undefined,
    ...(state === "ready" ? RELEASED : {}),
    ...(discarded.length > row.discarded.length ? { reclaimAfter: row.reclaimAfter ?? now } : {}),
    updatedAt: now,
  });
  return (await ctx.db.get(row._id))!;
}

export async function reconcileDueMediaWrites(ctx: MutationCtx, now = Date.now()): Promise<number> {
  const rows = await ctx.db
    .query("intakeMedia")
    .withIndex("by_write_check", q => q.gte("writeCheckAt", 0).lte("writeCheckAt", now))
    .take(MEDIA_SWEEP_LIMIT);
  for (const row of rows) await reconcileMediaWrites(ctx, row._id, now);
  return rows.length;
}
