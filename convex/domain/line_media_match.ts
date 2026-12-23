/** Saves signed LINE file events and finds the message each file belongs to. */
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import {
  LINE_CAPTURE_MAX_IMAGES,
  LINE_CAPTURE_STAGING_TTL_MS,
  parseLineImageSet,
} from "../line_capture_media_fetch";
import type { IntakeMediaWarningCode } from "../line_capture_media_schema";
import { admittedLineProject } from "./line";
import {
  captureBot,
  captureEnrollment,
  captureMessageUnsent,
  flagCaptureWarning,
  LINE_CAPTURE_WINDOW_MS,
  lineCaptureEnabled,
  type LineCaptureMediaEvent,
} from "./line_capture";
import {
  blockIntakeMediaSet,
  hideMedia,
  listIntakeMediaRows,
  markMediaAmbiguous,
  matchIntakeWindow,
  mediaMessageUnsent,
  warnMedia,
  type MediaDoc,
  type MediaId,
} from "./line_media";

const FUTURE_SKEW_MS = 5 * 60_000;
const MATCH_RETRY_DELAYS_MS = [2_000, 8_000, 20_000, 40_000, 50_000] as const;

type Outcome = { state: MediaDoc["state"]; warningCode?: IntakeMediaWarningCode };
type BindProblem = { code: IntakeMediaWarningCode; blocksSet: boolean; imageSetId?: string };

/** Why a file cannot be staged beside the others on its message, if it can't. */
function bindProblem(row: MediaDoc, others: MediaDoc[]): BindProblem | null {
  const alone = (code: IntakeMediaWarningCode): BindProblem => ({ code, blocksSet: false });
  const wholeSet = (code: IntakeMediaWarningCode, imageSetId?: string): BindProblem => ({ code, blocksSet: true, imageSetId });

  if (row.fileType === "file") return alone("UNSUPPORTED_FILE_PDF");
  if (row.fileType !== "image") return alone("UNSUPPORTED_MEDIA_TYPE");
  if (row.contentProvider === "external") return alone("MEDIA_EXTERNAL_UNSUPPORTED");
  if (row.imageSetInvalid) return wholeSet("IMAGE_SET_METADATA_INCOMPLETE", row.imageSetId);

  const set = row.imageSetId === undefined ? { kind: "none" as const }
    : parseLineImageSet({ id: row.imageSetId, index: row.imageSetIndex, total: row.imageSetTotal });
  if (set.kind === "invalid") return wholeSet(set.warning, set.rawId);
  if (set.kind === "overflow") return wholeSet(set.warning, set.id);
  if (set.kind === "valid") {
    const sameSet = others.filter(item => item.imageSetId === set.id);
    if (sameSet.some(item => item.imageSetTotal !== set.total || item.imageSetIndex === set.index)) {
      return wholeSet("IMAGE_SET_METADATA_INCOMPLETE", set.id);
    }
    if (sameSet.some(item => item.warningCode === "IMAGE_SET_OVERFLOW" || item.warningCode === "IMAGE_SET_METADATA_INCOMPLETE")) {
      return alone(sameSet.find(item => item.warningCode)?.warningCode ?? "IMAGE_SET_METADATA_INCOMPLETE");
    }
  }

  const images = others.filter(item => item.fileType === "image");
  if (images.some(item => item.warningCode === "MEDIA_COUNT_LIMIT_EXCEEDED" || item.warningCode === "IMAGE_SET_OVERFLOW")) {
    return alone(images.find(item => item.warningCode)?.warningCode ?? "MEDIA_COUNT_LIMIT_EXCEEDED");
  }
  if (images.length >= LINE_CAPTURE_MAX_IMAGES) return wholeSet("MEDIA_COUNT_LIMIT_EXCEEDED");
  return null;
}

/**
 * Binds an unmatched or newly created media row to its matched intake, enforcing
 * fileType, contentProvider, imageSet metadata/overflow, and max-2 image rules.
 */
async function bindRowToIntake(
  ctx: MutationCtx,
  row: MediaDoc,
  intake: Doc<"lineCaptureIntakes">,
  now: number,
  schedule: boolean,
): Promise<Outcome> {
  const others = (await listIntakeMediaRows(ctx, intake._id)).filter(
    item => item._id !== row._id && item.state !== "withdrawn" && item.state !== "expired",
  );
  const bound = {
    intakeId: intake._id,
    intakeRevision: intake.revision,
    expiresAt: Math.min(row.expiresAt, intake.createdAt + LINE_CAPTURE_STAGING_TTL_MS),
    matchUntil: undefined,
  };

  const problem = bindProblem(row, others);
  if (problem) {
    await warnMedia(ctx, row, problem.code, now, bound);
    if (problem.blocksSet) {
      await blockIntakeMediaSet(ctx, intake._id, problem.code, now, { imageSetId: problem.imageSetId, excludeMediaId: row._id });
    } else {
      await flagCaptureWarning(ctx, intake._id, problem.code);
    }
    return { state: "warning", warningCode: problem.code };
  }

  await ctx.db.patch(row._id, { ...bound, state: "pending", availableAt: now, updatedAt: now });
  if (schedule) await ctx.scheduler.runAfter(0, internal.line_capture_media.stage, { mediaId: row._id });
  return { state: "pending" };
}

/** Binds or flags a waiting row. Null means no message has arrived for it yet. */
async function settleMatch(ctx: MutationCtx, row: MediaDoc, now: number, schedule: boolean): Promise<Outcome & { matched: boolean } | null> {
  const match = await matchIntakeWindow(ctx, row, now);
  if (match.kind === "matched") return { ...await bindRowToIntake(ctx, row, match.intake, now, schedule), matched: true };
  if (match.kind === "none") return null;
  await markMediaAmbiguous(ctx, row, match.intakes, now);
  return { state: "warning", warningCode: "MEDIA_MATCH_AMBIGUOUS", matched: false };
}

/** LINE may deliver an event twice, under the same message or the same webhook event. */
async function savedMedia(ctx: MutationCtx, botId: Id<"lineBots">, event: LineCaptureMediaEvent) {
  return await ctx.db.query("intakeMedia")
    .withIndex("by_bot_message", q => q.eq("botId", botId).eq("messageId", event.messageId))
    .unique()
    ?? await ctx.db.query("intakeMedia")
      .withIndex("by_bot_event", q => q.eq("botId", botId).eq("webhookEventId", event.webhookEventId))
      .unique();
}

function imageSetFields(event: LineCaptureMediaEvent) {
  if (event.imageSetInvalid) return { imageSetInvalid: true };
  const set = parseLineImageSet(event.imageSet);
  if (set.kind === "none") return {};
  if (set.kind === "invalid") return { ...(set.rawId ? { imageSetId: set.rawId } : {}), imageSetInvalid: true };
  return { imageSetId: set.id, imageSetIndex: set.index, imageSetTotal: set.total };
}

/**
 * Durable intake of signed LINE media webhook events.
 * Handles immediate matching, bounded durable retry for image-before-text,
 * ambiguity warnings, and upstream imageSet/fileType validation.
 */
export async function ingestCaptureMediaEvents(
  ctx: MutationCtx,
  input: { botId: Id<"lineBots">; events: LineCaptureMediaEvent[]; now?: number; schedule?: boolean },
): Promise<Array<Outcome & { mediaId: MediaId; created: boolean }>> {
  const now = input.now ?? Date.now();
  const schedule = input.schedule ?? true;
  if (!input.events.length || !lineCaptureEnabled()) return [];

  const bot = await ctx.db.get(input.botId);
  if (!bot || !captureBot(bot) || !await admittedLineProject(ctx, bot.projectId)) return [];

  const results: Array<Outcome & { mediaId: MediaId; created: boolean }> = [];
  for (const event of input.events) {
    if (event.timestamp < now - LINE_CAPTURE_STAGING_TTL_MS || event.timestamp > now + FUTURE_SKEW_MS) continue;
    const enrollment = await captureEnrollment(ctx, {
      botId: bot._id,
      lineChatId: event.lineChatId,
      timestamp: event.timestamp,
    });
    if (!enrollment || enrollment.chat.kind !== event.kind) continue;
    if (await captureMessageUnsent(ctx, bot._id, event.lineChatId, event.messageId, event.senderDigest)) continue;

    const saved = await savedMedia(ctx, bot._id, event);
    if (saved) {
      results.push({ mediaId: saved._id, state: saved.state, warningCode: saved.warningCode, created: false });
      continue;
    }

    const mediaId = await ctx.db.insert("intakeMedia", {
      projectId: enrollment.project._id,
      botId: bot._id,
      chatId: enrollment.chat._id,
      lineChatId: enrollment.chat.lineChatId,
      joinedAt: enrollment.chat.joinedAt,
      senderDigest: event.senderDigest,
      messageId: event.messageId,
      webhookEventId: event.webhookEventId,
      messageTimestamp: event.timestamp,
      fileType: event.fileType,
      ...(event.contentProvider ? { contentProvider: event.contentProvider } : {}),
      source: bot.lineUserId.startsWith("Ufixture-") ? "fixture" : "line",
      ...imageSetFields(event),
      state: "unmatched",
      discarded: [],
      matchAttempt: 0,
      matchUntil: Math.min(now, event.timestamp) + LINE_CAPTURE_WINDOW_MS + 10_000,
      attempt: 0,
      availableAt: now,
      expiresAt: now + LINE_CAPTURE_STAGING_TTL_MS,
      createdAt: now,
      updatedAt: now,
    });

    const outcome = await settleMatch(ctx, (await ctx.db.get(mediaId))!, now, schedule);
    // Image arrived before text mention: schedule bounded durable retry.
    if (!outcome && schedule) {
      const delay = MATCH_RETRY_DELAYS_MS[0];
      await ctx.db.patch(mediaId, { availableAt: now + delay });
      await ctx.scheduler.runAfter(delay, internal.line_capture_media.retryMatch, { mediaId });
    }
    results.push({ mediaId, state: outcome?.state ?? "unmatched", warningCode: outcome?.warningCode, created: true });
  }

  return results;
}

/**
 * Bounded durable retry for image-before-text events waiting for a mention webhook.
 */
export async function retryMatchCaptureMedia(
  ctx: MutationCtx,
  input: { mediaId: MediaId; now?: number; schedule?: boolean },
): Promise<Outcome & { matched: boolean }> {
  const now = input.now ?? Date.now();
  const schedule = input.schedule ?? true;
  const row = await ctx.db.get(input.mediaId);
  if (!row || row.state !== "unmatched") {
    return { state: row?.state ?? "expired", matched: false, warningCode: row?.warningCode };
  }

  if (await mediaMessageUnsent(ctx, row)) {
    await hideMedia(ctx, row, "withdrawn", now);
    return { state: "withdrawn", matched: false };
  }

  const enrollment = await captureEnrollment(ctx, {
    botId: row.botId,
    lineChatId: row.lineChatId,
    timestamp: row.messageTimestamp,
  });
  if (!enrollment || enrollment.chat._id !== row.chatId || enrollment.chat.joinedAt !== row.joinedAt
    || row.expiresAt <= now) {
    await hideMedia(ctx, row, "expired", now);
    return { state: "expired", matched: false };
  }

  const outcome = await settleMatch(ctx, row, now, schedule);
  if (outcome) return outcome;

  const matchAttempt = (row.matchAttempt ?? 0) + 1;
  const deadline = row.matchUntil ?? row.messageTimestamp + LINE_CAPTURE_WINDOW_MS;
  if (now >= deadline || matchAttempt >= MATCH_RETRY_DELAYS_MS.length) {
    await hideMedia(ctx, row, "expired", now, { matchAttempt });
    return { state: "expired", matched: false };
  }

  const delay = Math.min(MATCH_RETRY_DELAYS_MS[matchAttempt], Math.max(500, deadline - now));
  await ctx.db.patch(row._id, { matchAttempt, availableAt: now + delay, updatedAt: now });
  if (schedule) {
    await ctx.scheduler.runAfter(delay, internal.line_capture_media.retryMatch, { mediaId: row._id });
  }
  return { state: "unmatched", matched: false };
}
