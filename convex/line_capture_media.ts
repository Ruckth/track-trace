import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import type { ActionCtx } from "./_generated/server";
import {
  internalJobAction,
  internalJobMutation,
  internalJobQuery,
  internalStaffQuery,
  staffQuery,
} from "./functions";
import { openLineSecret } from "./line_crypto";
import { retryMatchCaptureMedia } from "./domain/line_media_match";
import * as retire from "./domain/line_media_retire";
import * as staffMedia from "./domain/line_media_staff";
import * as staging from "./domain/line_media_staging";
import * as writes from "./domain/line_media_writes";
import { fetchCapturedLineContent, validateCapturedImage } from "./line_capture_media_fetch";
import {
  intakeMediaContentType,
  intakeMediaWarningCode,
} from "./line_capture_media_schema";

const mediaIdArg = { mediaId: v.id("intakeMedia") };

/** Staff UI query for staged private screenshots & warnings on one intake (including linked). */
export const list = staffQuery({
  name: "line_capture_media:list",
  args: { intakeId: v.id("lineCaptureIntakes") },
  handler: (ctx, { intakeId }) => staffMedia.listIntakeMediaForStaff(ctx, { intakeId }),
});

export const retryMatch = internalJobMutation({
  name: "line_capture_media:retryMatch",
  args: mediaIdArg,
  handler: (ctx, { mediaId }) => retryMatchCaptureMedia(ctx, { mediaId }),
});

export const claimForStaging = internalJobMutation({
  name: "line_capture_media:claimForStaging",
  args: mediaIdArg,
  handler: (ctx, { mediaId }) => staging.claimMediaForStaging(ctx, { mediaId }),
});

export const authorizeFetch = internalJobQuery({
  name: "line_capture_media:authorizeFetch",
  args: { ...mediaIdArg, leaseId: v.string(), tokenCipher: v.string() },
  handler: (ctx, args) => staging.authorizeMediaFetch(ctx, args),
});

export const reserveWrite = internalJobMutation({
  name: "line_capture_media:reserveWrite",
  args: {
    ...mediaIdArg,
    leaseId: v.string(),
    sha256: v.string(),
    size: v.number(),
    contentType: intakeMediaContentType,
  },
  handler: (ctx, args) => writes.reserveMediaWrite(ctx, args),
});

export const recordStaged = internalJobMutation({
  name: "line_capture_media:recordStaged",
  args: {
    ...mediaIdArg,
    leaseId: v.string(),
    marker: v.string(),
    sha256: v.string(),
    size: v.number(),
    contentType: intakeMediaContentType,
    width: v.number(),
    height: v.number(),
    storageId: v.id("_storage"),
  },
  handler: (ctx, args) => writes.recordStagedMedia(ctx, args),
});

export const recordWarning = internalJobMutation({
  name: "line_capture_media:recordWarning",
  args: {
    ...mediaIdArg,
    leaseId: v.string(),
    warningCode: intakeMediaWarningCode,
    blockIntakeSet: v.optional(v.boolean()),
  },
  handler: (ctx, args) => staging.recordMediaWarning(ctx, args),
});

export const failAttempt = internalJobMutation({
  name: "line_capture_media:failAttempt",
  args: { ...mediaIdArg, leaseId: v.string() },
  handler: (ctx, args) => staging.failMediaAttempt(ctx, args),
});

/** Runs the bounded download, validation, reservation and private storage write for one item. */
export async function stageCapturedMedia(
  ctx: ActionCtx,
  mediaId: Id<"intakeMedia">,
  transport?: typeof fetch,
): Promise<void> {
  const claim = await ctx.runMutation(internal.line_capture_media.claimForStaging, { mediaId });
  if (!claim) return;
  const { leaseId, messageId, tokenCipher } = claim;

  const allowed = await ctx.runQuery(internal.line_capture_media.authorizeFetch, { mediaId, leaseId, tokenCipher });
  if (!allowed) return;

  let fetched: { bytes: Uint8Array<ArrayBuffer>; mimeType?: string };
  try {
    const token = await openLineSecret(tokenCipher);
    fetched = await fetchCapturedLineContent({ messageId, token, transport });
  } catch (error) {
    const code = error instanceof Error ? error.message : "MEDIA_DOWNLOAD_UNAVAILABLE";
    if (code === "MEDIA_UPSTREAM_EXPIRED") {
      await ctx.runMutation(internal.line_capture_media.recordWarning, {
        mediaId,
        leaseId,
        warningCode: "MEDIA_UPSTREAM_EXPIRED",
      });
      return;
    }
    if (code === "MEDIA_SIZE_LIMIT_EXCEEDED") {
      await ctx.runMutation(internal.line_capture_media.recordWarning, {
        mediaId,
        leaseId,
        warningCode: "MEDIA_SIZE_LIMIT_EXCEEDED",
        blockIntakeSet: true,
      });
      return;
    }
    await ctx.runMutation(internal.line_capture_media.failAttempt, { mediaId, leaseId });
    return;
  }

  const validated = await validateCapturedImage(fetched.bytes, fetched.mimeType);
  if (!validated.ok) {
    await ctx.runMutation(internal.line_capture_media.recordWarning, {
      mediaId,
      leaseId,
      warningCode: validated.warningCode,
      ...(validated.warningCode === "MEDIA_SIZE_LIMIT_EXCEEDED" ? { blockIntakeSet: true } : {}),
    });
    return;
  }

  // Reserve a durable write marker BEFORE storing bytes so interrupted writes stay reconcilable.
  const reservation = await ctx.runMutation(internal.line_capture_media.reserveWrite, {
    mediaId,
    leaseId,
    sha256: validated.sha256,
    size: validated.size,
    contentType: validated.contentType,
  });
  if (!reservation.ok) return;

  const storageId = await ctx.storage.store(new Blob([fetched.bytes], { type: reservation.writeContentType }));
  await ctx.runMutation(internal.line_capture_media.recordStaged, {
    mediaId,
    leaseId,
    marker: reservation.marker,
    sha256: validated.sha256,
    size: validated.size,
    contentType: validated.contentType,
    width: validated.width,
    height: validated.height,
    storageId,
  });
}

export const stage = internalJobAction({
  name: "line_capture_media:stage",
  args: mediaIdArg,
  handler: (ctx, { mediaId }) => stageCapturedMedia(ctx, mediaId),
});

export const withdrawByMessage = internalJobMutation({
  name: "line_capture_media:withdrawByMessage",
  args: { botId: v.id("lineBots"), messageId: v.string() },
  handler: (ctx, args) => retire.withdrawMediaByMessage(ctx, args),
});

export const withdrawForIntake = internalJobMutation({
  name: "line_capture_media:withdrawForIntake",
  args: { intakeId: v.id("lineCaptureIntakes") },
  handler: (ctx, args) => retire.withdrawMediaForIntake(ctx, args),
});

export const reconcileWrites = internalJobMutation({
  name: "line_capture_media:reconcileWrites",
  args: {},
  handler: ctx => writes.reconcileDueMediaWrites(ctx),
});

export const expireMedia = internalJobMutation({
  name: "line_capture_media:expireMedia",
  args: { limit: v.optional(v.number()) },
  handler: (ctx, { limit }) => retire.expireStagedMedia(ctx, { limit }),
});

export const recoverStaging = internalJobMutation({
  name: "line_capture_media:recoverStaging",
  args: { limit: v.optional(v.number()) },
  handler: (ctx, { limit }) => staging.recoverStagedMedia(ctx, { limit }),
});

export const reclaimFixture = internalJobMutation({
  name: "line_capture_media:reclaimFixture",
  args: { limit: v.optional(v.number()) },
  handler: (ctx, { limit }) => retire.reclaimFixtureMediaStorage(ctx, { limit }),
});

/** Called by the private authenticated HTTP bytes route with forwarded Convex Auth JWT. */
export const resolveForStaff = internalStaffQuery({
  name: "line_capture_media:resolveForStaff",
  args: { mediaId: v.string(), expectedRevision: v.optional(v.number()) },
  handler: (ctx, args) => staffMedia.resolveCapturedMediaForStaff(ctx, args),
});
