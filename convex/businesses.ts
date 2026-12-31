/** Customers of a Project, their people, and who a Ticket is for. The rule is in docs/identity.md. */
import { declinedClose } from "../shared/request";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { businessNameKey, CUSTOMERS_LIMIT } from "../shared/customers";
import { monthStart } from "../shared/customer-report";
import { backfillStep } from "./domain/business_backfill";
import { addBusiness, inProject, linkBusiness, peopleInProject, renameBusiness, linkOf } from "./domain/businesses";
import { bringAlong as bring, moveJob, movePerson as move, setTicketCustomer as setCustomer, staysBehind, undoTicketCustomer as undoCustomer } from "./domain/ticket_customer";
import { internalJobMutation, ownerMutation, ownerQuery, staffMutation, staffQuery } from "./functions";
import { activeDeploymentProject } from "./pilot_access";
import { membershipOf } from "./domain/projects";

/** Members of one Project that the lists read. */
const MEMBERS = 1_000;

async function requireProject(ctx: QueryCtx, projectId: Id<"projects">) {
  if (!await activeDeploymentProject(ctx, projectId)) throw new Error("PROJECT_NOT_FOUND");
}

async function requireBusiness(ctx: QueryCtx, projectId: Id<"projects">, businessId: Id<"businesses">) {
  await requireProject(ctx, projectId);
  const business = await inProject(ctx, projectId, businessId) ? await ctx.db.get(businessId) : null;
  if (!business) throw new Error("CUSTOMER_NOT_FOUND");
  return business;
}

const byName = <Row extends { name: string }>(rows: Row[]) => rows.sort((a, b) => a.name.localeCompare(b.name));

/** The customers of a Project with their people, by name: the list, and what somebody is chosen from. */
export const list = staffQuery({
  name: "businesses:list",
  /** `everybody`: also who is disabled, and by which name each of them signs in. They can be looked for, and not chosen. */
  args: { projectId: v.id("projects"), everybody: v.optional(v.boolean()) },
  handler: async (ctx, { projectId, everybody }) => {
    await requireProject(ctx, projectId);
    const [links, members] = await Promise.all([
      ctx.db.query("businessProjects").withIndex("by_project", q => q.eq("projectId", projectId)).take(CUSTOMERS_LIMIT.list + 1),
      ctx.db.query("projectMembers").withIndex("by_project", q => q.eq("projectId", projectId)).take(MEMBERS),
    ]);
    const [names, people] = await Promise.all([
      Promise.all(links.slice(0, CUSTOMERS_LIMIT.list).map(link => ctx.db.get(link.businessId))),
      Promise.all(members.map(member => ctx.db.get(member.customerId))),
    ]);
    const peopleOf = new Map<Id<"businesses">, { personId: Id<"customers">; name: string; username?: string; disabled?: true }[]>();
    for (const person of people) {
      const disabled = person?.status !== "active";
      if (person?.businessId && (everybody || !disabled)) peopleOf.set(person.businessId, [...peopleOf.get(person.businessId) ?? [], {
        personId: person._id, name: person.displayName, ...(everybody ? { username: person.username } : {}), ...(disabled ? { disabled } : {}),
      }]);
    }
    return {
      customers: byName(names.flatMap((business, index) => business
        ? [{ businessId: business._id, name: business.name, open: links[index].open, people: byName(peopleOf.get(business._id) ?? []) }] : [])),
      more: links.length > CUSTOMERS_LIMIT.list,
    };
  },
});

/** Customers of other Projects whose name starts like this, for a Ticket or a link in this one. */
export const elsewhere = staffQuery({
  name: "businesses:elsewhere",
  args: { projectId: v.id("projects"), search: v.string() },
  handler: async (ctx, { projectId, search }) => {
    await requireProject(ctx, projectId);
    const key = businessNameKey(search.slice(0, 200));
    if (!key) return [];
    const near = await ctx.db.query("businesses").withIndex("by_name_key", q => q.gte("nameKey", key).lt("nameKey", `${key}\uffff`)).take(20);
    const here = await Promise.all(near.map(business => inProject(ctx, projectId, business._id)));
    return near.filter((_, index) => !here[index]).slice(0, 8).map(business => ({ businessId: business._id, name: business.name }));
  },
});

/** What one search reads past the list, and how many customers it offers. One transaction has its limits. */
const FIND = { named: 50, customers: 1_500, members: 600, offered: 8 };

/**
 * The customers of this Project that `list` may not hold, found by name or by the name of one of its people. A whole
 * name is found at any number. So is the start of one, while fewer than `FIND.named` names of all Projects start so. A
 * part of a name and a person's name are looked for in the next `FIND.customers` customers and `FIND.members` members
 * after those the list reads.
 */
export const find = staffQuery({
  name: "businesses:find",
  args: { projectId: v.id("projects"), search: v.string() },
  handler: async (ctx, { projectId, search }) => {
    await requireProject(ctx, projectId);
    const key = businessNameKey(search.slice(0, 200)), has = (name: string) => businessNameKey(name).includes(key);
    if (!key) return [];
    const [links, members] = await Promise.all([
      ctx.db.query("businessProjects").withIndex("by_project", q => q.eq("projectId", projectId)).take(CUSTOMERS_LIMIT.list + 1),
      ctx.db.query("projectMembers").withIndex("by_project", q => q.eq("projectId", projectId)).take(MEMBERS + 1),
    ]);
    // The list has all of a smaller Project, and the screen searches that itself.
    const moreLinks = links.length > CUSTOMERS_LIMIT.list, moreMembers = members.length > MEMBERS;
    if (!moreLinks && !moreMembers) return [];

    const found = new Set<Id<"businesses">>();
    const offer = (id: Id<"businesses">) => { if (found.size < FIND.offered) found.add(id); };
    const named = await ctx.db.query("businesses").withIndex("by_name_key", q => q.gte("nameKey", key).lt("nameKey", `${key}\uffff`)).take(FIND.named);
    const here = await Promise.all(named.map(business => inProject(ctx, projectId, business._id)));
    named.forEach((business, index) => { if (here[index]) offer(business._id); });
    if (moreLinks && found.size < FIND.offered) {
      const listed = links[CUSTOMERS_LIMIT.list - 1].businessId;
      const rest = await ctx.db.query("businessProjects").withIndex("by_project", q => q.eq("projectId", projectId).gt("businessId", listed)).take(FIND.customers);
      for (const business of await Promise.all(rest.map(link => ctx.db.get(link.businessId)))) if (business && has(business.name)) offer(business._id);
    }
    if (found.size < FIND.offered) {
      // With all members read by the list, a person's name finds the customers it left out.
      const rest = moreMembers
        ? await ctx.db.query("projectMembers").withIndex("by_project", q => q.eq("projectId", projectId).gt("customerId", members[MEMBERS - 1].customerId)).take(FIND.members)
        : members.slice(0, MEMBERS);
      for (const person of await Promise.all(rest.slice(0, FIND.members).map(member => ctx.db.get(member.customerId)))) {
        if (person?.status === "active" && person.businessId && has(person.displayName) && await inProject(ctx, projectId, person.businessId)) offer(person.businessId);
      }
    }

    const rows = await Promise.all([...found].map(async businessId => {
      const [business, link, people] = await Promise.all([
        ctx.db.get(businessId),
        linkOf(ctx, projectId, businessId),
        peopleInProject(ctx, projectId, businessId),
      ]);
      return business && link
        ? { businessId, name: business.name, open: link.open, people: byName(people.map(({ person }) => ({ personId: person._id, name: person.displayName }))) } : null;
    }));
    return rows.filter(row => row !== null);
  },
});

const FIXED = 100;
export const get = staffQuery({
  name: "businesses:get",
  args: { projectId: v.id("projects"), businessId: v.string(), /** The reader's month: any time in it. */ month: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const { projectId } = args, businessId = ctx.db.normalizeId("businesses", args.businessId);
    await requireProject(ctx, projectId);
    if (!businessId) return null;
    const link = await linkOf(ctx, projectId, businessId);
    const business = link && await ctx.db.get(businessId);
    if (!business) return null;
    // eslint-disable-next-line local/no-clock-in-queries -- only for a tab from before the screen sent its month
    const month = monthStart(args.month ?? Date.now());
    const [people, chats, closed] = await Promise.all([
      ctx.db.query("customers").withIndex("by_business", q => q.eq("businessId", businessId)).take(CUSTOMERS_LIMIT.people),
      ctx.db.query("lineChats").withIndex("by_business", q => q.eq("businessId", businessId)).take(50),
      ctx.db.query("tickets").withIndex("by_business_done", q => q.eq("businessId", businessId).eq("projectId", projectId)
        .eq("lifecycle", "active").eq("status", "done").gte("doneAt", month)).take(FIXED),
    ]);
    // A Request closed after the customer's no was not fixed.
    const fixed = closed.filter(ticket => !declinedClose(ticket));
    const members = await Promise.all(people.map(person => membershipOf(ctx, projectId, person._id)));
    const groups = chats.filter(chat => chat.projectId === projectId && (chat.state === "active" || chat.state === "muted"));
    // Whichever was last: what they said in the app or to a colleague, or a word in one of their LINE chats.
    const contact = groups.reduce<Doc<"businessProjects">["contact"]>((last, chat) => chat.lastEventAt > (last?.at ?? 0) ? { at: chat.lastEventAt, via: "line" } : last, link.contact);
    return {
      businessId, name: business.name, open: link.open, fixed: fixed.length, fixedMore: closed.length === FIXED, ...(contact ? { contact } : {}),
      people: byName(people.map((person, index) => ({
        personId: person._id, name: person.displayName, username: person.username, status: person.status, inProject: members[index] !== null,
      }))),
      groups: groups.map(chat => ({ chatId: chat._id, name: chat.displayNameOverride ?? chat.name ?? null, kind: chat.kind })),
    };
  },
});

export const create = staffMutation({
  name: "businesses:create",
  args: { projectId: v.id("projects"), name: v.string() },
  handler: async (ctx, { projectId, name }) => {
    await requireProject(ctx, projectId);
    return { businessId: await addBusiness(ctx, projectId, name, ctx.actor.staffId) };
  },
});

export const rename = staffMutation({
  name: "businesses:rename",
  args: { projectId: v.id("projects"), businessId: v.id("businesses"), name: v.string() },
  handler: async (ctx, { projectId, businessId, name }) => {
    await requireBusiness(ctx, projectId, businessId);
    await renameBusiness(ctx, businessId, name);
  },
});

/** Another customer for a person. It decides what they read from the next moment on, so only the Owner does it. */
export const movePerson = ownerMutation({
  name: "businesses:movePerson",
  args: {
    projectId: v.id("projects"), personId: v.id("customers"),
    to: v.union(v.object({ businessId: v.id("businesses") }), v.object({ name: v.string() })),
    /** What they sent and their LINE chats go along, and their new colleagues read it. A Ticket stays when a colleague of before said something on it. */
    bring: v.boolean(),
  },
  handler: async (ctx, { projectId, personId, to, bring }) => {
    await requireProject(ctx, projectId);
    const person = await ctx.db.get(personId);
    if (!person) throw new Error("CUSTOMER_NOT_FOUND");
    const businessId = "name" in to ? await addBusiness(ctx, projectId, to.name, ctx.actor.staffId) : to.businessId;
    if ("businessId" in to && await ctx.db.get(businessId)) await linkBusiness(ctx, projectId, businessId);
    await move(ctx, person, businessId, { bring, staffId: ctx.actor.staffId!, sessionId: ctx.session._id });
    return { businessId };
  },
});

/** What the Owner reads before a person takes their Tickets along. */
export const moveStays = ownerQuery({
  name: "businesses:moveStays",
  args: { projectId: v.id("projects"), personId: v.id("customers") },
  handler: async (ctx, { projectId, personId }) => {
    await requireProject(ctx, projectId);
    const person = await ctx.db.get(personId);
    return person && await staysBehind(ctx, person);
  },
});

export const bringAlong = internalJobMutation({ name: "businesses:bringAlong", args: moveJob, handler: bring });

/** Who a Ticket is for, for the form that changes it. The Ticket itself carries the names only. */
export const forTicket = staffQuery({
  name: "businesses:forTicket",
  args: { ticketId: v.id("tickets") },
  handler: async (ctx, { ticketId }) => {
    const ticket = await ctx.db.get(ticketId);
    if (!ticket || ticket.lifecycle === "purging" || !await activeDeploymentProject(ctx, ticket.projectId)) return null;
    return { businessId: ticket.businessId ?? null, personId: ticket.ownerCustomerId ?? null, restricted: ticket.routingClassification?.restricted === true };
  },
});

export const setTicketCustomer = staffMutation({ name: "businesses:setTicketCustomer", ...setCustomer });
export const undoTicketCustomer = staffMutation({ name: "businesses:undoTicketCustomer", ...undoCustomer });

/** Run once after the deploy (docs/identity.md). It goes on by itself until every person has their customer, and again does no harm. */
export const backfill = internalJobMutation({
  name: "businesses:backfill", args: {},
  handler: async (ctx): Promise<{ done: boolean }> => {
    if (!await backfillStep(ctx)) return { done: true };
    await ctx.scheduler.runAfter(0, internal.businesses.backfill, {});
    return { done: false };
  },
});
