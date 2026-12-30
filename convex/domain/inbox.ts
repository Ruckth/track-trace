import { activeDeploymentProject, epochStamp, namedIdentityEpoch } from "../pilot_access";
import { canReadTicket, customerActor, hasCustomer } from "../authz";
import { peopleInProject } from "./businesses";
import { queueLineNews } from "./line_news";
import { readOnce } from "./read_once";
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

/**
 * Who an alert about a Ticket goes to: its own person and everybody of the customer who wrote on it, of those who
 * may read it now. With none of its own to tell, all people of the customer in the Project. Colleagues who are left
 * out find it in the list.
 */
async function alertedPeople(ctx: Reader, ticket: Doc<"tickets">) {
  const { ownerCustomerId, businessId, projectId } = ticket;
  const found = await Promise.all([...new Set([...(ownerCustomerId ? [ownerCustomerId] : []), ...ticket.writers ?? []])].map(async id => {
    const [person, member] = await Promise.all([ctx.db.get(id), inboxMembership(ctx, projectId, id)]);
    return person?.status === "active" && member && canReadTicket(customerActor(person), ticket) ? member : null;
  }));
  const members = found.filter(member => member !== null);
  if (businessId === undefined || members.some(member => member.customerId === ownerCustomerId) || !await activeDeploymentProject(ctx, projectId)) return members;
  const known = new Set(members.map(member => member._id));
  const others = (await peopleInProject(ctx, projectId, businessId)).filter(({ person, member }) => !known.has(member._id) && canReadTicket(customerActor(person), ticket));
  return [...members, ...others.map(({ member }) => member)];
}

export async function recordCustomerUpdate(ctx: MutationCtx, ticket: Doc<"tickets">, eventId: Id<"ticketEvents">,
  status: Doc<"tickets">["status"], visibilityVersion: number, restored: boolean) {
  if (!hasCustomer(ticket)) return;
  const members = (await alertedPeople(ctx, ticket)).filter(member => member.statusInboxEnabled !== false);
  if (!members.length) return;
  const project = await activeDeploymentProject(ctx, ticket.projectId), epoch = epochStamp(await inboxEpoch(ctx));
  for (const member of members) await ctx.db.insert("customerInbox", {
    memberId: member._id, customerId: member.customerId, projectId: member.projectId, ticketId: ticket._id,
    projectVisibilityVersion: project?.inboxVisibilityVersion ?? 0, eventId, status, visibilityVersion, restored,
    preferenceGeneration: member.statusInboxGeneration ?? 0, ...epoch,
  });
}

type CustomerAlert = { kind: "ask" | "reminder"; askId: Id<"customerAsks"> } /** `inChat`: the LINE chat has read these words. */
  | { kind: "reply"; messageId: Id<"ticketMessages">; inChat?: boolean };

/**
 * A new question, staff message or reminder. The status preference does not
 * apply. Unread `reply` items for one Ticket collapse into the newest, which
 * keeps when the first of them was written. The LINE chat the Ticket came from
 * hears of it as well. `only`: of the people it would go to, these.
 */
export async function recordCustomerAlert(ctx: MutationCtx, ticket: Doc<"tickets">, alert: CustomerAlert, only?: Id<"customers">[], /** The LINE chat has had this news. */ { appOnly = false } = {}) {
  if (!hasCustomer(ticket)) return;
  if (alert.kind === "reply") { if (!alert.inChat) await queueLineNews(ctx, ticket, alert); }
  else if (!appOnly) await queueLineNews(ctx, ticket, { kind: alert.kind, ask: (await ctx.db.get(alert.askId))! });
  const members = (await alertedPeople(ctx, ticket)).filter(member => !only || only.includes(member.customerId));
  if (!members.length) return;
  const project = await activeDeploymentProject(ctx, ticket.projectId), epoch = epochStamp(await inboxEpoch(ctx));
  const said = alert.kind === "reply" ? (await ctx.db.get(alert.messageId))!._creationTime : undefined;
  const recent = said === undefined ? [] : await ctx.db.query("customerInbox").withIndex("by_ticket", q => q.eq("ticketId", ticket._id)).order("desc").take(RECENT);
  for (const member of members) {
    let newFrom = said;
    if (newFrom !== undefined) for (const item of recent) {
      if (item.kind !== "reply" || item.memberId !== member._id || item.readAt !== undefined) continue;
      newFrom = Math.min(newFrom, item.newFrom ?? item._creationTime);
      await ctx.db.delete(item._id);
    }
    await ctx.db.insert("customerInbox", {
      memberId: member._id, customerId: member.customerId, projectId: member.projectId, ticketId: ticket._id,
      projectVisibilityVersion: project?.inboxVisibilityVersion ?? 0, visibilityVersion: ticket.inboxVisibilityVersion ?? 0,
      restored: false, kind: alert.kind, ...("askId" in alert ? { askId: alert.askId } : {}), ...(newFrom === undefined ? {} : { newFrom }), ...epoch,
    });
  }
}

/** Items of one Ticket that are looked through, newest first. One piece of news is an item for each person it went to. */
const RECENT = 400;

/** Whether this person has an item about this ask, read or not. */
export async function hasAskAlert(ctx: Reader, ticketId: Id<"tickets">, askId: Id<"customerAsks">, customerId: Id<"customers">) {
  const items = await ctx.db.query("customerInbox").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).order("desc").take(RECENT);
  return items.some(item => item.askId === askId && item.customerId === customerId);
}

/** The unread items about these asks, of everybody who has one. */
export async function unreadAskAlerts(ctx: Reader, ticketId: Id<"tickets">, askIds: Id<"customerAsks">[]) {
  if (!askIds.length) return [];
  const items = await ctx.db.query("customerInbox").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).order("desc").take(RECENT);
  return items.filter(item => item.askId && askIds.includes(item.askId) && item.readAt === undefined);
}

/**
 * A withdrawn question leaves nothing to open, so no dot should ask for it. Returns what somebody could still see,
 * oldest first, and who, so that an Undo gives it back to them and to nobody who had read it.
 */
export async function dropUnreadAskAlerts(ctx: MutationCtx, ticketId: Id<"tickets">, askIds: Id<"customerAsks">[]) {
  const dropped = new Map<Id<"customers">, ("ask" | "reminder")[]>();
  const readerOf = readOnce(async (id: Id<"projectMembers">) => {
    const member = await ctx.db.get(id);
    return member && await customerInboxReader(ctx, member);
  });
  for (const item of (await unreadAskAlerts(ctx, ticketId, askIds)).reverse()) {
    if (await (await readerOf(item.memberId))?.(item)) dropped.set(item.customerId, [...dropped.get(item.customerId) ?? [], item.kind === "reminder" ? "reminder" : "ask"]);
    await ctx.db.delete(item._id);
  }
  // One question can have a reminder that somebody who has read it got anew: whoever missed most says what comes back.
  const alerts = [...dropped.values()].reduce((most, mine) => mine.length > most.length ? mine : most, []);
  return { alerts, people: [...dropped.keys()] };
}

/** A status change that was taken back is no longer news. */
export async function dropUnreadUpdate(ctx: MutationCtx, ticketId: Id<"tickets">, eventId: Id<"ticketEvents">) {
  const items = await ctx.db.query("customerInbox").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).order("desc").take(RECENT);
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
  const [project, epoch, person] = await Promise.all([activeDeploymentProject(ctx, member.projectId), inboxEpoch(ctx), ctx.db.get(member.customerId)]);
  return async (item: Doc<"customerInbox">) => {
    if (!project || item.memberId !== member._id || item.customerId !== member.customerId || item.projectId !== member.projectId
      || item.pilotEpoch !== epoch || item._creationTime < Date.now() - inboxRetentionMs
      || ((item.kind ?? "status") === "status"
        && (member.statusInboxEnabled === false || (item.preferenceGeneration ?? 0) !== (member.statusInboxGeneration ?? 0)))
      || (project.inboxVisibilityVersion ?? 0) !== item.projectVisibilityVersion) return null;
    const ticket = await ctx.db.get(item.ticketId);
    if (!ticket || ticket.lifecycle !== "active" || !person || !canReadTicket(customerActor(person), ticket) ||
      ticket.projectId !== member.projectId || (ticket.inboxVisibilityVersion ?? 0) !== item.visibilityVersion) return null;
    return ticket;
  };
}

export async function visibleInboxTicket(ctx: Reader, item: Doc<"customerInbox">, member: Doc<"projectMembers">) {
  return (await customerInboxReader(ctx, member))(item);
}
