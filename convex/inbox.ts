import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { assertCustomerActor, canReadTicket } from "./authz";
import { customerQuery, customerMutation } from "./functions";
import { customerInboxReader, inboxMembership, setStatusInboxPreference } from "./domain/inbox";

const projectArgs = { projectId: v.id("projects") };

export const page = customerQuery({
  name: "inbox:page", args: { ...projectArgs, paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const member = await inboxMembership(ctx, args.projectId, assertCustomerActor(ctx.actor));
    if (!member) return { page: [], isDone: true, continueCursor: "" };
    const { numItems } = args.paginationOpts;
    if (!Number.isInteger(numItems) || numItems < 1 || numItems > 50) throw new Error("INVALID_INPUT");
    const visible = await customerInboxReader(ctx, member);
    const rows = await ctx.db.query("customerInbox").withIndex("by_member", q =>
      q.eq("memberId", member._id)).order("desc").paginate({ ...args.paginationOpts, maximumRowsRead: 50 });
    const items = await Promise.all(rows.page.map(async item => {
      const ticket = await visible(item);
      return ticket && { id: item._id, ticketId: ticket._id, number: ticket.ticketNumber, title: ticket.title,
        kind: item.kind ?? "status" as const, ...(item.status ? { status: item.status } : {}),
        restored: item.restored, read: item.readAt !== undefined, date: item._creationTime };
    }));
    return { ...rows, page: items.filter(item => item !== null) };
  },
});

/** The newest unread item of each Ticket, for row dots, and since when its messages are unread. Bounded to the latest 100 unread items. */
export const unread = customerQuery({
  name: "inbox:unread", args: projectArgs,
  handler: async (ctx, args) => {
    const member = await inboxMembership(ctx, args.projectId, assertCustomerActor(ctx.actor));
    if (!member) return [];
    const rows = await ctx.db.query("customerInbox").withIndex("by_member_read", q =>
      q.eq("memberId", member._id).eq("readAt", undefined)).order("desc").take(100);
    const visible = await customerInboxReader(ctx, member);
    const newest = new Map<Id<"tickets">, { ticketId: Id<"tickets">; kind: NonNullable<Doc<"customerInbox">["kind"]>;
      status?: Doc<"customerInbox">["status"]; date: number; newFrom?: number }>();
    for (const item of rows) {
      const known = newest.get(item.ticketId);
      if (known && (item.newFrom === undefined || (known.newFrom ?? Infinity) <= item.newFrom) || !await visible(item)) continue;
      if (known) known.newFrom = item.newFrom;
      else newest.set(item.ticketId, { ticketId: item.ticketId, kind: item.kind ?? "status",
        ...(item.status ? { status: item.status } : {}), date: item._creationTime, ...(item.newFrom === undefined ? {} : { newFrom: item.newFrom }) });
    }
    return Array.from(newest.values());
  },
});

export const markTicketRead = customerMutation({
  name: "inbox:markTicketRead", args: { ticketId: v.id("tickets"),
    /** The date of the newest item the customer has seen. Later ones stay unread. */
    upTo: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const customerId = assertCustomerActor(ctx.actor);
    const ticket = await ctx.db.get(args.ticketId);
    if (!ticket || !canReadTicket(ctx.actor, ticket)) return false;
    const member = await inboxMembership(ctx, ticket.projectId, customerId);
    if (!member) return false;
    // Of this person only: a Ticket has an item for each colleague who was told.
    const rows = await ctx.db.query("customerInbox").withIndex("by_member_read", q => q.eq("memberId", member._id).eq("readAt", undefined)).order("desc")
      .filter(q => q.eq(q.field("ticketId"), ticket._id)).take(200);
    let changed = false;
    for (const item of rows) {
      if (args.upTo !== undefined && item._creationTime > args.upTo) continue;
      await ctx.db.patch(item._id, { readAt: Date.now() });
      changed = true;
    }
    return changed;
  },
});

export const preference = customerQuery({
  name: "inbox:preference", args: projectArgs,
  handler: async (ctx, args) => {
    const member = await inboxMembership(ctx, args.projectId, assertCustomerActor(ctx.actor));
    return member ? member.statusInboxEnabled !== false : null;
  },
});

export const setPreference = customerMutation({
  name: "inbox:setPreference", args: { ...projectArgs, enabled: v.boolean() },
  handler: async (ctx, args) => {
    const member = await inboxMembership(ctx, args.projectId, assertCustomerActor(ctx.actor));
    if (!member) throw new Error("PROJECT_NOT_FOUND");
    await setStatusInboxPreference(ctx, member, args.enabled);
  },
});

export const markRead = customerMutation({
  name: "inbox:markRead", args: { id: v.id("customerInbox") },
  handler: async (ctx, args) => {
    const item = await ctx.db.get(args.id);
    if (!item) return false;
    const member = await inboxMembership(ctx, item.projectId, assertCustomerActor(ctx.actor));
    if (!member || !await (await customerInboxReader(ctx, member))(item)) return false;
    if (item.readAt === undefined) await ctx.db.patch(item._id, { readAt: Date.now() });
    return true;
  },
});
