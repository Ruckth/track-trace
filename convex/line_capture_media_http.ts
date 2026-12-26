/**
 * Whether one staff member may see one LINE screenshot now. Only the app Worker asks,
 * for every look, with its own signature and the reader's sign-in. Convex rechecks
 * admitted staff, live intake enrollment, the unsend fence, expiry and the source
 * revision, and answers with the name of the file. The Worker shows it and keeps nothing.
 */
import { internal } from "./_generated/api";
import type { ActionCtx } from "./_generated/server";
import { errorCode } from "../shared/errors";
import type { LineView } from "../shared/media-pass";
import { checkRequest } from "../shared/signing";
import { mediaFilesHost } from "./domain/media_files";
import { lineCaptureMediaRoute } from "./functions";
import type { ResolvedStaffMedia } from "./domain/line_media_staff";

const answer = (status: number, body: LineView | { ok: false; code: string }) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
});
const refuse = (status: number, code: string) => answer(status, { ok: false, code });

/** `GET /v1/line-capture/media/{mediaId}?revision={intakeRevision}` */
export async function answerLineView(ctx: ActionCtx, request: Request): Promise<Response> {
  const host = mediaFilesHost();
  if (!host || !await checkRequest(host.secret, request)) return refuse(403, "MEDIA_WORKER_ONLY");

  const url = new URL(request.url), mediaId = url.pathname.slice(lineCaptureMediaRoute.pathPrefix.length), revision = url.searchParams.get("revision");
  if (!/^[A-Za-z0-9;_]{1,128}$/.test(mediaId) || revision !== null && !/^[1-9]\d{0,9}$/.test(revision)) return refuse(400, "INVALID_MEDIA_REQUEST");

  if (!/^Bearer\s+\S+$/i.test(request.headers.get("authorization") ?? "")) return refuse(401, "AUTH_REQUIRED");
  let identity: unknown;
  try { identity = await ctx.auth.getUserIdentity(); } catch { identity = null; }
  if (!identity) return refuse(401, "SESSION_EXPIRED");

  let resolved: ResolvedStaffMedia;
  try {
    resolved = await ctx.runQuery(internal.line_capture_media.resolveForStaff, { mediaId, ...(revision === null ? {} : { expectedRevision: Number(revision) }) });
  } catch (error) {
    const code = errorCode(error);
    if (code === "SESSION_EXPIRED" || code === "AUTH_REQUIRED") return refuse(401, code);
    if (code === "STAFF_ONLY" || code === "LEGACY_ACCESS_DISABLED") return refuse(403, code);
    return refuse(404, "MEDIA_UNAVAILABLE");
  }
  return resolved.ok ? answer(200, { key: resolved.key }) : refuse(resolved.status, resolved.code);
}
