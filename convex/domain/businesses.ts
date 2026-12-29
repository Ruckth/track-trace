/**
 * Customers: whoever the work is for, and the people who sign in for them (`customers`). Who may read a Ticket
 * is decided in ../authz.ts and written down in docs/identity.md. Nothing here opens anything by itself.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { businessName, businessNameKey, CUSTOMERS_LIMIT } from "../../shared/customers";
import { readOnce } from "./read_once";

type Reader = Pick<QueryCtx, "db">;
type BusinessId = Id<"businesses">;
type Contact = NonNullable<Doc<"businessProjects">["contact"]>;

const linkOf = (ctx: Reader, projectId: Id<"projects">, businessId: BusinessId) =>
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
    // One that an Undo or a move left with nobody and nothing is free again.
    if (await ctx.db.query("businessProjects").withIndex("by_business", q => q.eq("businessId", same._id)).first()
      || await ctx.db.query("customers").withIndex("by_business", q => q.eq("businessId", same._id)).first()) throw new Error("CUSTOMER_NAME_TAKEN");
    businessId = same._id;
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

/** The people of a customer who are in this Project and may sign in. Bounded: past it, nobody is alerted twice as well. */
export async function peopleInProject(ctx: Reader, projectId: Id<"projects">, businessId: BusinessId) {
  const people = await ctx.db.query("customers").withIndex("by_business", q => q.eq("businessId", businessId)).take(CUSTOMERS_LIMIT.people);
  const rows = await Promise.all(people.map(async person => {
    const member = await ctx.db.query("projectMembers").withIndex("by_project", q => q.eq("projectId", projectId).eq("customerId", person._id)).unique();
    return { person, member };
  }));
  return rows.flatMap(({ person, member }) => member && person.status === "active" ? [{ person, member }] : []);
}

/** Every Project somebody is in lists their customer. */
export async function linkMemberships(ctx: MutationCtx, personId: Id<"customers">, businessId: BusinessId) {
  for (const member of await ctx.db.query("projectMembers").withIndex("by_customer", q => q.eq("customerId", personId)).take(200)) {
    await linkBusiness(ctx, member.projectId, businessId);
  }
}
