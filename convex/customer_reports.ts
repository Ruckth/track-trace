/** The monthly report, for the job, staff and the customer. Rules live in domain/customer_reports.ts. */
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { assertCustomerActor, belongsTo } from "./authz";
import { reportLines } from "./customer_report_schema";
import {
  draftMembers, draftReport, holdMonth, holdReport, newPress, releaseReport, remakeReport, reportChats,
  elsewhere, reportsOf, restricted, shownLines, tellReport, waitingOf, writeMonth, type Whose,
} from "./domain/customer_reports";
import { chatName } from "../shared/line-chat-name";
import { findUsableProject, requireUsableProject } from "./domain/projects";
import { customerQuery, internalJobMutation, staffMutation, staffQuery } from "./functions";
import { REPORT_LINE_LENGTH } from "../shared/customer-report";

const month = { projectId: v.id("projects"), month: v.number() };
const report = { id: v.id("customerReports") };

export const monthly = internalJobMutation({
  name: "customer_reports:monthly", args: {},
  handler: async ctx => await writeMonth(ctx, Date.now()),
});

export const members = internalJobMutation({
  name: "customer_reports:members", args: { ...month, cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => await draftMembers(ctx, args.projectId, args.month, args.cursor),
});

export const draft = internalJobMutation({
  name: "customer_reports:draft", args: { ...month, businessId: v.optional(v.id("businesses")), customerId: v.optional(v.id("customers")) },
  handler: async (ctx, args) => await draftReport(ctx, args.projectId, args, args.month),
});

export const holdRest = internalJobMutation({
  name: "customer_reports:holdRest", args: { ...month, press: v.string(), sendAt: v.number(), staffId: v.id("staff"), after: v.number(), held: v.number() },
  handler: async (ctx, { projectId, month, after, held, ...by }) => await holdMonth(ctx, projectId, month, by, after, held),
});

export const release = internalJobMutation({
  name: "customer_reports:release", args: { reportId: v.id("customerReports"), press: v.string() },
  handler: async (ctx, { reportId, press }) => await releaseReport(ctx, reportId, press),
});

export const tell = internalJobMutation({
  name: "customer_reports:tell", args: { reportId: v.id("customerReports"), tellAt: v.number() },
  handler: async (ctx, { reportId, tellAt }) => await tellReport(ctx, reportId, tellAt),
});

/** A report of a Project this person may use. */
async function staffReport(ctx: Parameters<typeof requireUsableProject>[0], actor: Parameters<typeof requireUsableProject>[1], id: Id<"customerReports">) {
  const found = await ctx.db.get(id);
  if (!found) throw new Error("REPORT_GONE");
  await requireUsableProject(ctx, actor, found.projectId);
  return found;
}

const customerName = async (ctx: QueryCtx, { businessId, customerId }: Whose) =>
  (businessId ? (await ctx.db.get(businessId))?.name : customerId && (await ctx.db.get(customerId))?.displayName) ?? "";

/** What waits for staff, read apart from what is done with, so that history hides none of it. */
const WAITING = 500, HISTORY = 100;

/** The reports of a Project, newest month first, with the list each one holds. */
export const list = staffQuery({
  name: "customer_reports:list", args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }) => {
    await requireUsableProject(ctx, ctx.actor, projectId);
    const inState = (state: "draft" | "ready" | "sent" | "skipped", take: number) => ctx.db.query("customerReports")
      .withIndex("by_project_state", q => q.eq("projectId", projectId).eq("state", state)).order("desc").take(take);
    const newestFirst = (a: Doc<"customerReports">, b: Doc<"customerReports">) => b.month - a.month || b._creationTime - a._creationTime;
    const [drafts, ready, sent, skipped] = await Promise.all([
      inState("draft", WAITING), inState("ready", WAITING), inState("sent", HISTORY), inState("skipped", HISTORY),
    ]);
    const rows = [...drafts, ...ready, ...[...sent, ...skipped].sort(newestFirst).slice(0, HISTORY)].sort(newestFirst);
    const chatsOf = await reportChats(ctx, projectId);
    return await Promise.all(rows.map(async ({ _id, _creationTime, projectId: _, businessId, customerId, sentBy, press, tellAt, fixedList, openList, ...row }) => {
      // Where the line about it goes, or waits to go.
      const chats = row.state === "skipped" || (row.state === "sent" && tellAt === undefined) ? []
        : chatsOf({ businessId, customerId }).map(({ chat }) => chatName(chat));
      return {
        ...row, id: _id, chats,
        fixedList: fixedList.map(({ ticketId: _, ...issue }) => issue), openList: openList.map(({ ticketId: _, ...issue }) => issue),
        customer: await customerName(ctx, { businessId, customerId }),
        sentBy: sentBy && (await ctx.db.get(sentBy))?.name,
        // Which rows one Undo takes back.
        ...(row.state === "ready" ? { press } : {}),
        ...(tellAt === undefined || !chats.length ? {} : { tellAt }),
      };
    }));
  },
});

export const edit = staffMutation({
  name: "customer_reports:edit", args: { ...report, lines: reportLines },
  handler: async (ctx, { id, lines }) => {
    const found = await staffReport(ctx, ctx.actor, id);
    if (found.state !== "draft") throw new Error("REPORT_SENT");
    const clean = (two: string[]) => {
      const trimmed = two.map(line => line.trim());
      if (trimmed.length !== 2 || trimmed.some(line => line.length > REPORT_LINE_LENGTH)) throw new Error("REPORT_LINE_TOO_LONG");
      return trimmed;
    };
    await ctx.db.patch(id, { lines: { th: clean(lines.th), en: clean(lines.en) } });
  },
});

async function pressBy(ctx: Parameters<typeof requireUsableProject>[0], actor: Parameters<typeof requireUsableProject>[1], projectId: Id<"projects">) {
  await requireUsableProject(ctx, actor, projectId);
  const staffId = actor.role === "staff" && actor.staffId;
  if (!staffId) throw new Error("NAMED_STAFF_REQUIRED");
  return newPress(staffId as Id<"staff">);
}

export const send = staffMutation({
  name: "customer_reports:send", args: { projectId: v.id("projects"), ...report },
  handler: async (ctx, { projectId, id }) => {
    const press = await pressBy(ctx, ctx.actor, projectId);
    const found = await ctx.db.get(id);
    if (found?.projectId !== projectId) throw new Error("REPORT_GONE");
    // Pressed twice: it is already on its way.
    if (found.state === "draft") await holdReport(ctx, found, press);
  },
});

/** Every draft of a month, however many there are. */
export const sendAll = staffMutation({
  name: "customer_reports:sendAll", args: month,
  handler: async (ctx, args) => await holdMonth(ctx, args.projectId, args.month, await pressBy(ctx, ctx.actor, args.projectId)),
});

/** Takes back what one press still holds. Fails only when all of it has gone. */
export const undo = staffMutation({
  name: "customer_reports:undo", args: { press: v.string() },
  handler: async (ctx, { press }) => {
    const waiting = await waitingOf(ctx, press);
    if (!waiting.length) throw new Error("REPORT_SENT");
    await requireUsableProject(ctx, ctx.actor, waiting[0].projectId);
    for (const row of waiting) await ctx.db.patch(row._id, { state: "draft", press: undefined, sendAt: undefined, sentBy: undefined });
  },
});

/** Leaves one out, or takes it back in. */
async function setSkipped(ctx: MutationCtx, actor: Parameters<typeof requireUsableProject>[1], id: Id<"customerReports">, skip: boolean) {
  const found = await staffReport(ctx, actor, id);
  if (found.state !== (skip ? "draft" : "skipped")) {
    if (found.state === (skip ? "skipped" : "draft")) return;
    throw new Error("REPORT_SENT");
  }
  await ctx.db.patch(id, { state: skip ? "skipped" : "draft" });
}

export const skip = staffMutation({
  name: "customer_reports:skip", args: report,
  handler: async (ctx, { id }) => await setSkipped(ctx, ctx.actor, id, true),
});

export const restore = staffMutation({
  name: "customer_reports:restore", args: report,
  handler: async (ctx, { id }) => await setSkipped(ctx, ctx.actor, id, false),
});

export const remake = staffMutation({
  name: "customer_reports:remake", args: report,
  handler: async (ctx, { id }) => {
    const found = await staffReport(ctx, ctx.actor, id);
    if (found.state !== "draft" && found.state !== "skipped") throw new Error("REPORT_SENT");
    return await remakeReport(ctx, found);
  },
});

/** The reports of the reader's own customer in one Project, newest first. */
export const mine = customerQuery({
  name: "customer_reports:mine", args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }) => {
    const customerId = assertCustomerActor(ctx.actor);
    if (!await findUsableProject(ctx, ctx.actor, projectId)) return [];
    const { businessId } = ctx.actor;
    const rows = await reportsOf(ctx, { businessId, customerId }, projectId).order("desc").take(24);
    return rows.filter(row => row.state === "sent").map(row => ({ id: row._id, month: row.month }));
  },
});

/**
 * The page itself. Anything that is not a sent report of the reader's own customer is nothing. A Ticket that was
 * restricted, or given to another customer, since then has no line on it any more; the numbers stay.
 */
export const get = customerQuery({
  name: "customer_reports:get", args: { id: v.string() },
  handler: async (ctx, args) => {
    const customerId = assertCustomerActor(ctx.actor);
    const id = ctx.db.normalizeId("customerReports", args.id), found = id && await ctx.db.get(id);
    const { businessId } = ctx.actor;
    if (!found || found.state !== "sent" || !belongsTo({ businessId, customerId }, { businessId: found.businessId, ownerCustomerId: found.customerId })) return null;
    const project = await findUsableProject(ctx, ctx.actor, found.projectId);
    if (!project) return null;
    const { month, fixed, open, usualFixMs, lines } = found;
    const gone = elsewhere(found), hide = (ticket: Doc<"tickets">) => restricted(ticket) || gone(ticket);
    const [fixedList, openList] = await Promise.all([shownLines(ctx, found.fixedList, hide), shownLines(ctx, found.openList, hide)]);
    return {
      project: { key: project.key, name: project.name }, customer: await customerName(ctx, found),
      month, fixed, open, lines, ...(usualFixMs === undefined ? {} : { usualFixMs }),
      fixedList: fixedList.map(({ ticketId: _, ...issue }) => issue), openList: openList.map(({ ticketId: _, ...issue }) => issue),
    };
  },
});
