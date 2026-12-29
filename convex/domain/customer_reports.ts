/**
 * The monthly report: on the first workday of a month one draft for each customer
 * and Project with something fixed in the month before. Staff send it, the
 * customer reads it in the app, and their LINE chats get one line about it.
 */
import { getDocumentSize } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import {
  defaultLines, middle, monthName, monthStart, nextMonth, previousMonth, firstWorkday, usualTime,
  REPORT_FIXED_LIST, REPORT_OPEN_LIST, REPORT_UNDO_MS,
} from "../../shared/customer-report";
import { awakeAt, lineTexts, reportMessage } from "../../shared/line-messages";
import { addDays, bangkokDay, bangkokHour } from "../../shared/planned-day";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { belongsTo } from "../authz";
import { peopleInProject } from "./businesses";
import { closingLines } from "./closings";
import { versionOfClose } from "./versions";
import { queueDelivery } from "./line_compose";
import { chatBelongs } from "./line_news";
import { noticeChats } from "./line_notices";
import { pageFrames } from "./page_files";
import { activeProjects } from "./projects";
import { notifyProjectNudge } from "./staff_inbox";

type Reader = Pick<QueryCtx, "db">;
type Ticket = Doc<"tickets">;
type Report = Doc<"customerReports">;

/** One customer's Tickets in one Project are read newest first, up to here. */
const TICKETS = 1_000;
/** Or up to here when they are very long: one transaction reads 16 MiB, and the changes need room too. */
const TICKET_BYTES = 8 * 1024 * 1024;
/** How far back a Ticket's changes are read, newest first, to tell how it stood. */
const CHANGES = 1_000;
const MEMBERS_PAGE = 100;
/** Drafts that one transaction of Send all holds (each reads up to 300 Tickets), and rows that one Undo takes back. */
const HOLD = 10, PRESS = 1_000;

/** Whose report it is: a customer's, or until the backfill has reached somebody, one person's. */
export type Whose = Pick<Report, "businessId" | "customerId">;
const asOwned = ({ businessId, customerId }: Whose) => ({ businessId, ownerCustomerId: customerId });

export function reportsOf(ctx: Reader, { businessId, customerId }: Whose, projectId: Id<"projects">, month?: number) {
  const reports = ctx.db.query("customerReports");
  return businessId !== undefined
    ? reports.withIndex("by_business_month", q => { const own = q.eq("businessId", businessId).eq("projectId", projectId); return month === undefined ? own : own.eq("month", month); })
    : reports.withIndex("by_customer_month", q => { const own = q.eq("customerId", customerId).eq("projectId", projectId); return month === undefined ? own : own.eq("month", month); });
}

/** Whether somebody could read it: an active person of the customer in the Project. */
async function hasReaders(ctx: Reader, projectId: Id<"projects">, { businessId, customerId }: Whose) {
  if (businessId !== undefined) return (await peopleInProject(ctx, projectId, businessId)).length > 0;
  return !!customerId && (await ctx.db.get(customerId))?.status === "active"
    && await ctx.db.query("projectMembers").withIndex("by_project", q => q.eq("projectId", projectId).eq("customerId", customerId)).unique() !== null;
}

/**
 * The change that gave the Ticket the status it had at `time`, however many other
 * changes came after it. A change that was taken back is not one. It reads from
 * the newest and stops there; `undefined` when that is further back than it reads.
 */
async function standingAt(ctx: Reader, ticketId: Id<"tickets">, time: number) {
  const undone = new Set<Id<"ticketEvents">>();
  let read = 0;
  for await (const event of ctx.db.query("ticketEvents").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).order("desc")) {
    if (event.action.endsWith("_undone")) {
      if (event.sourceEventId) undone.add(event.sourceEventId);
    } else if (!undone.has(event._id) && event.createdAt < time && event.after && event.before?.status !== event.after.status) return event;
    if (++read === CHANGES) return undefined;
  }
}

/**
 * How things stood at the end of the month's last day, so that it reads the same
 * on any later day. Fixed: resolved then, by a close within the month. Open: not
 * resolved then. Restricted and archived Tickets are in neither.
 */
export async function factsOf(ctx: Reader, projectId: Id<"projects">, { businessId, customerId }: Whose, month: number) {
  const end = nextMonth(month), today = bangkokDay(Date.now()), all = ctx.db.query("tickets");
  const theirs = businessId !== undefined
    ? all.withIndex("by_business_project", q => q.eq("businessId", businessId).eq("projectId", projectId).eq("lifecycle", "active"))
    : all.withIndex("by_owner_project", q => q.eq("ownerCustomerId", customerId).eq("projectId", projectId).eq("lifecycle", "active"));
  const tickets: Ticket[] = [];
  let bytes = 0;
  for await (const ticket of theirs.order("desc")) {
    bytes += getDocumentSize(ticket);
    if (tickets.push(ticket) === TICKETS || bytes >= TICKET_BYTES) break;
  }
  const fixedList: Report["fixedList"] = [], openList: Report["openList"] = [], took: number[] = [];
  for (const ticket of tickets.reverse()) {
    // What was closed before the month began, and has not changed since, is neither.
    if (ticket.routingClassification?.restricted === true || ticket.createdAt >= end || (ticket.status === "done" && ticket.updatedAt < month)) continue;
    // One that is not resolved and has not changed since the month ended was open then.
    const stood = ticket.status !== "done" && ticket.updatedAt < end ? null : await standingAt(ctx, ticket._id, end);
    if (stood === undefined) continue;
    const issue = { ticketId: ticket._id, reference: formatTicketNumber(ticket.ticketNumber, ticket.projectKey), title: ticket.title };
    if (stood?.after?.status !== "done") {
      // A day that has passed is no plan.
      const planned = ticket.status !== "done" && ticket.plannedFor !== undefined && ticket.plannedFor >= today;
      openList.push({ ...issue, ...(planned ? { plannedFor: ticket.plannedFor } : {}) });
    // A Request the customer said no to was not fixed.
    // A Request the customer said no to was not fixed.
    } else if (stood.createdAt >= month && !(ticket.kind === "request" && ticket.quote?.no)) {
      const lines = await closingLines(ctx, ticket._id, stood._id), version = await versionOfClose(ctx, ticket._id, stood._id);
      fixedList.push({ ...issue, at: stood.createdAt, ...(lines ? { line: lines.changed } : {}), ...(version ? { version } : {}) });
      took.push(stood.createdAt - ticket.createdAt);
    }
  }
  fixedList.sort((a, b) => a.at - b.at);
  const usualFixMs = middle(took);
  return {
    fixed: fixedList.length, open: openList.length, ...(usualFixMs === undefined ? {} : { usualFixMs }),
    fixedList: fixedList.slice(0, REPORT_FIXED_LIST), openList: openList.slice(0, REPORT_OPEN_LIST),
  };
}

export const restricted = (ticket: Ticket) => ticket.routingClassification?.restricted === true;
const hidden = (ticket: Ticket) => restricted(ticket) || ticket.lifecycle !== "active";

/** The listed lines whose Ticket may still be shown, by the rule `hide`. */
export async function shownLines<Issue extends { ticketId: Id<"tickets"> }>(ctx: Reader, issues: Issue[], hide: (ticket: Ticket) => boolean) {
  const tickets = await Promise.all(issues.map(issue => ctx.db.get(issue.ticketId)));
  return issues.filter((_, index) => tickets[index] && !hide(tickets[index]));
}

/** A Ticket that went to another customer since is none of this one's. */
export const elsewhere = ({ businessId, customerId }: Whose) => (ticket: Ticket) => !belongsTo({ businessId, customerId }, ticket);
const mayNotShow = (report: Whose) => (ticket: Ticket) => hidden(ticket) || elsewhere(report)(ticket);

/** Whether a Ticket it lists was restricted, archived or given to another customer after the draft was made. */
async function listsHidden(ctx: Reader, report: Report) {
  const issues = [...report.fixedList, ...report.openList];
  return (await shownLines(ctx, issues, mayNotShow(report))).length < issues.length;
}

/** Writes the draft unless there is one, or nothing was fixed. The first one of a month puts a line in the staff inbox. */
export async function draftReport(ctx: MutationCtx, projectId: Id<"projects">, asked: Whose, month: number) {
  const businessId = asked.businessId ?? (asked.customerId && (await ctx.db.get(asked.customerId))?.businessId);
  const whose: Whose = businessId === undefined ? { customerId: asked.customerId } : { businessId };
  if (await reportsOf(ctx, whose, projectId, month).first() || !await hasReaders(ctx, projectId, whose)) return;
  const facts = await factsOf(ctx, projectId, whose, month);
  if (!facts.fixed) return;
  await ctx.db.insert("customerReports", { projectId, ...whose, month, ...facts, lines: defaultLines(month, facts), state: "draft" });
  const told = await ctx.db.query("staffInbox").withIndex("by_report", q => q.eq("projectId", projectId).eq("reportMonth", month)).first();
  if (!told) await notifyProjectNudge(ctx, projectId, { kind: "reports_ready", reportMonth: month });
}

/** A draft that is not sent, made again from the Tickets as they are now. Returns whether it is still one. */
export async function remakeReport(ctx: MutationCtx, report: Report) {
  const facts = await factsOf(ctx, report.projectId, report, report.month);
  if (!facts.fixed) {
    await ctx.db.delete(report._id);
    return false;
  }
  await ctx.db.patch(report._id, { usualFixMs: undefined, ...facts, lines: defaultLines(report.month, facts), state: "draft", blocked: undefined });
  return true;
}

/**
 * From 9:00 in Bangkok, on the first workday of a month and on each day after it
 * up to the 7th, so that a run that was missed is made up. A draft that exists is
 * left as it is.
 */
export async function writeMonth(ctx: MutationCtx, now: number) {
  const current = monthStart(now), today = bangkokDay(now);
  if (today < firstWorkday(current) || today > addDays(current, 6) || bangkokHour(now) < 9) return;
  for (const project of await activeProjects(ctx)) {
    await ctx.scheduler.runAfter(0, internal.customer_reports.members, { projectId: project._id, month: previousMonth(current), cursor: null });
  }
}

/** Each customer is read in a mutation of their own, so one that fails holds nobody up. */
export async function draftMembers(ctx: MutationCtx, projectId: Id<"projects">, month: number, cursor: string | null) {
  const page = await ctx.db.query("projectMembers").withIndex("by_project", q => q.eq("projectId", projectId)).paginate({ cursor, numItems: MEMBERS_PAGE });
  const people = await Promise.all(page.page.map(({ customerId }) => ctx.db.get(customerId)));
  // Colleagues share one. On two pages, whichever comes second finds the draft.
  const businesses = new Set(people.flatMap(person => person?.businessId ?? []));
  for (const businessId of businesses) await ctx.scheduler.runAfter(0, internal.customer_reports.draft, { projectId, businessId, month });
  for (const person of people) if (person && person.businessId === undefined) await ctx.scheduler.runAfter(0, internal.customer_reports.draft, { projectId, customerId: person._id, month });
  if (!page.isDone) await ctx.scheduler.runAfter(0, internal.customer_reports.members, { projectId, month, cursor: page.continueCursor });
}

/** One press on Send. What it holds goes together, and can be taken back together. */
export type Press = { press: string; sendAt: number; staffId: Id<"staff"> };
export const newPress = (staffId: Id<"staff">): Press => ({ press: crypto.randomUUID(), sendAt: Date.now() + REPORT_UNDO_MS, staffId });

/** Sends this draft after the time in which it can be taken back, unless it lists what may no longer be shown. */
export async function holdReport(ctx: MutationCtx, report: Report, { press, sendAt, staffId }: Press) {
  if (await listsHidden(ctx, report)) {
    await ctx.db.patch(report._id, { blocked: true });
    return false;
  }
  await ctx.db.patch(report._id, { state: "ready", sendAt, press, sentBy: staffId, blocked: undefined });
  await ctx.scheduler.runAfter(Math.max(0, sendAt - Date.now()), internal.customer_reports.release, { reportId: report._id, press });
  return true;
}

/** Holds every draft of a month, a batch in each transaction. `after` and `held` say how far an earlier batch came. */
export async function holdMonth(ctx: MutationCtx, projectId: Id<"projects">, month: number, by: Press, after = 0, held = 0) {
  // Undo came between two batches: nothing of this press is held or sent any more.
  if (held && !await ctx.db.query("customerReports").withIndex("by_press", q => q.eq("press", by.press)).first()) return;
  const drafts = await ctx.db.query("customerReports").withIndex("by_project_month",
    q => q.eq("projectId", projectId).eq("month", month).eq("state", "draft").gt("_creationTime", after)).take(HOLD);
  for (const report of drafts) held += Number(await holdReport(ctx, report, by));
  if (drafts.length === HOLD) await ctx.scheduler.runAfter(0, internal.customer_reports.holdRest, { projectId, month, ...by, after: drafts.at(-1)!._creationTime, held });
}

/** What still waits of one press. */
export async function waitingOf(ctx: Reader, press: string) {
  const rows = await ctx.db.query("customerReports").withIndex("by_press", q => q.eq("press", press)).take(PRESS);
  return rows.filter(row => row.state === "ready");
}

/** The time to take it back has passed: the customer can read it. */
export async function releaseReport(ctx: MutationCtx, reportId: Id<"customerReports">, press: string) {
  const report = await ctx.db.get(reportId);
  if (report?.state !== "ready" || report.press !== press) return;
  // A Ticket may have been restricted or archived in these seconds.
  if (await listsHidden(ctx, report)) {
    await ctx.db.patch(reportId, { state: "draft", blocked: true, press: undefined, sendAt: undefined, sentBy: undefined });
    return;
  }
  const now = Date.now(), tellAt = awakeAt(now);
  await ctx.db.patch(reportId, { state: "sent", sendAt: undefined, sentAt: now, tellAt });
  await ctx.scheduler.runAfter(tellAt - now, internal.customer_reports.tell, { reportId, tellAt });
}

/** The customer's chats that news may reach now. */
export async function reportChats(ctx: Reader, projectId: Id<"projects">) {
  const chats = await noticeChats(ctx, projectId);
  return (whose: Whose) => chats.filter(({ chat }) => chatBelongs(chat, asOwned(whose)));
}

/** One line in each of them: that it is ready, three numbers and a way to open it. */
export async function tellReport(ctx: MutationCtx, reportId: Id<"customerReports">, tellAt: number) {
  const report = await ctx.db.get(reportId);
  if (report?.tellAt !== tellAt) return;
  await ctx.db.patch(reportId, { tellAt: undefined });
  const { projectId, month, fixedList, openList, usualFixMs } = report;
  if (!await hasReaders(ctx, projectId, report)) return;
  // A chat counts no restricted or archived Ticket, also one that became so while the line waited.
  const fixed = report.fixed - fixedList.length + (await shownLines(ctx, fixedList, mayNotShow(report))).length;
  const open = report.open - openList.length + (await shownLines(ctx, openList, mayNotShow(report))).length;
  if (!fixed) return;
  const [app] = pageFrames();
  for (const talking of (await reportChats(ctx, projectId))(report)) {
    const { locale } = talking.bot;
    // A page without a Ticket is a monthly report.
    const link = app && `${app}/customer?${new URLSearchParams({ project: talking.project.key, page: reportId })}`;
    await queueDelivery(ctx, talking, { ticketIds: [], reportId, messages: [reportMessage(lineTexts[locale], {
      month: monthName(month, locale), fixed, open, usual: usualTime(usualFixMs ?? 0, locale),
    }, link)] });
  }
}

/** Before a send or a retry: the chat may have been given to somebody else while the line waited. */
export async function notTheirs(ctx: Reader, { reportId }: Doc<"lineDeliveries">, chat: Doc<"lineChats"> | undefined) {
  if (reportId === undefined) return false;
  const report = await ctx.db.get(reportId);
  return !report || !chat || !chatBelongs(chat, asOwned(report));
}

/** Staff see on the row that LINE refused the line about it for good. */
export async function noteReport(ctx: MutationCtx, { reportId }: Doc<"lineDeliveries">, state: Doc<"lineDeliveries">["state"]) {
  if (reportId && (state === "rejected" || state === "limited") && await ctx.db.get(reportId)) await ctx.db.patch(reportId, { refused: true });
}

/** A Ticket that is deleted takes its line with it. The numbers stay as they were. */
export async function forgetInReports(ctx: MutationCtx, ticket: Ticket) {
  const { _id, projectId } = ticket;
  // Reports of whoever had it before still hold its line, though nobody is shown it there.
  const moves = await ctx.db.query("ticketEvents").withIndex("by_ticket", q => q.eq("ticketId", _id))
    .filter(q => q.or(q.eq(q.field("action"), "customer_changed"), q.eq(q.field("action"), "customer_undone"))).take(100);
  const had = [ticket, ...moves.flatMap(event => event.before ?? [])];
  const whose: Whose[] = [
    ...[...new Set(had.flatMap(row => row.businessId ?? []))].map(businessId => ({ businessId })),
    ...[...new Set(had.flatMap(row => row.ownerCustomerId ?? []))].map(customerId => ({ customerId })),
  ];
  for (const who of whose) for (const report of await reportsOf(ctx, who, projectId).take(240)) {
    const fixedList = report.fixedList.filter(issue => issue.ticketId !== _id), openList = report.openList.filter(issue => issue.ticketId !== _id);
    if (fixedList.length < report.fixedList.length || openList.length < report.openList.length) await ctx.db.patch(report._id, { fixedList, openList });
  }
}
