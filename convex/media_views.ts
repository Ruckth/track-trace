import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { ActionCtx } from "./_generated/server";
import { internalJobQuery } from "./functions";
import { hasLegacyAccess } from "./pilot_access";
import { actorOfAdmission } from "./session_auth";
import { mediaFilesHost } from "./domain/media_files";
import { readableTicket } from "./domain/operations";
import { ticketKeyReader } from "./domain/t3_keys";
import { checkRequest } from "../shared/signing";

/** Whether the person who was given an address may read that Ticket now. The app Worker remembers a yes for a minute. */
export const mayRead = internalJobQuery({
  name: "media_views:mayRead", args: { session: v.string(), ticket: v.string() },
  handler: async (ctx, args) => {
    const sessionId = ctx.db.normalizeId("sessionAdmissions", args.session), ticketId = ctx.db.normalizeId("tickets", args.ticket);
    const session = sessionId && await ctx.db.get(sessionId);
    if (!session || !ticketId || !await hasLegacyAccess(ctx)) return false;
    if (session.method === "key") {
      const reader = await ticketKeyReader(ctx, session);
      return !!reader && (await readableTicket(ctx, reader.actor, ticketId))?.projectId === reader.onlyProjectId;
    }
    // Signed out, removed, or waiting for a new sign-in: every reason is a no.
    try { return await readableTicket(ctx, await actorOfAdmission(ctx, session), ticketId) !== null; } catch { return false; }
  },
});

/** `GET /v1/media-views/{session}/{ticket}`. See docs/media-files.md. */
export async function answerMediaView(ctx: ActionCtx, request: Request) {
  const answer = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });
  const host = mediaFilesHost();
  if (!host || !await checkRequest(host.secret, request)) return answer(403);
  const [, , , session = "", ticket = "", ...rest] = new URL(request.url).pathname.split("/");
  return answer(!rest.length && await ctx.runQuery(internal.media_views.mayRead, { session, ticket }) ? 200 : 404);
}
