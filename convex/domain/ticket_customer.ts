/** Which customer a Ticket is for, when staff say so, and what a person takes along when the Owner moves them. */
import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import { actorFields, hasCustomer } from "../authz";
import { requireCurrentVersion } from "../../shared/ticket-state";
import { addBusiness, inProject, linkBusiness, linkMemberships, ticketCustomer } from "./businesses";
import { takeBackTicket } from "./chat_pictures";
import { audit } from "./identity";
import { mutationOperation } from "./operation";
import { requireWritableTicket } from "./operations";
import { applyTicketChange } from "./tickets";

type Ticket = Doc<"tickets">;
type Who = Pick<Ticket, "businessId" | "ownerCustomerId">;

/** One of the customers and, if wanted, one of its people; a new customer by name; or nobody. */
export const customerChoice = v.union(
  v.object({ businessId: v.id("businesses"), personId: v.optional(v.id("customers")) }),
  v.object({ name: v.string() }),
);

/** The customer staff chose, made first when it is a new name. */
export async function chosenCustomer(ctx: MutationCtx, projectId: Id<"projects">, choice: Infer<typeof customerChoice>, staffId: Id<"staff"> | undefined): Promise<Who> {
  if ("name" in choice) return { businessId: await addBusiness(ctx, projectId, choice.name, staffId) };
  return await ticketCustomer(ctx, { businessId: choice.businessId, ownerCustomerId: choice.personId });
}

const sameWho = (a: Who, b: Who) => a.businessId === b.businessId && a.ownerCustomerId === b.ownerCustomerId;

/** Somebody who sent it or wrote on it keeps hearing about it when it gets another person of the same customer. */
async function writersAfter(ctx: QueryCtx, ticket: Ticket, next: Who) {
  const former = ticket.ownerCustomerId, writers = ticket.writers ?? [];
  if (!former || former === next.ownerCustomerId || writers.includes(former)) return ticket.writers;
  const created = await ctx.db.query("ticketEvents").withIndex("by_ticket", q => q.eq("ticketId", ticket._id)).first();
  const wrote = created?.actorCustomerId === former || (await ctx.db.query("ticketMessages").withIndex("by_ticket_role_request_reply",
    q => q.eq("ticketId", ticket._id).eq("role", "customer")).take(50)).some(message => message.customerId === former);
  return wrote ? [...writers, former] : ticket.writers;
}

/** What was said to a customer needs somebody it was said to, so a Ticket with a conversation keeps one. */
async function mayHaveNobody(ctx: QueryCtx, ticket: Ticket) {
  if (ticket.origin === "customer") return false;
  return !await ctx.db.query("ticketMessages").withIndex("by_ticket", q => q.eq("ticketId", ticket._id)).first()
    && !await ctx.db.query("customerAsks").withIndex("by_ticket", q => q.eq("ticketId", ticket._id)).first();
}

type Change = Pick<Parameters<typeof applyTicketChange>[1], "expectedVersion" | "action" | "author" | "sourceEventId">;
async function putCustomer(ctx: MutationCtx, doc: Ticket, next: Who, change: Change) {
  if (hasCustomer(doc) && !hasCustomer(next) && !await mayHaveNobody(ctx, doc)) throw new Error("TICKET_NEEDS_CUSTOMER");
  const result = await applyTicketChange(ctx, {
    doc, ...change, now: Date.now(),
    changes: { businessId: next.businessId, ownerCustomerId: next.ownerCustomerId, writers: await writersAfter(ctx, doc, next) },
  });
  // The pictures anybody with the address can open were for the group of the customer it had.
  if (doc.businessId !== undefined && doc.businessId !== next.businessId) await takeBackTicket(ctx, doc._id, 100);
  return result;
}

/** Says who a Ticket is for, or that it is for nobody. Whoever could read it before can not from the next read on. */
export const setTicketCustomer = mutationOperation({
  args: { id: v.id("tickets"), customer: v.union(customerChoice, v.null()), expectedVersion: v.number() },
  handler: async (ctx, args) => {
    const { session, actor } = ctx;
    const doc = await requireWritableTicket(ctx, actor, args.id);
    const version = requireCurrentVersion(doc, args.expectedVersion);
    // A key for one Project names only that Project's customers.
    if (ctx.onlyProjectId && args.customer && !("businessId" in args.customer && await inProject(ctx, doc.projectId, args.customer.businessId))) throw new Error("CUSTOMER_NOT_FOUND");
    const next = args.customer ? await chosenCustomer(ctx, doc.projectId, args.customer, actor.staffId) : {};
    if (sameWho(doc, next)) return { eventId: null, version };
    if (next.businessId) await linkBusiness(ctx, doc.projectId, next.businessId);
    return await putCustomer(ctx, doc, next, {
      expectedVersion: args.expectedVersion, action: "customer_changed", author: { sessionId: session._id, ...actorFields(actor) },
    });
  },
});

export const undoTicketCustomer = mutationOperation({
  args: { eventId: v.id("ticketEvents"), expectedVersion: v.number() },
  handler: async (ctx, args) => {
    const { session, actor } = ctx;
    const event = await ctx.db.get(args.eventId);
    if (!event || event.action !== "customer_changed" || !event.before || !event.after) throw new Error("CUSTOMER_UNDO_UNAVAILABLE");
    const doc = await requireWritableTicket(ctx, actor, event.ticketId);
    requireCurrentVersion(doc, args.expectedVersion);
    if (!sameWho(doc, event.after)) throw new Error("CUSTOMER_UNDO_UNAVAILABLE");
    let before: Who;
    // The person may have been moved since: then they cannot get it back this way.
    try { before = await ticketCustomer(ctx, { businessId: event.before.businessId, ownerCustomerId: event.before.ownerCustomerId }); }
    catch { throw new Error("CUSTOMER_UNDO_UNAVAILABLE"); }
    const { version } = await putCustomer(ctx, doc, before, {
      expectedVersion: args.expectedVersion, action: "customer_undone", author: { sessionId: session._id, ...actorFields(actor) }, sourceEventId: event._id,
    });
    await dropIfEmpty(ctx, doc.projectId, doc.businessId);
    return { version };
  },
});

/** A customer nobody and nothing is left of in a Project is no longer listed there. */
export async function dropIfEmpty(ctx: MutationCtx, projectId: Id<"projects">, businessId: Id<"businesses"> | undefined) {
  if (businessId === undefined) return;
  const link = await ctx.db.query("businessProjects").withIndex("by_project", q => q.eq("projectId", projectId).eq("businessId", businessId)).unique();
  if (!link || await ctx.db.query("tickets").withIndex("by_business_project", q => q.eq("businessId", businessId).eq("projectId", projectId)).first()
    || (await ctx.db.query("lineChats").withIndex("by_business", q => q.eq("businessId", businessId)).take(100)).some(chat => chat.projectId === projectId)
    || await ctx.db.query("customerReports").withIndex("by_business_month", q => q.eq("businessId", businessId).eq("projectId", projectId)).first()
    || (await ctx.db.query("projectInvitations").withIndex("by_project", q => q.eq("projectId", projectId).eq("status", "pending")).order("desc").take(200)).some(invite => invite.businessId === businessId)) return;
  for await (const person of ctx.db.query("customers").withIndex("by_business", q => q.eq("businessId", businessId))) {
    if (await ctx.db.query("projectMembers").withIndex("by_project", q => q.eq("projectId", projectId).eq("customerId", person._id)).unique()) return;
  }
  await ctx.db.delete(link._id);
}

const MOVE_BATCH = 20;
export const moveJob = {
  personId: v.id("customers"), from: v.id("businesses"), to: v.id("businesses"), staffId: v.id("staff"), sessionId: v.id("sessionAdmissions"),
};

/**
 * The person belongs to another customer from the next read on. What they sent stays with the customer they leave,
 * unless the Owner says that it goes along: then its new colleagues read it too.
 */
export async function movePerson(ctx: MutationCtx, person: Doc<"customers">, to: Id<"businesses">,
  options: { bring: boolean; staffId: Id<"staff">; sessionId: Id<"sessionAdmissions"> }) {
  const from = person.businessId;
  // The backfill has not reached them: their issues would be left behind with nobody.
  if (from === undefined) throw new Error("CUSTOMER_NOT_READY");
  if (!await ctx.db.get(to)) throw new Error("CUSTOMER_NOT_FOUND");
  if (from === to) return;
  await ctx.db.patch(person._id, { businessId: to, updatedAt: Date.now() });
  await linkMemberships(ctx, person._id, to);
  await audit(ctx, "customer.moved", { actorStaffId: options.staffId, customerId: person._id, detail: `${from} ${to}` });
  const job = { personId: person._id, from, to, staffId: options.staffId, sessionId: options.sessionId };
  if (options.bring) await bringAlong(ctx, job);
  else await leaveBehind(ctx, job);
}

type MoveJob = { personId: Id<"customers">; from: Id<"businesses">; to: Id<"businesses">; staffId: Id<"staff">; sessionId: Id<"sessionAdmissions"> };

async function leaveBehind(ctx: MutationCtx, { from }: MoveJob) {
  for (const link of await ctx.db.query("businessProjects").withIndex("by_business", q => q.eq("businessId", from)).take(100)) await dropIfEmpty(ctx, link.projectId, from);
}

/** A batch of what a moved person takes along. Each Ticket gets its own line in the history. */
export async function bringAlong(ctx: MutationCtx, job: MoveJob) {
  // Moved once more since: the last word counts.
  if ((await ctx.db.get(job.personId))?.businessId !== job.to) return;
  const tickets = await ctx.db.query("tickets").withIndex("by_owner_business", q => q.eq("ownerCustomerId", job.personId).eq("businessId", job.from))
    .filter(q => q.neq(q.field("lifecycle"), "purging")).take(MOVE_BATCH);
  for (const ticket of tickets) await putCustomer(ctx, ticket, { businessId: job.to, ownerCustomerId: job.personId }, {
    expectedVersion: ticket.version, action: "customer_changed", author: { sessionId: job.sessionId, actorRole: "staff", actorStaffId: job.staffId },
  });
  if (tickets.length === MOVE_BATCH) await ctx.scheduler.runAfter(0, internal.businesses.bringAlong, job);
  else await leaveBehind(ctx, job);
}
