/**
 * Problem or Request, and the price steps of a Request. The state stands on the Ticket
 * (`kind`, `quote`), every step is a line in its history, and the customer's yes comes
 * through the question it was asked (domain/asks.ts). See docs/requests.md.
 */
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { actorFields, assertOwnerActor, type LiveActor } from "../authz";
import { ticketKind } from "../quote_schema";
import { projectInDeployment } from "../pilot_access";
import { nextWorkday } from "../../shared/planned-day";
import { requireCurrentVersion } from "../../shared/ticket-state";
import { cleanPrice, oneLineOf, samePrice, priceHolds } from "../../shared/request";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { ASK_LIMITS } from "../../shared/customer-asks";
import { askPrice, reopenPrice, takeBackPrice, type StaffWrite } from "./asks";
import { mutationOperation, queryOperation } from "./operation";
import { requireWritableTicket } from "./operations";
import { routingStaffReader } from "./routing_identity";
import { notifyStaffNudge } from "./staff_inbox";
import { applyTicketChange } from "./tickets";

type Ticket = Doc<"tickets">;
type Quote = NonNullable<Ticket["quote"]>;
type Write = MutationCtx & { actor: LiveActor; session: Doc<"sessionAdmissions"> };

const current = async (ctx: MutationCtx, id: Id<"tickets">) => (await ctx.db.get(id))!;

/** The Ticket a step is taken on, as the caller read it. */
async function stepOn(ctx: Write, id: Id<"tickets">, expectedVersion: number) {
  const doc = await requireWritableTicket(ctx, ctx.actor, id);
  requireCurrentVersion(doc, expectedVersion);
  return doc;
}

async function openRequest(ctx: Write, id: Id<"tickets">, expectedVersion: number) {
  const doc = await stepOn(ctx, id, expectedVersion);
  if (doc.kind !== "request") throw new Error("NOT_A_REQUEST");
  if (doc.status === "done") throw new Error("TICKET_RESOLVED");
  return doc;
}

const staffId = (ctx: Write) => {
  if (ctx.actor.role !== "staff" || !ctx.actor.staffId) throw new Error("STAFF_ONLY");
  return ctx.actor.staffId;
};

/** One line of history, from the Ticket as the step found it to the steps as they are now. Questions asked on the way changed only its status. */
async function record(ctx: Write, before: Ticket, changes: Pick<Ticket, "quote"> & Partial<Pick<Ticket, "kind">>, action: "kind_changed" | "kind_undone" | "quote_changed" | "quote_undone", sourceEventId?: Id<"ticketEvents">) {
  const doc = await current(ctx, before._id);
  return await applyTicketChange(ctx, {
    doc: { ...doc, kind: before.kind, quote: before.quote }, expectedVersion: doc.version, changes, action,
    author: { sessionId: ctx.session._id, ...actorFields(ctx.actor) }, now: Date.now(), ...(sourceEventId ? { sourceEventId } : {}),
  });
}

/** Its own person can be asked while they still belong to the Ticket's customer. */
async function askable(ctx: QueryCtx, doc: Ticket) {
  const person = doc.ownerCustomerId && await ctx.db.get(doc.ownerCustomerId);
  return !!person && person.status === "active" && person.businessId === doc.businessId && doc.status !== "done"
    && (doc.openAsks?.length ?? 0) < ASK_LIMITS.openPerTicket;
}

/** An Owner said OK: the customer is asked at once where there is somebody to ask. */
async function sendTo(ctx: StaffWrite, id: Id<"tickets">, quote: Quote) {
  if (!await askable(ctx, await current(ctx, id))) return quote;
  return { ...quote, askId: await askPrice(ctx, id, quote.price!, quote.price!.at) };
}

export const setKind = mutationOperation({
  args: { id: v.id("tickets"), kind: ticketKind, expectedVersion: v.number() },
  handler: async (ctx, args) => {
    const doc = await stepOn(ctx, args.id, args.expectedVersion);
    if (doc.kind === args.kind) return { eventId: null, version: doc.version };
    // The start block would otherwise be one tap from gone. Before a price is written anybody corrects a wrong choice.
    if (args.kind === "problem" && priceHolds(doc)) assertOwnerActor(ctx.actor);
    let { quote } = doc;
    // A problem asks no price. The written one stays, for a change back.
    if (args.kind === "problem" && quote?.askId) {
      await takeBackPrice(ctx, doc._id, quote.askId);
      const { askId: _ask, ...rest } = quote;
      quote = rest;
    }
    return await record(ctx, doc, { kind: args.kind, quote }, "kind_changed");
  },
});

export const write = mutationOperation({
  args: {
    id: v.id("tickets"), baht: v.number(), days: v.number(), gets: v.string(), expectedVersion: v.number(),
    /** An Owner who writes the price in the app says OK with it. Agents never send this. */
    ok: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const by = staffId(ctx);
    if (args.ok) assertOwnerActor(ctx.actor);
    const doc = await openRequest(ctx, args.id, args.expectedVersion);
    const price = cleanPrice(args), old = doc.quote;
    if (old?.price && samePrice(old.price, price) && !old.change && (!args.ok || old.ok)) return { eventId: null, version: doc.version };
    // A changed price needs both again.
    if (old?.askId) await takeBackPrice(ctx, doc._id, old.askId);
    const now = Date.now();
    let quote: Quote = { price: { ...price, at: now, by } };
    if (args.ok) quote = await sendTo(ctx, doc._id, { ...quote, ok: { at: now, by } });
    const changed = await record(ctx, doc, { quote }, "quote_changed");
    if (!args.ok) await notifyStaffNudge(ctx, await current(ctx, doc._id), "price_ok");
    return changed;
  },
});

/** The Owner's OK. The same call sends a price that had nobody to ask when the OK was given. */
export const ok = mutationOperation({
  args: { id: v.id("tickets"), expectedVersion: v.number() },
  handler: async (ctx, args) => {
    assertOwnerActor(ctx.actor);
    const by = staffId(ctx);
    const doc = await openRequest(ctx, args.id, args.expectedVersion), old = doc.quote;
    if (!old?.price) throw new Error("PRICE_MISSING");
    if (old.ok && old.askId) return { eventId: null, version: doc.version };
    const { change: _change, ...rest } = old;
    const quote = await sendTo(ctx, doc._id, { ...rest, ok: old.ok ?? { at: Date.now(), by } });
    if (old.ok && !quote.askId) throw new Error("PRICE_NEEDS_PERSON");
    return await record(ctx, doc, { quote }, "quote_changed");
  },
});

/** Staff send the question once there is somebody to ask, or again after it was withdrawn. */
export const send = mutationOperation({
  args: { id: v.id("tickets"), expectedVersion: v.number() },
  handler: async (ctx, args) => {
    staffId(ctx);
    const doc = await openRequest(ctx, args.id, args.expectedVersion), old = doc.quote;
    if (!old?.price || !old.ok) throw new Error("PRICE_NOT_APPROVED");
    const asked = old.askId && await ctx.db.get(old.askId);
    if (asked && (asked.state === "open" || asked.state === "answered") && asked.lockedAt === undefined) return { eventId: null, version: doc.version };
    const { askId: _ask, ...rest } = old;
    const quote = await sendTo(ctx, doc._id, rest);
    if (!quote.askId) throw new Error("PRICE_NEEDS_PERSON");
    return await record(ctx, doc, { quote }, "quote_changed");
  },
});

/** An Owner asks for another price, in one line. */
export const change = mutationOperation({
  args: { id: v.id("tickets"), line: v.string(), expectedVersion: v.number() },
  handler: async (ctx, args) => {
    assertOwnerActor(ctx.actor);
    const by = staffId(ctx);
    const doc = await openRequest(ctx, args.id, args.expectedVersion), old = doc.quote;
    if (!old?.price || old.ok) throw new Error("PRICE_MISSING");
    const changed = await record(ctx, doc, { quote: { ...old, change: { at: Date.now(), by, line: oneLineOf(args.line) } } }, "quote_changed");
    if (old.price.by !== by) await notifyStaffNudge(ctx, await current(ctx, doc._id), "price_change");
    return changed;
  },
});

/** An Owner lets work start without the marks, and says why. */
export const goOn = mutationOperation({
  args: { id: v.id("tickets"), reason: v.string(), expectedVersion: v.number() },
  handler: async (ctx, args) => {
    assertOwnerActor(ctx.actor);
    const by = staffId(ctx);
    const doc = await openRequest(ctx, args.id, args.expectedVersion);
    const without = { at: Date.now(), by, reason: oneLineOf(args.reason) };
    let quote: Quote = { ...doc.quote, without };
    // Nothing is left to ask.
    if (quote.askId && !quote.yes) {
      await takeBackPrice(ctx, doc._id, quote.askId);
      const { askId: _ask, ...rest } = quote;
      quote = rest;
    }
    return await record(ctx, doc, { quote }, "quote_changed");
  },
});

export const undo = mutationOperation({
  args: { eventId: v.id("ticketEvents"), expectedVersion: v.number() },
  handler: async (ctx, args) => {
    staffId(ctx);
    const event = await ctx.db.get(args.eventId);
    if (!event || (event.action !== "quote_changed" && event.action !== "kind_changed") || event.actorRole !== "staff" || !event.before || !event.after) {
      throw new Error("PRICE_UNDO_UNAVAILABLE");
    }
    const doc = await stepOn(ctx, event.ticketId, args.expectedVersion);
    const { before, after } = event;
    // Anything done to these steps since stays, the customer's yes above all.
    if (doc.kind !== after.kind || JSON.stringify(doc.quote) !== JSON.stringify(after.quote) || doc.status === "done") throw new Error("PRICE_UNDO_UNAVAILABLE");
    // What only an Owner can give, only an Owner takes back.
    if ((after.quote?.ok && !before.quote?.ok) || (after.quote?.change && !before.quote?.change) || (after.quote?.without && !before.quote?.without)) assertOwnerActor(ctx.actor);
    if (after.quote?.askId && after.quote.askId !== before.quote?.askId) await takeBackPrice(ctx, doc._id, after.quote.askId);
    let quote = before.quote;
    if (quote?.askId && quote.askId !== after.quote?.askId && !await reopenPrice(ctx, doc._id, quote.askId, event.createdAt)) {
      const { askId: _ask, ...rest } = quote;
      quote = rest;
    }
    const { version } = await record(ctx, doc, { kind: before.kind, quote }, event.action === "kind_changed" ? "kind_undone" : "quote_undone", event._id);
    return { version };
  },
});

/** The price steps of one Request, with names, for staff. */
export const forTicket = queryOperation({
  args: { ticketId: v.id("tickets"), /** The reader's day, for the day to offer. */ today: v.number() },
  handler: async (ctx, args) => {
    const doc = await ctx.db.get(args.ticketId);
    if (!doc || doc.lifecycle === "purging" || !await projectInDeployment(ctx, doc.projectId)) return null;
    const staff = routingStaffReader(ctx), quote = doc.quote;
    const name = async (id: string | undefined) => id ? (await staff(id))?.name : undefined;
    const [writer, approver, changer, skipper, person, ask] = await Promise.all([
      name(quote?.price?.by), name(quote?.ok?.by), name(quote?.change?.by), name(quote?.without?.by),
      doc.ownerCustomerId ? ctx.db.get(doc.ownerCustomerId) : null, quote?.askId ? ctx.db.get(quote.askId) : null,
    ]);
    let offeredDay: number | undefined;
    if (quote?.price && quote.yes && doc.status !== "done" && doc.plannedFor === undefined) {
      offeredDay = args.today;
      for (let left = quote.price.days; left > 0; left--) offeredDay = nextWorkday(offeredDay);
    }
    return {
      offeredDay, quote, person: person?.displayName,
      // Whether an Owner's OK asks the customer at once, so the button can say so.
      asksAtOnce: await askable(ctx, doc),
      names: { writer, approver, changer, skipper },
      // Withdrawn under Questions, or with the Ticket resolved: it can be sent again.
      asked: ask?.state === "open" ? "open" as const : ask?.state === "answered" ? "answered" as const : undefined,
    };
  },
});

const WAITING = 100;

/** The Requests whose price waits for an Owner, the longest first. */
export const waiting = queryOperation({
  args: {},
  handler: async ctx => {
    const rows = await ctx.db.query("tickets").withIndex("by_ok_waits", q => q.eq("lifecycle", "active").gt("okWaits", 0)).take(WAITING);
    const staff = routingStaffReader(ctx);
    const found = await Promise.all(rows.map(async row => {
      const project = await ctx.db.get(row.projectId);
      if (!project || project.archivedAt !== undefined || !await projectInDeployment(ctx, row.projectId)) return null;
      const { baht, days, gets, by } = row.quote!.price!;
      return { id: row._id, projectKey: row.projectKey, ref: formatTicketNumber(row.ticketNumber, row.projectKey), title: row.title, baht, days, gets, writer: (await staff(by))?.name };
    }));
    return found.filter(row => row !== null);
  },
});
