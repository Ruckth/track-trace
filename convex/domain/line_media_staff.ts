/** What admitted staff may see of a message's files: a summary, and one file's bytes. */
import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type {
  IntakeMediaContentType,
  IntakeMediaWarningCode,
  StaffIntakeMediaItem,
  StaffIntakeMediaSummary,
} from "../line_capture_media_schema";
import { admittedLineProject, lineProject } from "./line";
import { currentCaptureIntake, lineCaptureEnabled } from "./line_capture";
import {
  belongsToIntake,
  listIntakeMediaRows,
  matchIntakeWindow,
  mediaMessageUnsent,
  type DbCtx,
  type MediaDoc,
} from "./line_media";

function previewUrl(mediaId: string, intakeRevision: number, baseUrl?: string): string {
  const raw = (baseUrl ?? process.env.CONVEX_SITE_URL ?? "").replace(/\/+$/, "");
  const path = `/v1/line-capture/media/${encodeURIComponent(mediaId)}?revision=${intakeRevision}`;
  return raw ? `${raw}${path}` : path;
}

function isActiveMediaState(state: MediaDoc["state"]): boolean {
  return state === "pending" || state === "staging" || state === "ready";
}

/** A later webhook may introduce a second matching mention after staging. */
async function stillMatches(ctx: DbCtx, row: MediaDoc, now: number) {
  const match = await matchIntakeWindow(ctx, row, now);
  return match.kind === "matched" && match.intake._id === row.intakeId;
}

export type ResolvedStaffMedia =
  | {
    ok: true;
    storageId: Id<"_storage">;
    contentType: IntakeMediaContentType;
    sha256: string;
    size: number;
    expiresAt: number;
    intakeRevision: number;
  }
  | {
    ok: false;
    status: 400 | 403 | 404 | 409 | 410;
    code: string;
  };

const UNAVAILABLE: ResolvedStaffMedia = { ok: false, status: 404, code: "MEDIA_UNAVAILABLE" };

/**
 * Authorizes a private staff bytes fetch: rechecks active project, capture enabled,
 * live intake enrollment, unsend fence, 24h media expiry, and exact source revision.
 */
export async function resolveCapturedMediaForStaff(
  ctx: QueryCtx,
  input: { mediaId: string; expectedRevision?: number; now?: number },
): Promise<ResolvedStaffMedia> {
  const now = input.now ?? Date.now();
  if (!lineCaptureEnabled()) return UNAVAILABLE;

  const normalizedId = ctx.db.normalizeId("intakeMedia", input.mediaId);
  if (!normalizedId) return UNAVAILABLE;
  const row = await ctx.db.get(normalizedId);
  if (!row || !row.intakeId) return UNAVAILABLE;

  const project = await admittedLineProject(ctx, row.projectId);
  if (!project) return UNAVAILABLE;

  const intake = await ctx.db.get(row.intakeId);
  if (!intake || !belongsToIntake(row, intake)) return UNAVAILABLE;

  // Unsend or withdrawal immediately hides bytes even before cleanup runs.
  if (row.state === "withdrawn" || row.withdrawnAt !== undefined
    || intake.state === "withdrawn" || intake.state === "dismissed"
    || intake.unsentAt !== undefined || intake.redactedAt !== undefined
    || await mediaMessageUnsent(ctx, row)) {
    return { ok: false, status: 410, code: "MEDIA_WITHDRAWN" };
  }

  // Linked and unlinked screenshots share the 24-hour staging expiry in rehearsal.
  if (row.state === "expired" || row.expiresAt <= now) {
    return { ok: false, status: 410, code: "MEDIA_EXPIRED" };
  }

  const liveIntake = await currentCaptureIntake(ctx, row.intakeId, now);
  if (!liveIntake || !await stillMatches(ctx, row, now)) return UNAVAILABLE;

  if (input.expectedRevision !== undefined && input.expectedRevision !== liveIntake.revision) {
    return { ok: false, status: 409, code: "MEDIA_REVISION_MISMATCH" };
  }

  if (row.state !== "ready" || !row.storageId || !row.contentType || !row.sha256 || !row.size) {
    return UNAVAILABLE;
  }

  return {
    ok: true,
    storageId: row.storageId,
    contentType: row.contentType,
    sha256: row.sha256,
    size: row.size,
    expiresAt: row.expiresAt,
    intakeRevision: liveIntake.revision,
  };
}

/**
 * Staff UI summary for one intake (including linked intakes within the 24h staging expiry).
 * Never exposes Convex public storage URLs; returns authenticated preview route URLs only.
 */
export async function listIntakeMediaForStaff(
  ctx: QueryCtx,
  input: { intakeId: Id<"lineCaptureIntakes">; now?: number; siteUrl?: string },
): Promise<StaffIntakeMediaSummary | null> {
  const now = input.now ?? Date.now();
  const intake = await ctx.db.get(input.intakeId);
  if (!intake) return null;
  await lineProject(ctx, intake.projectId);
  if (!lineCaptureEnabled()) return null;

  const live = await currentCaptureIntake(ctx, input.intakeId, now);
  if (!live) return null;

  const rows = await listIntakeMediaRows(ctx, input.intakeId);
  const warnings = new Set<IntakeMediaWarningCode>();
  let expiredCount = 0;

  const visible: MediaDoc[] = [];
  for (const row of rows) {
    if (row.state === "withdrawn" || row.withdrawnAt !== undefined) continue;
    if (await mediaMessageUnsent(ctx, row)) continue;
    if (row.state === "expired" || row.expiresAt <= now) {
      expiredCount++;
      continue;
    }
    if (isActiveMediaState(row.state) && !await stillMatches(ctx, row, now)) {
      warnings.add("MEDIA_MATCH_AMBIGUOUS");
      continue;
    }
    if (row.warningCode) warnings.add(row.warningCode);
    if (isActiveMediaState(row.state) || row.state === "warning") {
      visible.push(row);
    }
  }

  visible.sort((a, b) => {
    if (a.imageSetId && b.imageSetId && a.imageSetId === b.imageSetId) {
      const idxDiff = (a.imageSetIndex ?? 0) - (b.imageSetIndex ?? 0);
      if (idxDiff !== 0) return idxDiff;
    }
    if (a.messageTimestamp !== b.messageTimestamp) return a.messageTimestamp - b.messageTimestamp;
    if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
    return a.messageId.localeCompare(b.messageId);
  });

  const items: StaffIntakeMediaItem[] = visible.map((row, idx) => ({
    mediaId: row._id,
    messageId: row.messageId,
    state: row.state as StaffIntakeMediaItem["state"],
    index: row.imageSetIndex ?? idx + 1,
    ...(row.state === "ready" && row.storageId ? {
      url: previewUrl(row._id, live.revision, input.siteUrl),
      contentType: row.contentType,
      size: row.size,
      width: row.width,
      height: row.height,
      sha256: row.sha256,
    } : {}),
    expiresAt: row.expiresAt,
    ...(row.warningCode ? { warningCode: row.warningCode } : {}),
    ...(row.imageSetId ? { imageSetId: row.imageSetId } : {}),
    ...(row.imageSetIndex !== undefined ? { imageSetIndex: row.imageSetIndex } : {}),
    ...(row.imageSetTotal !== undefined ? { imageSetTotal: row.imageSetTotal } : {}),
  }));

  const warningList = Array.from(warnings);
  return {
    items,
    warnings: warningList,
    hasWarning: warningList.length > 0,
    expiredCount,
  };
}
