/**
 * Shared rules for private LINE screenshots: what a stored row means, which
 * message it belongs to, who may still use it and how it is hidden or flagged.
 * The steps live beside this file: line_media_match (webhook to message),
 * line_media_staging (download), line_media_writes (stored bytes),
 * line_media_retire (unsend, expiry, cleanup) and line_media_staff (reading).
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { IntakeMediaWarningCode } from "../line_capture_media_schema";
import {
  captureBot,
  captureMessageUnsent,
  currentCaptureIntake,
  flagCaptureWarning,
  LINE_CAPTURE_WINDOW_MS,
  lineCaptureEnabled,
} from "./line_capture";

export type DbCtx = Pick<QueryCtx, "db">;
export type MediaDoc = Doc<"intakeMedia">;
export type MediaId = Id<"intakeMedia">;
type Intake = Doc<"lineCaptureIntakes">;

export const MEDIA_SWEEP_LIMIT = 20;
export const RELEASED = { leaseId: undefined, leaseExpiresAt: undefined } as const;

export function isTerminalMediaState(state: MediaDoc["state"]): boolean {
  return state === "withdrawn" || state === "expired" || state === "warning";
}

/** Rows one sweep may touch: whole numbers from 1 to `max`. */
export function sweepLimit(requested: number | undefined, max: number) {
  return Math.max(1, Math.min(Math.trunc(requested ?? MEDIA_SWEEP_LIMIT) || MEDIA_SWEEP_LIMIT, max));
}

export function discardedWith(existing: Id<"_storage">[], storageId: Id<"_storage"> | undefined): Id<"_storage">[] {
  if (!storageId || existing.includes(storageId)) return existing;
  return [...existing, storageId];
}

export function listIntakeMediaRows(ctx: DbCtx, intakeId: Id<"lineCaptureIntakes">): Promise<MediaDoc[]> {
  return ctx.db
    .query("intakeMedia")
    .withIndex("by_intake", q => q.eq("intakeId", intakeId))
    .take(25);
}

export function mediaMessageUnsent(ctx: DbCtx, row: MediaDoc) {
  return captureMessageUnsent(ctx, row.botId, row.lineChatId, row.messageId, row.senderDigest);
}

/** The caller still holds the download lease it claimed. */
export function holdsLease(row: MediaDoc | null, leaseId: string, now: number): row is MediaDoc {
  return row?.state === "staging" && row.leaseId === leaseId && (row.leaseExpiresAt ?? 0) > now;
}

/**
 * Checks all eligible intakes from the same sender within the ±2 min window.
 * Returns "none", a unique "matched" intake, or "ambiguous" with candidate IDs so
 * we never silently attach media when matching is ambiguous.
 */
export async function matchIntakeWindow(ctx: DbCtx, row: MediaDoc, now: number): Promise<
  | { kind: "none" }
  | { kind: "matched"; intake: Intake }
  | { kind: "ambiguous"; intakes: Intake[] }
> {
  const candidates = await ctx.db
    .query("lineCaptureIntakes")
    .withIndex("by_chat_sender_time", q =>
      q.eq("chatId", row.chatId)
        .eq("joinedAt", row.joinedAt)
        .eq("senderDigest", row.senderDigest)
        .gte("messageTimestamp", row.messageTimestamp - LINE_CAPTURE_WINDOW_MS)
        .lte("messageTimestamp", row.messageTimestamp + LINE_CAPTURE_WINDOW_MS))
    .take(5);

  const eligible: Intake[] = [];
  for (const intake of candidates) {
    if (intake.botId !== row.botId) continue;
    if (intake.state === "withdrawn" || intake.state === "dismissed" || intake.unsentAt !== undefined) continue;
    if (intake.state !== "linked" && intake.expiresAt <= now) continue;
    const current = await currentCaptureIntake(ctx, intake._id, now);
    if (current) eligible.push(current);
  }
  if (candidates.length === 5) return { kind: "ambiguous", intakes: eligible };
  if (eligible.length === 0) return { kind: "none" };
  if (eligible.length === 1) return { kind: "matched", intake: eligible[0] };
  return { kind: "ambiguous", intakes: eligible };
}

/** The row was saved for this intake's bot, group membership and Project. */
export function belongsToIntake(row: MediaDoc, intake: Intake) {
  return intake.projectId === row.projectId && intake.botId === row.botId
    && intake.chatId === row.chatId && intake.joinedAt === row.joinedAt;
}

/**
 * Checks capture authority, intake, bot and unsend fence for a bound media row.
 * A later second mention from an otherwise authorized source returns `ambiguous`.
 */
export async function checkMediaAuthority(ctx: DbCtx, row: MediaDoc, now: number): Promise<
  | { kind: "authorized"; intake: Intake; bot: Doc<"lineBots"> }
  | { kind: "ambiguous"; intakes: Intake[] }
  | null
> {
  if (!row.intakeId || !lineCaptureEnabled()) return null;
  if (row.withdrawnAt !== undefined || row.expiresAt <= now) return null;
  if (await mediaMessageUnsent(ctx, row)) return null;
  const intake = await currentCaptureIntake(ctx, row.intakeId, now);
  if (!intake || !belongsToIntake(row, intake)) return null;
  const bot = await ctx.db.get(row.botId);
  if (!bot || !captureBot(bot) || bot.projectId !== row.projectId) return null;
  const match = await matchIntakeWindow(ctx, row, now);
  if (match.kind === "ambiguous") return match;
  if (match.kind !== "matched" || match.intake._id !== row.intakeId) return null;
  return { kind: "authorized", intake, bot };
}

/** Takes a row out of use at once. Its blobs, if any, wait for the gated cleanup. */
export async function hideMedia(
  ctx: MutationCtx,
  row: MediaDoc,
  state: "withdrawn" | "expired",
  now: number,
  extra: Partial<MediaDoc> = {},
) {
  const hasBlobs = !!row.storageId || row.discarded.length > 0;
  await ctx.db.patch(row._id, {
    state,
    ...(state === "withdrawn" ? { withdrawnAt: row.withdrawnAt ?? now } : {}),
    ...RELEASED,
    matchUntil: undefined,
    ...(hasBlobs ? { reclaimAfter: row.reclaimAfter ?? now } : {}),
    ...extra,
    updatedAt: now,
  });
}

/** Stops a row with a reason staff can read. The caller also flags the intake or its whole set. */
export async function warnMedia(
  ctx: MutationCtx,
  row: MediaDoc,
  warningCode: IntakeMediaWarningCode,
  now: number,
  extra: Partial<MediaDoc> = {},
) {
  await ctx.db.patch(row._id, { state: "warning", warningCode, ...RELEASED, ...extra, updatedAt: now });
}

/** Keeps a row private as a staff warning on every message it could belong to. */
export async function markMediaAmbiguous(ctx: MutationCtx, row: MediaDoc, intakes: Intake[], now: number) {
  await warnMedia(ctx, row, "MEDIA_MATCH_AMBIGUOUS", now, { matchUntil: undefined });
  for (const intake of intakes) await flagCaptureWarning(ctx, intake._id, "MEDIA_MATCH_AMBIGUOUS");
}

/**
 * Blocks all active siblings in an intake/imageSet when overflow, incomplete metadata,
 * or 8 MiB total byte limit triggers, so staff never sees a silently truncated subset.
 */
export async function blockIntakeMediaSet(
  ctx: MutationCtx,
  intakeId: Id<"lineCaptureIntakes">,
  warningCode: IntakeMediaWarningCode,
  now: number,
  options: { imageSetId?: string; excludeMediaId: MediaId },
) {
  for (const row of await listIntakeMediaRows(ctx, intakeId)) {
    if (row._id === options.excludeMediaId) continue;
    if (row.state === "withdrawn" || row.state === "expired") continue;
    if (options.imageSetId && row.imageSetId !== options.imageSetId) continue;
    const discarded = discardedWith(row.discarded, row.storageId);
    await warnMedia(ctx, row, warningCode, now, {
      storageId: undefined,
      discarded,
      ...(discarded.length ? { reclaimAfter: row.reclaimAfter ?? now } : {}),
    });
  }
  await flagCaptureWarning(ctx, intakeId, warningCode);
}
