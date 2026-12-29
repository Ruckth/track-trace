/**
 * The customer somebody names on the command line. It decides who may read a Ticket, so nothing is guessed: the
 * whole name or an id counts, and anything else changes nothing and answers with the names that are near.
 */
import { ConvexError } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { businessNameKey, CUSTOMERS_LIMIT, nearNames } from "../../shared/customers";
import { inProject, peopleInProject } from "./businesses";

type Reader = Pick<QueryCtx, "db">;
type BusinessId = Id<"businesses">;
type Project = Pick<Doc<"projects">, "_id" | "key">;
/** `personId` only when the words named one of the customer's people. */
export type NamedCustomer = { businessId: BusinessId; name: string; personId?: Id<"customers"> };

/** Members of one Project that are read for their names. */
const MEMBERS = 1_000;
/** Rows of all the Projects together: past it, naming one Project finds the rest. */
const READ = 5_000;

const line = (text: string) => text.replace(/\s+/gu, " ").trim();
/** Lists print a name without its commas, and that spelling is the same name. */
const same = (name: string) => businessNameKey(name.replace(/,/g, " ")).replace(/ +/g, " ");

/** Every customer of the Projects and everybody who signs in for them, once each. */
async function everybody(ctx: Reader, projects: Project[]) {
  const found = new Map<string, NamedCustomer & { shown: string }>();
  let read = 0;
  for (const { _id: projectId } of projects) {
    const [links, members] = await Promise.all([
      ctx.db.query("businessProjects").withIndex("by_project", q => q.eq("projectId", projectId)).take(CUSTOMERS_LIMIT.list),
      ctx.db.query("projectMembers").withIndex("by_project", q => q.eq("projectId", projectId)).take(MEMBERS),
    ]);
    const [businesses, people] = await Promise.all([
      Promise.all(links.map(link => ctx.db.get(link.businessId))), Promise.all(members.map(member => ctx.db.get(member.customerId))),
    ]);
    const names = new Map(businesses.flatMap(business => business ? [[business._id, business.name] as const] : []));
    for (const [businessId, name] of names) found.set(businessId, { businessId, name, shown: `"${name}" (${businessId})` });
    for (const person of people) {
      const name = person?.status === "active" && person.businessId && names.get(person.businessId);
      if (name) found.set(person._id, { businessId: person.businessId!, personId: person._id, name: person.displayName, shown: `"${line(person.displayName)}" of "${name}" (${person._id})` });
    }
    read += 2 * (links.length + members.length);
    if (read > READ) break;
  }
  return [...found.values()];
}

async function byId(ctx: Reader, projects: Project[], words: string): Promise<NamedCustomer | null> {
  const personId = ctx.db.normalizeId("customers", words), person = personId && await ctx.db.get(personId);
  const businessId = person ? person.businessId : ctx.db.normalizeId("businesses", words);
  const business = businessId && await ctx.db.get(businessId);
  if (!business) return null;
  for (const { _id: projectId } of projects) {
    if (!await inProject(ctx, projectId, business._id)) continue;
    if (!person) return { businessId: business._id, name: business.name };
    if ((await peopleInProject(ctx, projectId, business._id)).some(row => row.person._id === person._id)) return { businessId: business._id, name: business.name, personId: person._id };
  }
  return null;
}

/** Every customer with exactly this name, also one past the number that is read for the near names. */
async function byWholeName(ctx: Reader, projects: Project[], words: string) {
  const named = await ctx.db.query("businesses").withIndex("by_name_key", q => q.eq("nameKey", businessNameKey(words))).take(20);
  const here = await Promise.all(named.map(async ({ _id }) => (await Promise.all(projects.map(project => inProject(ctx, project._id, _id)))).some(Boolean)));
  return named.filter((_, index) => here[index]);
}

/** Of these Projects only: what another Project's customers are called is not said here. */
export async function namedCustomer(ctx: Reader, projects: Project[], input: string): Promise<NamedCustomer> {
  const words = line(input), chosen = await byId(ctx, projects, words);
  if (chosen) return chosen;
  const [all, named] = await Promise.all([everybody(ctx, projects), byWholeName(ctx, projects, words)]), key = same(words);
  for (const { _id: businessId, name } of named) if (!all.some(row => row.businessId === businessId && !row.personId)) all.push({ businessId, name, shown: `"${name}" (${businessId})` });
  const called = all.filter(row => same(row.name) === key);
  // A customer that is called like one of its own people is the customer. One that is called like somebody else's person is not clear.
  const businesses = called.filter(row => !row.personId), oneCustomer = new Set(called.map(row => row.businessId)).size === 1;
  const exact = oneCustomer && businesses.length ? businesses : called;
  if (exact.length === 1) {
    const [{ businessId, personId, name }] = exact;
    return { businessId, name: personId ? all.find(row => row.businessId === businessId && !row.personId)!.name : name, ...(personId ? { personId } : {}) };
  }
  const where = projects.map(project => project.key).join(", "), near = exact.length ? exact.slice(0, 8) : nearNames(words, all);
  const list = (rows: typeof all) => rows.map(row => row.shown).join(", ");
  const customers = all.filter(row => !row.personId).sort((a, b) => a.name.localeCompare(b.name));
  throw new ConvexError({
    code: exact.length ? "CUSTOMER_UNCLEAR" : "CUSTOMER_NOT_FOUND",
    detail: `${exact.length ? `Several in ${where} are called` : `No customer in ${where} is called`} "${words.slice(0, CUSTOMERS_LIMIT.name)}". ${near.length ? `${exact.length ? "Use the id" : "Near"}: ${list(near)}.`
      : customers.length ? `Customers: ${list(customers.slice(0, 8))}${customers.length > 8 ? ` and ${customers.length - 8} more` : ""}.` : "It has no customers yet."} ${exact.length ? "" : "Use a whole name or an id; new customers are added in the app."}`.trim(),
  });
}

/** With the customer alone, its only person here is meant too, like in the app. With several, all of them hear about the Ticket. */
export async function withOnlyPerson(ctx: Reader, projectId: Id<"projects">, { businessId, personId }: NamedCustomer) {
  if (personId) return { businessId, personId };
  const people = await peopleInProject(ctx, projectId, businessId);
  return { businessId, ...(people.length === 1 ? { personId: people[0].person._id } : {}) };
}
