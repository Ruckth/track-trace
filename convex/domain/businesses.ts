/**
 * Customers: whoever the work is for, and the people who sign in for them (`customers`). Who may read a Ticket
 * is decided in ../authz.ts and written down in docs/identity.md. Nothing here opens anything by itself.
 */
import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { businessName, businessNameKey, CUSTOMERS_LIMIT } from "../../shared/customers";
import { hasCustomer, type LiveActor } from "../authz";
import type { MutationAccess } from "./operation";
import { readOnce } from "./read_once";
import { membershipOf } from "./projects";

type Reader = Pick<QueryCtx, "db">;
type BusinessId = Id<"businesses">;
type Contact = NonNullable<Doc<"businessProjects">["contact"]>;

/** The row that lists this customer in this Project, or null. */
export const linkOf = (ctx: Reader, projectId: Id<"projects">, businessId: BusinessId) =>
  ctx.db.query("businessProjects").withIndex("by_project", q => q.eq("projectId", projectId).eq("businessId", businessId)).unique();

/** The customer is one of this Project's from now on. */
export async function linkBusiness(ctx: MutationCtx, projectId: Id<"projects">, businessId: BusinessId) {
  return await linkOf(ctx, projectId, businessId)
    ?? (await ctx.db.get(await ctx.db.insert("businessProjects", { projectId, businessId, open: 0 })))!;
}

export const inProject = async (ctx: Reader, projectId: Id<"projects">, businessId: BusinessId) => await linkOf(ctx, projectId, businessId) !== null;

const countsFor = (ticket: Pick<Doc<"tickets">, "businessId" | "lifecycle" | "status">) =>
  ticket.lifecycle === "active" && ticket.status !== "done" ? ticket.businessId : undefined;

/** Keeps each customer's number of open Tickets. `before`: the Ticket as it was, or nothing for a new one. */
export async function countOpen(ctx: MutationCtx, before: Doc<"tickets"> | null, after: Doc<"tickets">) {
  const from = before ? countsFor(before) : undefined, to = countsFor(after);
  if (from === to) return;
  for (const [businessId, change] of [[from, -1], [to, 1]] as const) {
    if (businessId === undefined) continue;
    const link = await linkBusiness(ctx, after.projectId, businessId);
    await ctx.db.patch(link._id, { open: Math.max(0, link.open + change) });
  }
}

/** They told us something. What a LINE chat hears is on the chat, so it is not written here. */
export async function noteContact(ctx: MutationCtx, ticket: Pick<Doc<"tickets">, "projectId" | "businessId">, via: Contact["via"], at = Date.now()) {
  if (ticket.businessId === undefined) return;
  const link = await linkBusiness(ctx, ticket.projectId, ticket.businessId);
  if ((link.contact?.at ?? 0) <= at) await ctx.db.patch(link._id, { contact: { at, via } });
}

const namedLike = (ctx: Reader, name: string) => ctx.db.query("businesses").withIndex("by_name_key", q => q.eq("nameKey", businessNameKey(name)));

export async function createBusiness(ctx: MutationCtx, input: { name: string; staffId?: Id<"staff">; madeFor?: Id<"customers"> }) {
  const now = Date.now(), name = businessName(input.name);
  return await ctx.db.insert("businesses", {
    name, nameKey: businessNameKey(name), ...(input.staffId ? { createdByStaffId: input.staffId } : {}),
    ...(input.madeFor ? { madeFor: input.madeFor } : {}), createdAt: now, updatedAt: now,
  });
}

/** A colleague adds a customer by name. One with that name already is chosen on purpose, never by typing it again. */
export async function addBusiness(ctx: MutationCtx, projectId: Id<"projects">, name: string, staffId: Id<"staff"> | undefined) {
  let businessId: BusinessId | undefined;
  for (const same of await namedLike(ctx, name).take(20)) {
    // One that an Undo or a move left with nobody and nothing is free again. With old reports the name starts anew beside it.
    if (await ctx.db.query("businessProjects").withIndex("by_business", q => q.eq("businessId", same._id)).first()
      || await ctx.db.query("customers").withIndex("by_business", q => q.eq("businessId", same._id)).first()) throw new Error("CUSTOMER_NAME_TAKEN");
    if (!await ctx.db.query("customerReports").withIndex("by_business_month", q => q.eq("businessId", same._id)).first()) businessId = same._id;
  }
  businessId ??= await createBusiness(ctx, { name, staffId });
  await linkBusiness(ctx, projectId, businessId);
  return businessId;
}

export async function renameBusiness(ctx: MutationCtx, businessId: BusinessId, input: string) {
  const name = businessName(input), business = await ctx.db.get(businessId);
  if (!business) throw new Error("CUSTOMER_NOT_FOUND");
  if (business.name === name) return;
  if ((await namedLike(ctx, name).take(2)).some(other => other._id !== businessId)) throw new Error("CUSTOMER_NAME_TAKEN");
  await ctx.db.patch(businessId, { name, nameKey: businessNameKey(name), updatedAt: Date.now() });
}

/** The customer made for one person because nobody chose one, found again however often this runs. */
export async function ownBusiness(ctx: MutationCtx, person: Doc<"customers">) {
  const made = await ctx.db.query("businesses").withIndex("by_made_for", q => q.eq("madeFor", person._id)).first();
  return made?._id ?? await createBusiness(ctx, { name: Array.from(person.displayName).slice(0, CUSTOMERS_LIMIT.name).join(""), madeFor: person._id });
}

/** Reads each customer once, however many rows name it. */
export function businessNames(ctx: Reader) {
  const read = readOnce((id: BusinessId) => ctx.db.get(id));
  return async (id: BusinessId | undefined) => id && (await read(id))?.name;
}
export function personNames(ctx: Reader) {
  const read = readOnce((id: Id<"customers">) => ctx.db.get(id));
  return async (id: Id<"customers"> | undefined) => id && (await read(id))?.displayName;
}

type Row = Pick<Doc<"tickets">, "businessId" | "ownerCustomerId" | "origin" | "createdVia" | "toldVia" | "senderId">;
/**
 * Who a Ticket is for, for one reader. Staff read the names of the customer and its own person, and in a list the
 * customer's only: a Ticket is read far more often than its customer is changed, so the ids come with that. The people of the customer read which of them sent it, when it was not they themselves.
 */
export function customerReader(ctx: Reader & { actor: LiveActor }, inList = false) {
  const business = businessNames(ctx), person = readOnce((id: Id<"customers">) => ctx.db.get(id)), { actor } = ctx;
  return async (row: Row): Promise<{ customer?: TicketCustomer; toldVia?: Doc<"tickets">["toldVia"]; sentBy?: string }> => {
    if (actor.role === "staff") {
      const name = await business(row.businessId), owner = row.ownerCustomerId && !(inList && name !== undefined) ? await person(row.ownerCustomerId) : undefined;
      return {
        // Until the backfill has given somebody a customer, their own name stands for it.
        ...(hasCustomer(row) ? { customer: { name: name ?? owner?.displayName ?? "", ...(name !== undefined && owner ? { person: owner.displayName } : {}) } } : {}),
        ...(row.toldVia && !inList ? { toldVia: row.toldVia } : {}),
      };
    }
    const sender = row.senderId ?? row.ownerCustomerId;
    if (row.origin !== "customer" || !sender || sender === actor.customerId) return {};
    // In a LINE group anybody can have written it, so there it says no name.
    return { sentBy: row.createdVia === "line" ? NOBODY_NAMED : nameFor(actor, await person(sender)) };
  };
}
export type TicketCustomer = { name: string; person?: string };

/** The latest reply without the id of its writer. The customer's people read who it was, when it was not they themselves. */
export function replyReader(ctx: Reader & { actor: LiveActor }) {
  const person = readOnce((id: Id<"customers">) => ctx.db.get(id)), { actor } = ctx;
  return async (row: Pick<Doc<"tickets">, "latestReply" | "ownerCustomerId">): Promise<{ latestReply?: Omit<NonNullable<typeof row.latestReply>, "from" | "inLine"> & { by?: string } }> => {
    if (!row.latestReply) return {};
    // Before replies kept their writer, only the Ticket's own person could write one.
    const { from = row.ownerCustomerId, inLine, ...latestReply } = row.latestReply;
    if (actor.role !== "customer" || latestReply.role !== "customer" || !from || from === actor.customerId) return { latestReply };
    return { latestReply: { ...latestReply, by: inLine ? NOBODY_NAMED : nameFor(actor, await person(from)) } };
  };
}

/** Somebody else of the reader's own customer, as it is now. Of nobody else they learn a name. */
export const isColleague = (reader: LiveActor, person: Doc<"customers">) =>
  reader.businessId !== undefined && person.businessId === reader.businessId && person._id !== reader.customerId;

/**
 * Written by somebody else, of whom the reader learns no more: a person who has moved away since, or one of the customer
 * the Ticket had before. The screens show a neutral word for it, and never "You".
 */
const NOBODY_NAMED = "";
const nameFor = (reader: LiveActor, writer: Doc<"customers"> | null) => writer && isColleague(reader, writer) ? writer.displayName : NOBODY_NAMED;

/**
 * Which of the customer's people wrote something. Staff read it when it was not the Ticket's own person, whom the
 * Ticket names already; the customer's people read it when it was a colleague, and that it was not they when it was
 * somebody else (`NOBODY_NAMED`). What was written in LINE carries the account of the chat, not its writer, so there it says no name.
 */
export function customerWriterReader(ctx: Reader & { actor: LiveActor }, ticket: Pick<Doc<"tickets">, "ownerCustomerId">) {
  const person = readOnce((id: Id<"customers">) => ctx.db.get(id)), session = readOnce((id: Id<"sessionAdmissions">) => ctx.db.get(id)), { actor } = ctx;
  return async (row: { customerId?: Id<"customers"> }, sessionId: Id<"sessionAdmissions">): Promise<{ by?: string; lineName?: string }> => {
    if (!row.customerId || row.customerId === (actor.role === "staff" ? ticket.ownerCustomerId : actor.customerId)) return {};
    if ((await session(sessionId))?.method === "line") return actor.role === "staff" ? {} : { lineName: "" };
    const writer = await person(row.customerId);
    if (actor.role === "customer") return { by: nameFor(actor, writer) };
    return writer ? { by: writer.displayName } : {};
  };
}

const WRITERS = 100;
/** Somebody of the customer wrote on it: they hear what comes next, and staff see when the customer last told us something. */
export async function customerWrote(ctx: MutationCtx & { actor: LiveActor; session: Doc<"sessionAdmissions"> }, ticketId: Id<"tickets">) {
  const { customerId } = ctx.actor, ticket = await ctx.db.get(ticketId);
  if (!customerId || !ticket) return;
  // In a LINE group the words are the group's: they are answered there, and no colleague gets alerts in the app for them.
  const line = ctx.session.method === "line";
  if (!line && ticket.ownerCustomerId !== customerId && !ticket.writers?.includes(customerId)) {
    await ctx.db.patch(ticketId, { writers: [...ticket.writers ?? [], customerId].slice(-WRITERS) });
  }
  await noteContact(ctx, ticket, line ? "line" : "app");
}

/**
 * Who a Ticket is for, as somebody chose it, ready to be written. The person must belong to the customer: a Ticket
 * never names somebody who could not read it. While somebody has no customer yet, nobody can be chosen beside them.
 */
export async function ticketCustomer(ctx: Reader, input: { businessId?: BusinessId; ownerCustomerId?: Id<"customers"> }) {
  const person = input.ownerCustomerId === undefined ? undefined : await ctx.db.get(input.ownerCustomerId);
  if (person === null) throw new Error("CUSTOMER_NOT_FOUND");
  const businessId = input.businessId ?? person?.businessId;
  if (person && person.businessId !== businessId) throw new Error("PERSON_OF_ANOTHER_CUSTOMER");
  if (businessId !== undefined && !await ctx.db.get(businessId)) throw new Error("CUSTOMER_NOT_FOUND");
  return { ...(businessId === undefined ? {} : { businessId }), ...(person ? { ownerCustomerId: person._id } : {}) };
}

/** One of the customers and, if wanted, one of its people; or a new customer by name. */
export const customerChoice = v.union(
  v.object({ businessId: v.id("businesses"), personId: v.optional(v.id("customers")) }),
  v.object({ name: v.string() }),
);

/** The customer staff chose, made first when it is a new name. */
export async function chosenCustomer(ctx: MutationAccess, projectId: Id<"projects">, choice: Infer<typeof customerChoice>): Promise<Pick<Doc<"tickets">, "businessId" | "ownerCustomerId">> {
  // A key for one Project names only that Project's customers.
  if (ctx.onlyProjectId && !("businessId" in choice && await inProject(ctx, projectId, choice.businessId))) throw new Error("CUSTOMER_NOT_FOUND");
  if ("name" in choice) return { businessId: await addBusiness(ctx, projectId, choice.name, ctx.actor.staffId) };
  return await ticketCustomer(ctx, { businessId: choice.businessId, ownerCustomerId: choice.personId });
}

/** Active people of one customer that are looked through for those in a Project. */
const ACTIVE_PEOPLE = 1_000;
/**
 * The people of a customer who are in this Project and may sign in. Bounded: past it, nobody is alerted twice as well.
 * Somebody disabled, or in other Projects only, takes nobody's place.
 */
export async function peopleInProject(ctx: Reader, projectId: Id<"projects">, businessId: BusinessId) {
  const people = await ctx.db.query("customers").withIndex("by_business", q => q.eq("businessId", businessId).eq("status", "active")).take(ACTIVE_PEOPLE);
  const rows = await Promise.all(people.map(async person => {
    const member = await membershipOf(ctx, projectId, person._id);
    return { person, member };
  }));
  return rows.flatMap(({ person, member }) => member ? [{ person, member }] : []).slice(0, CUSTOMERS_LIMIT.people);
}

/** Every Project somebody is in lists their customer. */
export async function linkMemberships(ctx: MutationCtx, personId: Id<"customers">, businessId: BusinessId) {
  for (const member of await ctx.db.query("projectMembers").withIndex("by_customer", q => q.eq("customerId", personId)).take(200)) {
    await linkBusiness(ctx, member.projectId, businessId);
  }
}
