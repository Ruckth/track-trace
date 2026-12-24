/**
 * Who may open a template page: staff only, also the Ticket's customer, or anyone
 * with the link. Sharing tells the customer with one message; taking back is silent
 * and works at once for new openings, within a minute for a page that is open.
 */
import { v } from "convex/values";
import { requireLegacyAccess } from "../pilot_access";
import { normalizeRequestId } from "../ticket_requests";
import { messageSentBy, postTeamMessage } from "./conversation";
import { mutationOperation } from "./operation";
import { requireWritableTicket } from "./operations";
import { makeShareKey, publishedPage } from "./pages";
import { requireUsableProject } from "./projects";

const MAX_MESSAGE = 2000;

export const sharePage = mutationOperation({
  args: {
    id: v.id("tickets"), pageId: v.id("ticketPages"), audience: v.union(v.literal("staff"), v.literal("customer"), v.literal("link")),
    /** Repeating it changes and sends nothing a second time. */
    requestId: v.string(),
    message: v.optional(v.string()),
    /** Undo of a take-back: the customer already has the message. */
    silent: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    await requireLegacyAccess(ctx);
    const ticket = await requireWritableTicket(ctx, ctx.actor, args.id);
    await requireUsableProject(ctx, ctx.actor, ticket.projectId);
    const page = await ctx.db.get(args.pageId), body = args.message?.trim() ?? "", requestId = normalizeRequestId(args.requestId);
    if (page?.ticketId !== ticket._id || !page.template || page.state !== "published") throw new Error("PAGE_UNAVAILABLE");
    if (body.length > MAX_MESSAGE || body && (args.audience === "staff" || args.silent)) throw new Error("INVALID_INPUT");
    if (args.audience === "customer" && !ticket.ownerCustomerId) throw new Error("PAGE_NO_CUSTOMER");

    const sent = await messageSentBy(ctx, ticket._id, requestId);
    if (sent) {
      if (sent.role !== "staff" || sent.staffId !== ctx.actor.staffId || sent.body !== body || sent.link?.kind !== "page" || sent.link.pageId !== page._id) throw new Error("REQUEST_ID_CONFLICT");
      return { page: publishedPage(ticket, page), changed: false, told: false };
    }
    const audience = args.audience === "link" ? undefined : args.audience;
    if (page.audience === audience) return { page: publishedPage(ticket, page), changed: false, told: false };
    // A link that was given out stops here. Sharing by link again makes a new one.
    const change = { audience, shareKey: audience === undefined ? makeShareKey() : undefined, updatedAt: Date.now() };
    await ctx.db.patch(page._id, change);
    const told = page.audience === "staff" && !args.silent && ticket.ownerCustomerId !== undefined;
    if (told) await postTeamMessage(ctx, ticket, { body, link: { kind: "page", pageId: page._id }, requestId });
    return { page: publishedPage(ticket, { ...page, ...change }), changed: true, told };
  },
});
