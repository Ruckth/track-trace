/**
 * The monthly report: on the first workday of a month one draft for each customer
 * and Project with something fixed in the month before. Staff send it, the
 * customer reads it in the app, and their LINE chats get one line about it.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import {
  defaultLines, middle, monthName, monthStart, nextMonth, previousMonth, firstWorkday, usualTime,
  REPORT_FIXED_LIST, REPORT_OPEN_LIST, REPORT_UNDO_MS,
} from "../../shared/customer-report";
import { awakeAt, lineTexts, reportMessage } from "../../shared/line-messages";
import { bangkokDay, bangkokHour } from "../../shared/planned-day";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { lastClose } from "./closings";
import { queueDelivery } from "./line_compose";
import { noticeChats } from "./line_notices";
import { pageFrames } from "./page_files";
import { activeProjects } from "./projects";
import { notifyProjectNudge } from "./staff_inbox";

type Reader = Pick<QueryCtx, "db">;
type Ticket = Doc<"tickets">;
type Report = Doc<"customerReports">;

/** One customer's Tickets in one Project are read newest first, up to here. */
const TICKETS = 1_000;
const MEMBERS_PAGE = 100;

export const reportOf = (ctx: Reader, customerId: Id<"customers">, projectId: Id<"projects">, month: number) =>
  ctx.db.query("customerReports").withIndex("by_customer_month",
    q => q.eq("customerId", customerId).eq("projectId", projectId).eq("month", month)).unique();

const member = (ctx: Reader, projectId: Id<"projects">, customerId: Id<"customers">) =>
  ctx.db.query("projectMembers").withIndex("by_project", q => q.eq("projectId", projectId).eq("customerId", customerId)).unique();

/** How the Ticket stood at `time`. A change that was taken back is not one. */
async function statusAt(ctx: Reader, ticket: Ticket, time: number) {
  if (ticket.updatedAt < time) return ticket.status;
  const events = (await ctx.db.query("ticketEvents").withIndex("by_ticket", q => q.eq("ticketId", ticket._id)).order("desc").take(200)).reverse();
  const undone = new Set(events.flatMap(event => event.action.endsWith("_undone") && event.sourceEventId ? [event.sourceEventId] : []));
  const moves = events.flatMap(({ _id, action, before, after, createdAt }) =>
    !undone.has(_id) && !action.endsWith("_undone") && before && after && before.status !== after.status
      ? [{ from: before.status, to: after.status, at: createdAt }] : []);
  return moves.filter(move => move.at < time).at(-1)?.to ?? moves[0]?.from ?? ticket.status;
}

/**
 * Fixed: closed in the month and still closed. Open: open at the end of its last
 * day. Restricted and archived Tickets are in neither.
 */
export async function factsOf(ctx: Reader, projectId: Id<"projects">, customerId: Id<"customers">, month: number) {
  const end = nextMonth(month), today = bangkokDay(Date.now());
  const tickets = await ctx.db.query("tickets").withIndex("by_owner_project",
    q => q.eq("ownerCustomerId", customerId).eq("projectId", projectId).eq("lifecycle", "active")).order("desc").take(TICKETS);
  const fixedList: Report["fixedList"] = [], openList: Report["openList"] = [], took: number[] = [];
  for (const ticket of tickets.reverse()) {
    // What was closed before the month began, and has not changed since, is neither.
    if (ticket.routingClassification?.restricted === true || ticket.createdAt >= end || (ticket.status === "done" && ticket.updatedAt < month)) continue;
    const issue = { ticketId: ticket._id, reference: formatTicketNumber(ticket.ticketNumber, ticket.projectKey), title: ticket.title };
    const close = ticket.status === "done" ? await lastClose(ctx, ticket._id) : undefined;
    if (close && close.at >= month && close.at < end) {
      fixedList.push({ ...issue, at: close.at, ...(close.lines ? { line: close.lines.changed } : {}) });
      took.push(close.at - ticket.createdAt);
    } else if (await statusAt(ctx, ticket, end) !== "done") {
      // A day that has passed is no plan.
      const planned = ticket.status !== "done" && ticket.plannedFor !== undefined && ticket.plannedFor >= today;
      openList.push({ ...issue, ...(planned ? { plannedFor: ticket.plannedFor } : {}) });
    }
  }
  fixedList.sort((a, b) => a.at - b.at);
  const usualFixMs = middle(took);
  return {
    fixed: fixedList.length, open: openList.length, ...(usualFixMs === undefined ? {} : { usualFixMs }),
    fixedList: fixedList.slice(0, REPORT_FIXED_LIST), openList: openList.slice(0, REPORT_OPEN_LIST),
  };
}

/** Writes the draft unless there is one, or nothing was fixed. The first one of a month puts a line in the staff inbox. */
export async function draftReport(ctx: MutationCtx, projectId: Id<"projects">, customerId: Id<"customers">, month: number) {
  if (await reportOf(ctx, customerId, projectId, month)) return;
  if ((await ctx.db.get(customerId))?.status !== "active" || !await member(ctx, projectId, customerId)) return;
  const facts = await factsOf(ctx, projectId, customerId, month);
  if (!facts.fixed) return;
  await ctx.db.insert("customerReports", { projectId, customerId, month, ...facts, lines: defaultLines(month, facts), state: "draft" });
  const told = await ctx.db.query("staffInbox").withIndex("by_report", q => q.eq("projectId", projectId).eq("reportMonth", month)).first();
  if (!told) await notifyProjectNudge(ctx, projectId, { kind: "reports_ready", reportMonth: month });
}

/** A draft that is not sent, made again from the Tickets as they are now. Returns whether it is still one. */
export async function remakeReport(ctx: MutationCtx, report: Report) {
  const facts = await factsOf(ctx, report.projectId, report.customerId, report.month);
  if (!facts.fixed) {
    await ctx.db.delete(report._id);
    return false;
  }
  await ctx.db.patch(report._id, { usualFixMs: undefined, ...facts, lines: defaultLines(report.month, facts), state: "draft" });
  return true;
}

/** From 9:00 in Bangkok on the first workday of a month. Writing a draft twice changes nothing, so every hour of that day may try. */
export async function writeMonth(ctx: MutationCtx, now: number) {
  const current = monthStart(now);
  if (bangkokDay(now) !== firstWorkday(current) || bangkokHour(now) < 9) return;
  for (const project of await activeProjects(ctx)) {
    await ctx.scheduler.runAfter(0, internal.customer_reports.members, { projectId: project._id, month: previousMonth(current), cursor: null });
  }
}

/** Each customer is read in a mutation of their own, so one that fails holds nobody up. */
export async function draftMembers(ctx: MutationCtx, projectId: Id<"projects">, month: number, cursor: string | null) {
  const page = await ctx.db.query("projectMembers").withIndex("by_project", q => q.eq("projectId", projectId)).paginate({ cursor, numItems: MEMBERS_PAGE });
  for (const { customerId } of page.page) await ctx.scheduler.runAfter(0, internal.customer_reports.draft, { projectId, customerId, month });
  if (!page.isDone) await ctx.scheduler.runAfter(0, internal.customer_reports.members, { projectId, month, cursor: page.continueCursor });
}

/** Sends the drafts among these after the time in which it can be taken back. One already on its way is left alone. */
export async function holdReports(ctx: MutationCtx, projectId: Id<"projects">, ids: Id<"customerReports">[], staffId: Id<"staff">) {
  const sendAt = Date.now() + REPORT_UNDO_MS;
  for (const reportId of ids) {
    const report = await ctx.db.get(reportId);
    if (report?.projectId !== projectId || report.state !== "draft") continue;
    await ctx.db.patch(reportId, { state: "ready", sendAt, sentBy: staffId });
    await ctx.scheduler.runAfter(REPORT_UNDO_MS, internal.customer_reports.release, { reportId, sendAt });
  }
}

/** The time to take it back has passed: the customer can read it. */
export async function releaseReport(ctx: MutationCtx, reportId: Id<"customerReports">, sendAt: number) {
  const report = await ctx.db.get(reportId);
  if (report?.state !== "ready" || report.sendAt !== sendAt) return;
  const now = Date.now(), tellAt = awakeAt(now);
  await ctx.db.patch(reportId, { state: "sent", sendAt: undefined, sentAt: now, tellAt });
  await ctx.scheduler.runAfter(tellAt - now, internal.customer_reports.tell, { reportId, tellAt });
}

/** The customer's chats that news may reach now. */
export async function reportChats(ctx: Reader, projectId: Id<"projects">) {
  const chats = await noticeChats(ctx, projectId);
  return (customerId: Id<"customers">) => chats.filter(({ chat }) => chat.ownerCustomerId === customerId);
}

/** One line in each of them: that it is ready, three numbers and a way to open it. */
export async function tellReport(ctx: MutationCtx, reportId: Id<"customerReports">, tellAt: number) {
  const report = await ctx.db.get(reportId);
  if (report?.tellAt !== tellAt) return;
  await ctx.db.patch(reportId, { tellAt: undefined });
  const { projectId, customerId, month, fixed, open, usualFixMs } = report;
  if (!await member(ctx, projectId, customerId)) return;
  const [app] = pageFrames();
  for (const talking of (await reportChats(ctx, projectId))(customerId)) {
    const { locale } = talking.bot;
    // A page without a Ticket is a monthly report.
    const link = app && `${app}/customer?${new URLSearchParams({ project: talking.project.key, page: reportId })}`;
    await queueDelivery(ctx, talking, { ticketIds: [], reportId, messages: [reportMessage(lineTexts[locale], {
      month: monthName(month, locale), fixed, open, usual: usualTime(usualFixMs ?? 0, locale),
    }, link)] });
  }
}

/** A Ticket that is deleted takes its line with it. The numbers stay as they were. */
export async function forgetInReports(ctx: MutationCtx, ticket: Ticket) {
  const { _id, ownerCustomerId, projectId } = ticket;
  if (!ownerCustomerId) return;
  const reports = await ctx.db.query("customerReports").withIndex("by_customer_month",
    q => q.eq("customerId", ownerCustomerId).eq("projectId", projectId)).take(240);
  for (const report of reports) {
    const fixedList = report.fixedList.filter(issue => issue.ticketId !== _id), openList = report.openList.filter(issue => issue.ticketId !== _id);
    if (fixedList.length < report.fixedList.length || openList.length < report.openList.length) await ctx.db.patch(report._id, { fixedList, openList });
  }
}
