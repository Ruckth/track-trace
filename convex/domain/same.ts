/**
 * One problem that several Tickets of a Project have. Only staff ever hear of it: no customer query, message, page or
 * report reads these tables or `tickets.sharedId`. A "for all" is many single sends, each through the operation staff
 * use by hand on that Ticket. See docs/shared-problems.md.
 */
import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import { hasCustomer, type LiveActor } from "../authz";
import { sameWhat } from "../same_schema";
import { alike, tellingWords } from "../../shared/answer-match";
import { parseSearch } from "../../shared/search-pieces";
import { isTicketSearchWithinLimits } from "../../shared/ticket-contracts";
import { formatTicketNumber, parseTicketReference } from "../../shared/ticket-numbers";
import { cleanClosing } from "../../shared/ticket-closing";
import { MAX_REPLY_LENGTH } from "../../shared/reply-text";
import { declined, startNeeds } from "../../shared/request";
import { plannable, PLANNED_REASON_LENGTH } from "../../shared/planned-day";
import { SAME_LIMIT, SAME_RECENT_MS, SAME_STUCK_MS, SAME_TITLE, SAME_UNDO_MS } from "../../shared/same";
import { normalizeRequestId } from "../ticket_requests";
import { sendMessage } from "./conversation";
import { businessNames, personNames } from "./businesses";
import { lineMissed, newsChat } from "./line_news";
import { mutationOperation, queryOperation, type MutationAccess } from "./operation";
import { changeStatus, readableTicket } from "./operations";
import { stepSummary } from "./step_summary";
import { updatePlannedFor } from "./planned";
import { requireUsableProject } from "./projects";
import { customerKey, membersOf, recountShared } from "./same_count";
import { ticketByNumber } from "./ticket_search";

type Ticket = Doc<"tickets">;
type Shared = Doc<"sharedProblems">;
type Send = Doc<"sharedSends">;
type Item = Send["items"][number];
type Reader = QueryCtx & { actor: LiveActor };

/** How many open and lately fixed Tickets the search index hands over before they are compared. */
const CANDIDATES = 60;
/** Shared problems whose titles are compared, the latest changed first. */
const GROUPS = 40;
const SUGGESTIONS = 5;
/** "Very much alike": most of each title is in the other. */
const SAME_SHARE = 0.6, SAME_HELD = 8;

const reference = (row: Ticket) => formatTicketNumber(row.ticketNumber, row.projectKey);

async function ticketHere(ctx: Reader | (MutationCtx & { actor: LiveActor }), id: Id<"tickets">) {
  const row = await readableTicket(ctx, ctx.actor, id);
  if (!row) throw new Error("TICKET_UNAVAILABLE");
  await requireUsableProject(ctx, ctx.actor, row.projectId);
  return row;
}

async function sharedHere(ctx: Reader | (MutationCtx & { actor: LiveActor }), id: Id<"sharedProblems">) {
  const shared = await ctx.db.get(id);
  if (!shared) throw new Error("SAME_GONE");
  await requireUsableProject(ctx, ctx.actor, shared.projectId);
  return shared;
}

/** Tickets for no customer are no "0 customers". */
const counted = (customers: number): { customers?: number } => customers ? { customers } : {};

/** What rows and the open Ticket show of its shared problem. One of its own is nothing shared. */
export async function sameMark(ctx: Pick<QueryCtx, "db">, sharedId: Id<"sharedProblems">) {
  const shared = await ctx.db.get(sharedId);
  return shared && { id: shared._id, title: shared.title, tickets: shared.tickets, ...counted(shared.customers) };
}

export const join = mutationOperation({
  args: {
    ticketId: v.id("tickets"),
    with: v.union(v.object({ ticketId: v.id("tickets") }), v.object({ sharedId: v.id("sharedProblems") })),
  },
  handler: async (ctx, args) => {
    const ticket = await ticketHere(ctx, args.ticketId);
    const other = "ticketId" in args.with ? await ticketHere(ctx, args.with.ticketId) : null;
    if (other?._id === ticket._id) throw new Error("INVALID_INPUT");
    const chosen = "sharedId" in args.with ? await sharedHere(ctx, args.with.sharedId) : null;
    const projectId = other?.projectId ?? chosen!.projectId;
    if (projectId !== ticket.projectId) throw new Error("SAME_OTHER_PROJECT");
    // Either of the two may have it already; whoever presses second finds them together.
    const theirs = chosen?._id ?? other!.sharedId;
    if (ticket.sharedId && theirs && ticket.sharedId !== theirs) throw new Error("SAME_ALREADY");
    const adding = [ticket, other].filter((row): row is Ticket => !!row && !row.sharedId);
    let sharedId = theirs ?? ticket.sharedId;
    if (!adding.length) return { sharedId: sharedId!, added: [] as Id<"tickets">[] };
    if (adding.some(row => row.lifecycle !== "active")) throw new Error("TICKET_UNAVAILABLE");
    if (sharedId && (await membersOf(ctx, sharedId)).length + adding.length > SAME_LIMIT) throw new Error("SAME_FULL");
    const now = Date.now();
    // The one that was chosen names it, as a rule the older one.
    sharedId ??= await ctx.db.insert("sharedProblems", {
      projectId, title: (other ?? ticket).title.slice(0, SAME_TITLE), createdAt: now, updatedAt: now, tickets: 0, customers: 0,
    });
    for (const row of adding) await ctx.db.patch(row._id, { sharedId });
    await ctx.db.patch(sharedId, { updatedAt: now });
    await recountShared(ctx, sharedId);
    return { sharedId, added: adding.map(row => row._id) };
  },
});

/** Takes Tickets out. The shared problem stays, so that Undo can put them back. */
export const leave = mutationOperation({
  args: { ticketIds: v.array(v.id("tickets")) },
  handler: async (ctx, { ticketIds }) => {
    const left = new Set<Id<"sharedProblems">>();
    for (const id of ticketIds.slice(0, SAME_LIMIT)) {
      const row = await ticketHere(ctx, id);
      if (!row.sharedId) continue;
      await ctx.db.patch(row._id, { sharedId: undefined });
      left.add(row.sharedId);
    }
    for (const sharedId of left) {
      await recountShared(ctx, sharedId);
      await ctx.db.patch(sharedId, { updatedAt: Date.now() });
    }
    return { sharedIds: [...left] };
  },
});

export const rename = mutationOperation({
  args: { sharedId: v.id("sharedProblems"), title: v.string() },
  handler: async (ctx, args) => {
    const shared = await sharedHere(ctx, args.sharedId), title = args.title.trim();
    if (!title || title.length > SAME_TITLE) throw new Error("INVALID_INPUT");
    await ctx.db.patch(shared._id, { title, updatedAt: Date.now() });
  },
});

type Offer =
  | { kind: "shared"; sharedId: Id<"sharedProblems">; title: string; customers?: number; tickets: number }
  | { kind: "ticket"; ticketId: Id<"tickets">; ref: string; title: string; status: Ticket["status"] };

/** Tickets of the Project that are open, or were fixed lately, and hold some of these words. */
async function candidates(ctx: Reader, ticket: Ticket, text: string) {
  const telling = tellingWords(text).slice(0, 16).join(" ");
  const parsed = parseSearch(telling) ?? parseSearch(text.slice(0, 200));
  if (!parsed) return [];
  const rows = await ctx.db.query("tickets").withSearchIndex("search_pieces", q =>
    q.search("searchPieces", parsed.terms).eq("projectId", ticket.projectId).eq("lifecycle", "active")).take(CANDIDATES);
  const since = Date.now() - SAME_RECENT_MS;
  return rows.filter(row => row._id !== ticket._id && (!ticket.sharedId || row.sharedId !== ticket.sharedId)
    && (row.status !== "done" || (row.doneAt ?? row.updatedAt) >= since));
}

const latestShared = (ctx: Reader, projectId: Id<"projects">) =>
  ctx.db.query("sharedProblems").withIndex("by_project", q => q.eq("projectId", projectId)).order("desc").take(GROUPS);

/** Up to five that look like this Ticket, or hold what staff typed. A person always chooses. */
export const suggest = queryOperation({
  args: { ticketId: v.id("tickets"), search: v.optional(v.string()) },
  handler: async (ctx, args): Promise<Offer[]> => {
    const ticket = await ticketHere(ctx, args.ticketId);
    const typed = args.search?.trim();
    if (typed && !isTicketSearchWithinLimits(typed)) throw new Error("INVALID_INPUT");
    let rows: Ticket[], scoreOf: (title: string, row?: Ticket) => number;
    const groups = await latestShared(ctx, ticket.projectId);
    const ref = typed ? parseTicketReference(typed) : null;
    if (ref) {
      const row = await ticketByNumber(ctx, ref);
      rows = row && row.projectId === ticket.projectId && row.lifecycle === "active" && row._id !== ticket._id ? [row] : [];
      scoreOf = (_, found) => found ? 1 : 0;
    } else if (typed) {
      const parsed = parseSearch(typed);
      if (!parsed) return [];
      rows = await candidates(ctx, ticket, typed);
      // As the search of the list: every word, anywhere in the Ticket.
      scoreOf = (title, row) => parsed.count(row ? row.searchText ?? "" : title.toLowerCase()) === parsed.words ? 1 : 0;
    } else {
      rows = await candidates(ctx, ticket, ticket.title);
      scoreOf = (title) => {
        const { held, either } = alike(ticket.title, title);
        return held >= 4 && either >= 0.5 ? either : 0;
      };
    }
    const found = new Map<string, { offer: Offer; score: number }>();
    const shared = (group: Shared, score: number) => {
      if (group._id === ticket.sharedId || !group.tickets || score <= (found.get(group._id)?.score ?? 0)) return;
      found.set(group._id, { score, offer: { kind: "shared", sharedId: group._id, title: group.title, ...counted(group.customers), tickets: group.tickets } });
    };
    for (const group of groups) if (!ref) shared(group, scoreOf(group.title));
    for (const row of rows) {
      const score = scoreOf(row.title, row);
      if (!score) continue;
      const group = row.sharedId && await ctx.db.get(row.sharedId);
      if (group) shared(group, score);
      // One of another shared problem than this Ticket's could not be added.
      else found.set(row._id, { score, offer: { kind: "ticket", ticketId: row._id, ref: reference(row), title: row.title, status: row.status } });
    }
    return [...found.values()].filter(item => !ticket.sharedId || item.offer.kind === "ticket")
      // A shared problem first among equals, then the closer one.
      .sort((a, b) => b.score - a.score || Number(b.offer.kind === "shared") - Number(a.offer.kind === "shared"))
      .slice(0, SUGGESTIONS).map(item => item.offer);
  },
});

/** For a new Ticket only: one shared problem that it looks very much like. Nothing happens by itself. */
export const hint = queryOperation({
  args: { ticketId: v.id("tickets") },
  handler: async (ctx, { ticketId }) => {
    const ticket = await readableTicket(ctx, ctx.actor, ticketId);
    if (!ticket || ticket.sharedId || ticket.status !== "new" || ticket.lifecycle !== "active") return null;
    if (!(await latestShared(ctx, ticket.projectId)).some(group => group.tickets)) return null;
    let best: { sharedId: Id<"sharedProblems">; share: number } | null = null;
    for (const row of await candidates(ctx, ticket, ticket.title)) {
      if (!row.sharedId) continue;
      const { held, share } = alike(ticket.title, row.title);
      if (held >= SAME_HELD && share >= SAME_SHARE && share > (best?.share ?? 0)) best = { sharedId: row.sharedId, share };
    }
    const mark = best && await sameMark(ctx, best.sharedId);
    return mark && mark.tickets ? mark : null;
  },
});

/** A line that still waits long after it should have gone did not go. This is when that is so, for one that still waits. */
const stuckAt = (send: Send, item: Item) => send.state === "going" && item.state === "waiting" ? (item.againAt ?? send.sendAt) + SAME_STUCK_MS : undefined;
const stuck = (send: Send, item: Item, now: number) => (stuckAt(send, item) ?? Infinity) <= now;
const latestSend = (ctx: Pick<QueryCtx, "db">, sharedId: Id<"sharedProblems">) =>
  ctx.db.query("sharedSends").withIndex("by_shared", q => q.eq("sharedId", sharedId)).order("desc").first();

/** The shared problem's page: its Tickets, how each is reached, and the last "for all". */
export const get = queryOperation({
  args: { sharedId: v.id("sharedProblems") },
  handler: async (ctx, { sharedId }) => {
    const shared = await ctx.db.get(sharedId);
    if (!shared) return null;
    await requireUsableProject(ctx, ctx.actor, shared.projectId);
    const business = businessNames(ctx), person = personNames(ctx);
    const rows = (await membersOf(ctx, sharedId)).filter(row => row.lifecycle !== "purging").sort((a, b) => a.ticketNumber - b.ticketNumber);
    const tickets = await Promise.all(rows.map(async row => {
      const [name, talking] = await Promise.all([
        row.businessId ? business(row.businessId) : person(row.ownerCustomerId),
        row.lifecycle === "active" ? newsChat(ctx, row) : null,
      ]);
      const bot = talking && await ctx.db.get(talking.chat.botId);
      const questions = row.openAsks?.reduce((sum, asked) => sum + asked.questionCount, 0) ?? 0;
      const steps = row.status === "done" ? undefined : await stepSummary(ctx, row, "staff");
      const stepsLeft = steps ? steps.total - steps.done : 0;
      return {
        id: row._id, ref: reference(row), title: row.title, status: row.status, version: row.version,
        archived: row.lifecycle === "archived", restricted: row.routingClassification?.restricted === true,
        hasCustomer: hasCustomer(row), ...(name ? { customer: name } : {}), customerKey: customerKey(row),
        cameBack: row.status !== "done" && (row.cameBack ?? 0) > 0,
        needsPrice: row.status !== "done" && row.status !== "in_progress" && !!startNeeds(row),
        declined: row.status !== "done" && declined(row),
        ...(row.plannedFor === undefined ? {} : { plannedFor: row.plannedFor }),
        ...(questions ? { questions } : {}),
        ...(stepsLeft > 0 ? { stepsLeft } : {}),
        ...(talking ? { line: {
          chatId: talking.chat._id, people: talking.chat.kind === "user" ? 1 : talking.chat.memberCount,
          // What LINE last said of this month, when it did.
          ...(bot?.quota?.limit === undefined ? {} : { botId: bot._id, left: Math.max(0, bot.quota.limit - bot.quota.used) }),
        } } : {}),
      };
    }));
    const send = await latestSend(ctx, sharedId);
    const items = [];
    for (const item of send?.items ?? []) {
      // A Ticket that is deleted has nothing left to show.
      if (!await ctx.db.get(item.ticketId)) continue;
      // The words stand in the Ticket even when LINE did not take them, which a big "for all" can cause itself.
      const missed = item.state === "sent" ? await lineMissed(ctx, item.ticketId, 10, send!.sendAt) : null;
      // Nothing is written when a line gets stuck, so an open page finds out from this time.
      const late = stuckAt(send!, item);
      // eslint-disable-next-line local/no-clock-in-queries -- read only while a line still waits; the page goes on from stuckAt
      const isStuck = late !== undefined && late <= Date.now();
      items.push({ ticketId: item.ticketId, state: item.state, ...(item.why ? { why: item.why } : {}), ...(missed ? { missed } : {}), stuck: isStuck, ...(late === undefined ? {} : { stuckAt: late }) });
    }
    const by = send?.staffId ? (await ctx.db.get(send.staffId))?.name : undefined;
    return {
      id: shared._id, projectId: shared.projectId, title: shared.title, ...counted(shared.customers),
      /** Tickets for no customer, counted apart. */
      unnamed: rows.filter(row => row.lifecycle === "active" && !hasCustomer(row)).length,
      tickets,
      send: send && {
        id: send._id, what: send.what, state: send.state, sendAt: send.sendAt, ...(by ? { by } : {}),
        items,
      },
    };
  },
});

type What = Infer<typeof sameWhat>;
function cleanWhat(what: What): What {
  if (what.kind === "reply") {
    const body = what.body.trim();
    if (!body || body.length > MAX_REPLY_LENGTH) throw new Error("INVALID_INPUT");
    return { kind: "reply", body };
  }
  if (what.kind === "day") {
    if (!plannable(what.day, Date.now())) throw new Error("INVALID_PLANNED_DAY");
    const reason = what.reason?.trim();
    if (reason && reason.length > PLANNED_REASON_LENGTH) throw new Error("PLANNED_REASON_TOO_LONG");
    return { kind: "day", day: what.day, ...(reason ? { reason } : {}) };
  }
  const version = what.fixedIn?.trim();
  const fixed = { kind: "fixed" as const, ...(version ? { fixedIn: version } : {}) };
  if (!what.closing) return fixed;
  // Photos belong to one Ticket, so none go with words for all.
  const { pictures: _pictures, ...closing } = cleanClosing(what.closing);
  return { ...fixed, closing };
}

/** Writes down what goes to whom. Nothing leaves for ten seconds. */
export const send = mutationOperation({
  args: {
    sharedId: v.id("sharedProblems"), requestId: v.string(), what: sameWhat,
    /** The last "for all" the screen showed, so nobody sends over one they have not seen. */
    after: v.optional(v.id("sharedSends")),
    /** The ticked Tickets. `restricted` says that somebody ticked a Restricted one. */
    tickets: v.array(v.object({ id: v.id("tickets"), restricted: v.optional(v.boolean()) })),
  },
  handler: async (ctx, args) => {
    const shared = await sharedHere(ctx, args.sharedId), requestId = normalizeRequestId(args.requestId);
    const earlier = await ctx.db.query("sharedSends").withIndex("by_request", q => q.eq("sharedId", shared._id).eq("requestId", requestId)).first();
    if (earlier) return earlier._id;
    const last = await latestSend(ctx, shared._id), now = Date.now();
    if (last?._id !== args.after) throw new Error("SAME_CHANGED");
    if (last && (last.state === "waiting" || last.items.some(item => last.state === "going" && item.state === "waiting" && !stuck(last, item, now)))) throw new Error("SAME_BUSY");
    const ticked = [...new Map(args.tickets.map(item => [item.id, item])).values()];
    if (!ticked.length || ticked.length > SAME_LIMIT) throw new Error("INVALID_INPUT");
    const what = cleanWhat(args.what);
    const items: Item[] = [];
    for (const { id, restricted } of ticked) {
      const row = await ctx.db.get(id);
      if (!row || row.sharedId !== shared._id) throw new Error("SAME_CHANGED");
      const customer = customerKey(row);
      items.push({ ticketId: id, state: "waiting", restricted: restricted === true, asks: row.openAsks?.map(ask => ask.id) ?? [], ...(customer ? { customer } : {}) });
    }
    const sendAt = now + SAME_UNDO_MS;
    const id = await ctx.db.insert("sharedSends", {
      sharedId: shared._id, what, requestId, sessionId: ctx.session._id, staffId: ctx.actor.staffId, state: "waiting", createdAt: now, sendAt, items,
    });
    await ctx.db.patch(shared._id, { updatedAt: now });
    await ctx.scheduler.runAfter(SAME_UNDO_MS, internal.same.launch, { sendId: id });
    return id;
  },
});

export const undo = mutationOperation({
  args: { sendId: v.id("sharedSends") },
  handler: async (ctx, { sendId }) => {
    const current = await ctx.db.get(sendId);
    if (!current) throw new Error("SAME_GONE");
    await sharedHere(ctx, current.sharedId);
    if (current.state === "going") throw new Error("SAME_SENT");
    await ctx.db.patch(sendId, { state: "undone" });
  },
});

/** One Ticket of the last "for all" once more, after somebody read why it did not go. */
export const retry = mutationOperation({
  args: { sendId: v.id("sharedSends"), ticketId: v.id("tickets") },
  handler: async (ctx, { sendId, ticketId }) => {
    const current = await ctx.db.get(sendId);
    if (!current) throw new Error("SAME_GONE");
    await sharedHere(ctx, current.sharedId);
    if ((await latestSend(ctx, current.sharedId))?._id !== sendId) throw new Error("SAME_CHANGED");
    const now = Date.now(), item = current.items.find(row => row.ticketId === ticketId);
    // Pressed twice, or by two: it is on its way once.
    if (!item || item.state === "sent" || current.state !== "going" || (item.state === "waiting" && !stuck(current, item, now))) return;
    const ticket = await ctx.db.get(ticketId);
    if (!ticket) return;
    const customer = customerKey(ticket);
    await ctx.db.patch(sendId, { items: current.items.map(row => row === item ? {
      ticketId, state: "waiting" as const, sessionId: ctx.session._id, againAt: now,
      // Restricted only if somebody ticked it, or was told that it now is. Otherwise it is refused once, with that reason.
      restricted: item.restricted || item.why === "SAME_RESTRICTED", asks: ticket.openAsks?.map(ask => ask.id) ?? [], ...(customer ? { customer } : {}),
    } : row) });
    await ctx.scheduler.runAfter(0, internal.same.deliver, { sendId });
  },
});

/** Does for one Ticket what staff would do on it by hand. Throws the code that says why it is not done. */
export async function applyItem(ctx: MutationAccess, current: Send, item: Item) {
  const ticket = await ctx.db.get(item.ticketId);
  if (!ticket || ticket.lifecycle !== "active") throw new Error("TICKET_UNAVAILABLE");
  // Asked again as it goes out, for all three alike: closing and a day do not ask this by themselves.
  await ticketHere(ctx, ticket._id);
  if (ticket.sharedId !== current.sharedId) throw new Error("SAME_MOVED");
  if (ticket.routingClassification?.restricted && !item.restricted) throw new Error("SAME_RESTRICTED");
  if (customerKey(ticket) !== item.customer) throw new Error("SAME_CUSTOMER_CHANGED");
  const { what } = current;
  if (what.kind === "reply") {
    if (!hasCustomer(ticket)) throw new Error("SAME_NO_CUSTOMER");
    // A statement, not a question: the Ticket keeps its status.
    await sendMessage.handler(ctx, { id: ticket._id, body: what.body, requestId: `same:${current._id}`, requestReply: false });
  } else if (what.kind === "day") {
    await updatePlannedFor.handler(ctx, { id: ticket._id, plannedFor: what.day, ...(what.reason ? { reason: what.reason } : {}), expectedVersion: ticket.version });
  } else {
    if (ticket.status === "done") throw new Error("TICKET_RESOLVED");
    // The customer said no to this Request: closing it claims no fix, so it is never part of "Fixed for all".
    if (declined(ticket)) throw new Error("SAME_DECLINED");
    // A Request whose price nobody agreed cannot be said to be fixed for them.
    if (ticket.status !== "in_progress" && startNeeds(ticket)) throw new Error("PRICE_NOT_AGREED");
    await changeStatus(ctx, { id: ticket._id, status: "done", expectedVersion: ticket.version, seenAsks: item.asks, ...(what.closing ? { closing: what.closing } : {}), ...(what.fixedIn ? { fixedIn: what.fixedIn } : {}) }, "staff");
  }
}
