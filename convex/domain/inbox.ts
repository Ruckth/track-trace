import { activeDeploymentProject, epochStamp, namedIdentityEpoch } from "../pilot_access";
import { queueLineNews } from "./line_news";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";

type Reader = Pick<QueryCtx, "db">;

export async function inboxMembership(ctx: Reader, projectId: Id<"projects">, customerId: Id<"customers">) {
  const project = await activeDeploymentProject(ctx, projectId);
  if (!project) return null;
  return ctx.db.query("projectMembers")
    .withIndex("by_project", q => q.eq("projectId", projectId).eq("customerId", customerId)).unique();
}

/**
 * Every inbox row carries the pilot epoch it was committed under (none outside a
 * pilot). A restored snapshot's rows keep their older epoch, so a fresh epoch
 * hides them permanently even when restored visibility counters line up again.
 */
export const inboxEpoch = (ctx: Reader) => namedIdentityEpoch(ctx);

export async function recordCustomerUpdate(ctx: MutationCtx, ticket: Doc<"tickets">, eventId: Id<"ticketEvents">,
  status: Doc<"tickets">["status"], visibilityVersion: number, restored: boolean) {
  if (!ticket.ownerCustomerId) return;
  const [owner, member] = await Promise.all([
    ctx.db.get(ticket.ownerCustomerId), inboxMembership(ctx, ticket.projectId, ticket.ownerCustomerId),
  ]);
  if (owner?.status !== "active" || !member || member.statusInboxEnabled === false) return;
  const project = await activeDeploymentProject(ctx, member.projectId);
  await ctx.db.insert("customerInbox", {
    memberId: member._id, customerId: member.customerId, projectId: member.projectId, ticketId: ticket._id,
    projectVisibilityVersion: project?.inboxVisibilityVersion ?? 0, eventId, status, visibilityVersion, restored,
    preferenceGeneration: member.statusInboxGeneration ?? 0, ...epochStamp(await inboxEpoch(ctx)),
  });
}

type CustomerAlert = { kind: "ask" | "reminder"; askId: Id<"customerAsks"> } /** `inChat`: the LINE chat has read these words. */
  | { kind: "reply"; messageId: Id<"ticketMessages">; inChat?: boolean };

/**
 * A new question, staff message or reminder. The status preference does not
 * apply. Unread `reply` items for one Ticket collapse into the newest, which
 * keeps when the first of them was written. The LINE chat the Ticket came from
 * hears of it as well.
 */
export async function recordCustomerAlert(ctx: MutationCtx, ticket: Doc<"tickets">, alert: CustomerAlert) {
  if (!ticket.ownerCustomerId) return;
  if (alert.kind === "reply") { if (!alert.inChat) await queueLineNews(ctx, ticket, alert); }
  else await queueLineNews(ctx, ticket, { kind: alert.kind, ask: (await ctx.db.get(alert.askId))! });
  const [owner, member] = await Promise.all([
    ctx.db.get(ticket.ownerCustomerId), inboxMembership(ctx, ticket.projectId, ticket.ownerCustomerId),
  ]);
  if (owner?.status !== "active" || !member) return;
  const project = await activeDeploymentProject(ctx, member.projectId);
  let newFrom: number | undefined;
  if (alert.kind === "reply") {
    newFrom = (await ctx.db.get(alert.messageId))!._creationTime;
    const recent = await ctx.db.query("customerInbox").withIndex("by_ticket", q => q.eq("ticketId", ticket._id)).order("desc").take(100);
    for (const item of recent) {
      if (item.kind !== "reply" || item.memberId !== member._id || item.readAt !== undefined) continue;
      newFrom = Math.min(newFrom, item.newFrom ?? item._creationTime);
      await ctx.db.delete(item._id);
    }
  }
  await ctx.db.insert("customerInbox", {
    memberId: member._id, customerId: member.customerId, projectId: member.projectId, ticketId: ticket._id,
    projectVisibilityVersion: project?.inboxVisibilityVersion ?? 0, visibilityVersion: ticket.inboxVisibilityVersion ?? 0,
    restored: false, kind: alert.kind, ...("askId" in alert ? { askId: alert.askId } : {}), ...(newFrom === undefined ? {} : { newFrom }), ...epochStamp(await inboxEpoch(ctx)),
  });
}

/** The customer's unread items about these asks. */
export async function unreadAskAlerts(ctx: Reader, ticketId: Id<"tickets">, askIds: Id<"customerAsks">[]) {
  if (!askIds.length) return [];
  const items = await ctx.db.query("customerInbox").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).order("desc").take(200);
  return items.filter(item => item.askId && askIds.includes(item.askId) && item.readAt === undefined);
}

/** A withdrawn question leaves nothing to open, so no dot should ask for it. Returns the ones the customer could see, oldest first. */
export async function dropUnreadAskAlerts(ctx: MutationCtx, ticketId: Id<"tickets">, askIds: Id<"customerAsks">[]) {
  const items = await unreadAskAlerts(ctx, ticketId, askIds);
  const ticket = items.length ? await ctx.db.get(ticketId) : null;
  const member = ticket?.ownerCustomerId ? await inboxMembership(ctx, ticket.projectId, ticket.ownerCustomerId) : null;
  const visible = member && await customerInboxReader(ctx, member);
  const dropped: ("ask" | "reminder")[] = [];
  for (const item of items.reverse()) {
    if (await visible?.(item)) dropped.push(item.kind === "reminder" ? "reminder" : "ask");
    await ctx.db.delete(item._id);
  }
  return dropped;
}

/** A status change that was taken back is no longer news. */
export async function dropUnreadUpdate(ctx: MutationCtx, ticketId: Id<"tickets">, eventId: Id<"ticketEvents">) {
  const items = await ctx.db.query("customerInbox").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).order("desc").take(200);
  for (const item of items) if (item.eventId === eventId && item.readAt === undefined) await ctx.db.delete(item._id);
}

/** Each change advances the generation, so re-enabling never revives items from before a withdrawal. */
export async function setStatusInboxPreference(ctx: MutationCtx, member: Doc<"projectMembers">, enabled: boolean) {
  if ((member.statusInboxEnabled !== false) === enabled) return;
  await ctx.db.patch(member._id, { statusInboxEnabled: enabled, statusInboxGeneration: (member.statusInboxGeneration ?? 0) + 1 });
}

export const inboxRetentionMs = 30 * 24 * 60 * 60 * 1000;

/** Loads the member's current interval once; list and mark-read both apply the returned check. */
export async function customerInboxReader(ctx: Reader, member: Doc<"projectMembers">) {
  const [project, epoch] = await Promise.all([activeDeploymentProject(ctx, member.projectId), inboxEpoch(ctx)]);
  return async (item: Doc<"customerInbox">) => {
    if (!project || item.memberId !== member._id || item.customerId !== member.customerId || item.projectId !== member.projectId
      || item.pilotEpoch !== epoch || item._creationTime < Date.now() - inboxRetentionMs
      || ((item.kind ?? "status") === "status"
        && (member.statusInboxEnabled === false || (item.preferenceGeneration ?? 0) !== (member.statusInboxGeneration ?? 0)))
      || (project.inboxVisibilityVersion ?? 0) !== item.projectVisibilityVersion) return null;
    const ticket = await ctx.db.get(item.ticketId);
    if (!ticket || ticket.lifecycle !== "active" || ticket.ownerCustomerId !== member.customerId ||
      ticket.projectId !== member.projectId || (ticket.inboxVisibilityVersion ?? 0) !== item.visibilityVersion) return null;
    return ticket;
  };
}

export async function visibleInboxTicket(ctx: Reader, item: Doc<"customerInbox">, member: Doc<"projectMembers">) {
  return (await customerInboxReader(ctx, member))(item);
}
