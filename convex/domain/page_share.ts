/**
 * Who may open a template page: staff only, also the Ticket's customer, or anyone
 * with the link. Sharing tells the customer with one message; taking back is silent
 * and works at once for new openings, within a minute for a page that is open.
 * A plan takes its questions along: they go out with the page, in the same message.
 */
import { v } from "convex/values";
import { internal } from "../_generated/api";
import { hasCustomer } from "../authz";
import { requireLegacyAccess } from "../pilot_access";
import { normalizeRequestId } from "../ticket_requests";
import { askToSend, endPageAsk, resumePageAsk, sendForPage } from "./asks";
import { takeBackPage } from "./chat_pictures";
import { messageSentBy, postTeamMessage } from "./conversation";
import { mutationOperation } from "./operation";
import { requireWritableTicket } from "./operations";
import { endSharedViews, makeShareKey, publishedPage } from "./pages";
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
    /** With it: when the take-back withdrew the page's questions, so the same ones open again. */
    withdrawnAt: v.optional(v.number()),
    /** False: the LINE chat gets the title and Open, and no picture of the page. */
    pictures: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    await requireLegacyAccess(ctx);
    const ticket = await requireWritableTicket(ctx, ctx.actor, args.id);
    await requireUsableProject(ctx, ctx.actor, ticket.projectId);
    const page = await ctx.db.get(args.pageId), body = args.message?.trim() ?? "", requestId = normalizeRequestId(args.requestId);
    if (page?.ticketId !== ticket._id || !page.template || page.state !== "published") throw new Error("PAGE_UNAVAILABLE");
    if (body.length > MAX_MESSAGE || body && (args.audience === "staff" || args.silent)) throw new Error("INVALID_INPUT");
    if (args.audience === "customer" && !hasCustomer(ticket)) throw new Error("PAGE_NO_CUSTOMER");

    const ask = args.audience === "staff" || args.silent || !hasCustomer(ticket) ? undefined : await askToSend(ctx, page);
    const sent = await messageSentBy(ctx, ticket._id, requestId);
    if (sent) {
      const asked = sent.askId && await ctx.db.get(sent.askId);
      if (sent.role !== "staff" || sent.staffId !== ctx.actor.staffId || sent.body !== (body || (asked ? asked.title : "")) || sent.link?.kind !== "page" || sent.link.pageId !== page._id) throw new Error("REQUEST_ID_CONFLICT");
      return { page: publishedPage(ticket, page), changed: false, told: false };
    }
    const audience = args.audience === "link" ? undefined : args.audience;
    if (page.audience === audience) return { page: publishedPage(ticket, page), changed: false, told: false };
    // A link that was given out stops here. Sharing by link again makes a new one.
    const change = { audience, shareKey: audience === undefined ? makeShareKey() : undefined, updatedAt: Date.now() };
    // Refused after an answer, before anything changes.
    const withdrawnAt = audience === "staff" ? await endPageAsk(ctx, page, false) : undefined;
    if (page.audience === undefined) await endSharedViews(ctx, page._id);
    await ctx.db.patch(page._id, { ...change, ...(args.pictures === undefined ? {} : { noPictures: args.pictures ? undefined : true as const }) });
    // Taken back, or left out: no copy stays open. Otherwise make what is missing before the message goes.
    if (audience === "staff" || args.pictures === false) await takeBackPage(ctx, page._id);
    else await ctx.scheduler.runAfter(0, internal.chat_picture_actions.copyPage, { pageId: page._id });
    if (args.silent && args.withdrawnAt !== undefined) await resumePageAsk(ctx, ticket, page, args.withdrawnAt);
    // Shared by link while the Ticket had no customer: they hear of it, and are asked, once they can.
    const told = !args.silent && hasCustomer(ticket) && audience !== "staff" && (page.audience === "staff" || ask?.state === "draft");
    if (told && ask) await sendForPage(ctx, ticket, ask, { body: body || ask.title, requestId });
    else if (told) await postTeamMessage(ctx, ticket, { body, link: { kind: "page", pageId: page._id }, requestId });
    return { page: publishedPage(ticket, { ...page, ...change }), changed: true, told, ...(told && ask ? { askId: ask._id } : {}), ...(withdrawnAt === undefined ? {} : { withdrawnAt }) };
  },
});
