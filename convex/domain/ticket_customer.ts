/** Which customer a Ticket is for, when staff say so, and what a person takes along when the Owner moves them. */
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import { actorFields, hasCustomer } from "../authz";
import { requireCurrentVersion } from "../../shared/ticket-state";
import { chosenCustomer, customerChoice, linkBusiness, linkMemberships, ticketCustomer } from "./businesses";
import { takeBackTicket } from "./chat_pictures";
import { audit } from "./identity";
import { chatLink } from "./line_news";
import { mutationOperation } from "./operation";
import { requireWritableTicket } from "./operations";
import { priceReturns, reopenPrice, takeBackPrice, type StaffWrite } from "./asks";
import { hasAskAlert, recordCustomerAlert } from "./inbox";
import { othersSaid, saidSince } from "./ticket_said";
import { applyTicketChange } from "./tickets";

type Ticket = Doc<"tickets">;
type Who = Pick<Ticket, "businessId" | "ownerCustomerId">;

const sameWho = (a: Who, b: Who) => a.businessId === b.businessId && a.ownerCustomerId === b.ownerCustomerId;

/** Somebody who sent it or wrote on it keeps hearing about it when it gets another person of the same customer. */
async function writersAfter(ctx: QueryCtx, ticket: Ticket, next: Who) {
  const former = ticket.ownerCustomerId, writers = ticket.writers ?? [];
  if (!former || former === next.ownerCustomerId || writers.includes(former)) return ticket.writers;
  const created = await ctx.db.query("ticketEvents").withIndex("by_ticket", q => q.eq("ticketId", ticket._id)).first();
  const wrote = created?.actorCustomerId === former
    || await ctx.db.query("ticketMessages").withIndex("by_ticket_role_request_reply", q => q.eq("ticketId", ticket._id).eq("role", "customer"))
      .filter(q => q.eq(q.field("customerId"), former)).first() !== null
    || await ctx.db.query("questionAnswers").withIndex("by_ticket", q => q.eq("ticketId", ticket._id))
      .filter(q => q.eq(q.field("customerId"), former)).first() !== null;
  return wrote ? [...writers, former] : ticket.writers;
}

/** What was said to a customer needs somebody it was said to, so a Ticket with a conversation keeps one. */
async function mayHaveNobody(ctx: QueryCtx, ticket: Ticket) {
  if (ticket.origin === "customer") return false;
  return !await ctx.db.query("ticketMessages").withIndex("by_ticket", q => q.eq("ticketId", ticket._id)).first()
    && !await ctx.db.query("customerAsks").withIndex("by_ticket", q => q.eq("ticketId", ticket._id)).first();
}

/** Its first words, and a last reply from before replies kept their writer, stay those of the person it had. */
async function keepWriters(ctx: MutationCtx, { _id, origin, senderId, ownerCustomerId, latestReply }: Ticket) {
  if (ownerCustomerId === undefined) return;
  if (origin === "customer" && senderId === undefined) await ctx.db.patch(_id, { senderId: ownerCustomerId });
  if (latestReply?.role === "customer" && !latestReply.from) await ctx.db.patch(_id, { latestReply: { ...latestReply, from: ownerCustomerId } });
}

/** The LINE group this Ticket came from is a group of that customer. */
async function groupIsOf(ctx: QueryCtx, ticketId: Id<"tickets">, businessId: Id<"businesses"> | undefined) {
  const link = await chatLink(ctx, ticketId), chat = link && await ctx.db.get(link.chatId);
  return !!chat && businessId !== undefined && chat.businessId === businessId;
}

type Change = Pick<Parameters<typeof applyTicketChange>[1], "expectedVersion" | "action" | "author" | "sourceEventId">;
async function putCustomer(ctx: MutationCtx, doc: Ticket, next: Who, change: Change, restored?: Ticket["quote"]) {
  if (hasCustomer(doc) && !hasCustomer(next) && !await mayHaveNobody(ctx, doc)) throw new Error("TICKET_NEEDS_CUSTOMER");
  // Another customer's yes or no says nothing for this one, unless the same person goes with the Ticket.
  const another = doc.businessId !== next.businessId && !(doc.ownerCustomerId && doc.ownerCustomerId === next.ownerCustomerId);
  const { askId, yes, no, ...quote } = doc.quote ?? {};
  const taken = another && !!(askId || yes || no);
  const result = await applyTicketChange(ctx, {
    doc, ...change, now: Date.now(),
    changes: { businessId: next.businessId, ownerCustomerId: next.ownerCustomerId, writers: await writersAfter(ctx, doc, next), ...(restored ? { quote: restored } : taken ? { quote } : {}) },
  });
  if (doc.ownerCustomerId !== next.ownerCustomerId) await keepWriters(ctx, doc);
  // Anybody with the address can open the pictures its LINE group was shown. Only a group of the customer it has now keeps them.
  if (doc.businessId !== next.businessId && !await groupIsOf(ctx, doc._id, next.businessId)) await takeBackTicket(ctx, doc._id, 100);
  return result;
}

/** A question the change took off the Ticket was for somebody else: it is withdrawn, or its answer locked. */
async function takeBackGone(ctx: StaffWrite, before: Ticket) {
  const asked = before.quote?.askId;
  if (asked && (await ctx.db.get(before._id))!.quote?.askId !== asked) await takeBackPrice(ctx, before._id, asked);
}

/** Another person of the same customer is asked to say yes now, so they hear of the open price question, once. */
async function tellNewPerson(ctx: StaffWrite, before: Ticket) {
  const ticket = (await ctx.db.get(before._id))!, person = ticket.ownerCustomerId, askId = ticket.quote?.askId;
  if (!askId || !person || person === before.ownerCustomerId || ticket.businessId !== before.businessId) return;
  if ((await ctx.db.get(askId))?.state !== "open" || await hasAskAlert(ctx, ticket._id, askId, person)) return;
  await recordCustomerAlert(ctx, ticket, { kind: "ask", askId }, [person], { appOnly: true });
}

/** Says who a Ticket is for, or that it is for nobody. Whoever could read it before can not from the next read on. */
export const setTicketCustomer = mutationOperation({
  args: { id: v.id("tickets"), customer: v.union(customerChoice, v.null()), expectedVersion: v.number() },
  handler: async (ctx, args) => {
    const { session, actor } = ctx;
    const doc = await requireWritableTicket(ctx, actor, args.id);
    const version = requireCurrentVersion(doc, args.expectedVersion);
    const next = args.customer ? await chosenCustomer(ctx, doc.projectId, args.customer) : {};
    if (sameWho(doc, next)) return { eventId: null, version };
    if (next.businessId) await linkBusiness(ctx, doc.projectId, next.businessId);
    const changed = await putCustomer(ctx, doc, next, {
      expectedVersion: args.expectedVersion, action: "customer_changed", author: { sessionId: session._id, ...actorFields(actor) },
    });
    await takeBackGone(ctx, doc);
    await tellNewPerson(ctx, doc);
    return { ...changed, version: (await ctx.db.get(doc._id))!.version };
  },
});

/**
 * Gives a Ticket back to the customer it had, without asking. So only while nobody has said anything on it since: what
 * was written for one customer is never handed to another this way. After that, staff change it as they did before.
 */
export const undoTicketCustomer = mutationOperation({
  args: { eventId: v.id("ticketEvents"), expectedVersion: v.number() },
  handler: async (ctx, args) => {
    const { session, actor } = ctx;
    const event = await ctx.db.get(args.eventId);
    if (!event || event.action !== "customer_changed" || !event.before || !event.after) throw new Error("CUSTOMER_UNDO_UNAVAILABLE");
    const doc = await requireWritableTicket(ctx, actor, event.ticketId);
    if (!sameWho(doc, event.after)) throw new Error("CUSTOMER_UNDO_UNAVAILABLE");
    if (await saidSince(ctx, doc, event)) throw new Error("CUSTOMER_UNDO_UNAVAILABLE_SAID");
    requireCurrentVersion(doc, args.expectedVersion);
    let before: Who;
    // The person may have been moved since: then they cannot get it back this way.
    try { before = await ticketCustomer(ctx, { businessId: event.before.businessId, ownerCustomerId: event.before.ownerCustomerId }); }
    catch { throw new Error("CUSTOMER_UNDO_UNAVAILABLE"); }
    // What the change took: given back only when nothing was asked, answered or written since.
    const had = event.before.quote;
    const restored = had && JSON.stringify(doc.quote) === JSON.stringify(event.after.quote)
      && (!had.askId || await priceReturns(ctx, doc, had.askId, event.createdAt)) ? had : undefined;
    await putCustomer(ctx, doc, before, {
      expectedVersion: args.expectedVersion, action: "customer_undone", author: { sessionId: session._id, ...actorFields(actor) }, sourceEventId: event._id,
    }, restored);
    await takeBackGone(ctx, doc);
    if (restored?.askId) await reopenPrice(ctx, doc._id, restored.askId, event.createdAt);
    await tellNewPerson(ctx, doc);
    await dropIfEmpty(ctx, doc.projectId, doc.businessId);
    return { version: (await ctx.db.get(doc._id))!.version };
  },
});

/** A customer nobody and nothing is left of in a Project is no longer listed there. Its old reports stay as they are. */
export async function dropIfEmpty(ctx: MutationCtx, projectId: Id<"projects">, businessId: Id<"businesses"> | undefined) {
  if (businessId === undefined) return;
  const link = await ctx.db.query("businessProjects").withIndex("by_project", q => q.eq("projectId", projectId).eq("businessId", businessId)).unique();
  if (!link || await ctx.db.query("tickets").withIndex("by_business_project", q => q.eq("businessId", businessId).eq("projectId", projectId)).first()
    || (await ctx.db.query("lineChats").withIndex("by_business", q => q.eq("businessId", businessId)).take(100)).some(chat => chat.projectId === projectId)
    || (await ctx.db.query("projectInvitations").withIndex("by_project", q => q.eq("projectId", projectId).eq("status", "pending")).order("desc").take(200)).some(invite => invite.businessId === businessId)) return;
  for await (const person of ctx.db.query("customers").withIndex("by_business", q => q.eq("businessId", businessId))) {
    if (await ctx.db.query("projectMembers").withIndex("by_project", q => q.eq("projectId", projectId).eq("customerId", person._id)).unique()) return;
  }
  await ctx.db.delete(link._id);
}

const MOVE_BATCH = 10;
/** A move that has come no further for this long has stopped for good, so it does not hold up the next one. */
const MOVE_STALLED_MS = 10 * 60_000;
export const moveJob = {
  personId: v.id("customers"), from: v.id("businesses"), to: v.id("businesses"), staffId: v.id("staff"), sessionId: v.id("sessionAdmissions"),
  /** Their Tickets made until then have been looked at. */
  after: v.optional(v.number()),
  /** The mark this step left on the person. Another one, or none, means that this move is over. */
  since: v.number(),
};

/**
 * The person belongs to another customer from the next read on. What they sent stays with the customer they leave,
 * unless the Owner says that it goes along: then its new colleagues read it too. Monthly reports stay in any case.
 */
export async function movePerson(ctx: MutationCtx, person: Doc<"customers">, to: Id<"businesses">,
  options: { bring: boolean; staffId: Id<"staff">; sessionId: Id<"sessionAdmissions"> }) {
  const from = person.businessId, now = Date.now();
  // The backfill has not reached them: their issues would be left behind with nobody.
  if (from === undefined) throw new Error("CUSTOMER_NOT_READY");
  if (!await ctx.db.get(to)) throw new Error("CUSTOMER_NOT_FOUND");
  if (from === to) return;
  // Half of their Tickets would arrive at one customer and half at the other.
  if (person.movingSince !== undefined && now - person.movingSince < MOVE_STALLED_MS) throw new Error("CUSTOMER_MOVE_RUNNING");
  await ctx.db.patch(person._id, { businessId: to, movingSince: options.bring ? now : undefined, updatedAt: now });
  await linkMemberships(ctx, person._id, to);
  await audit(ctx, "customer.moved", { actorStaffId: options.staffId, customerId: person._id, detail: `${from} ${to}` });
  const job = { personId: person._id, from, to, staffId: options.staffId, sessionId: options.sessionId, since: now };
  if (options.bring) await bringAlong(ctx, job);
  else await leaveBehind(ctx, job);
}

type MoveJob = { personId: Id<"customers">; from: Id<"businesses">; to: Id<"businesses">; staffId: Id<"staff">; sessionId: Id<"sessionAdmissions">; after?: number; since: number };

/** What the person could take along to another customer, the oldest first. */
const theirTickets = (ctx: QueryCtx, personId: Id<"customers">, businessId: Id<"businesses">, after = 0) => ctx.db.query("tickets")
  .withIndex("by_owner_business", q => q.eq("ownerCustomerId", personId).eq("businessId", businessId).gt("_creationTime", after))
  .filter(q => q.neq(q.field("lifecycle"), "purging"));

const LOOKED_THROUGH = 100;
/**
 * How many of their Tickets stay even when they take the others along, because somebody else of the customer said
 * something there. `more`: there can be further ones. And whether LINE chats stand under their name, which nobody acts in once they are gone.
 */
export async function staysBehind(ctx: QueryCtx, person: Doc<"customers">) {
  const chats = await ctx.db.query("lineChats").withIndex("by_owner", q => q.eq("ownerCustomerId", person._id))
    .filter(q => q.and(q.eq(q.field("businessId"), person.businessId), q.or(q.eq(q.field("state"), "active"), q.eq(q.field("state"), "muted")))).first() !== null;
  if (person.businessId === undefined) return { count: 0, more: false, chats };
  const tickets = await theirTickets(ctx, person._id, person.businessId).take(LOOKED_THROUGH + 1);
  const stay = await Promise.all(tickets.slice(0, LOOKED_THROUGH).map(ticket => othersSaid(ctx, ticket, person._id)));
  return { count: stay.filter(Boolean).length, more: tickets.length > LOOKED_THROUGH, chats };
}

async function leaveBehind(ctx: MutationCtx, { from }: MoveJob) {
  for (const link of await ctx.db.query("businessProjects").withIndex("by_business", q => q.eq("businessId", from)).take(100)) await dropIfEmpty(ctx, link.projectId, from);
}

async function bringChats(ctx: MutationCtx, job: MoveJob) {
  for (const chat of await ctx.db.query("lineChats").withIndex("by_owner", q => q.eq("ownerCustomerId", job.personId)).take(200)) {
    if (chat.businessId !== job.from) continue;
    // Whose chat it is changed, so what was suggested from it before is out of date, as with a change in its settings.
    await ctx.db.patch(chat._id, { businessId: job.to, assistantRevision: (chat.assistantRevision ?? 0) + 1 });
    await linkBusiness(ctx, chat.projectId, job.to);
  }
}

/**
 * Their LINE chats, and then a batch of the Tickets a moved person takes along, each with its own line in the history.
 * One on which a colleague said something stays: those words were not for the new customer. Staff can still give it by hand.
 */
export async function bringAlong(ctx: MutationCtx, job: MoveJob) {
  const person = await ctx.db.get(job.personId);
  // Moved once more since, after this had stopped, even to the same customer: the last word counts.
  if (!person || person.movingSince !== job.since) return;
  if (job.after === undefined) await bringChats(ctx, job);
  const tickets = await theirTickets(ctx, job.personId, job.from, job.after).take(MOVE_BATCH);
  for (const ticket of tickets) if (!await othersSaid(ctx, ticket, job.personId)) await putCustomer(ctx, ticket, { businessId: job.to, ownerCustomerId: job.personId }, {
    expectedVersion: ticket.version, action: "customer_changed", author: { sessionId: job.sessionId, actorRole: "staff", actorStaffId: job.staffId },
  });
  if (tickets.length === MOVE_BATCH) {
    const since = Date.now();
    await ctx.db.patch(person._id, { movingSince: since });
    await ctx.scheduler.runAfter(0, internal.businesses.bringAlong, { ...job, after: tickets.at(-1)!._creationTime, since });
    return;
  }
  await ctx.db.patch(person._id, { movingSince: undefined });
  await leaveBehind(ctx, job);
}
