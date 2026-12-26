/** The monthly report, for the job, staff and the customer. Rules live in domain/customer_reports.ts. */
import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { assertCustomerActor } from "./authz";
import { reportLines } from "./customer_report_schema";
import {
  draftMembers, draftReport, holdReports, releaseReport, remakeReport, reportChats, tellReport, writeMonth,
} from "./domain/customer_reports";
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
  name: "customer_reports:draft", args: { ...month, customerId: v.id("customers") },
  handler: async (ctx, args) => await draftReport(ctx, args.projectId, args.customerId, args.month),
});

export const release = internalJobMutation({
  name: "customer_reports:release", args: { reportId: v.id("customerReports"), sendAt: v.number() },
  handler: async (ctx, { reportId, sendAt }) => await releaseReport(ctx, reportId, sendAt),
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

/** The reports of a Project, newest month first, with the list each one holds. */
export const list = staffQuery({
  name: "customer_reports:list", args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }) => {
    await requireUsableProject(ctx, ctx.actor, projectId);
    const rows = await ctx.db.query("customerReports").withIndex("by_project_month", q => q.eq("projectId", projectId)).order("desc").take(100);
    const chatsOf = await reportChats(ctx, projectId);
    return await Promise.all(rows.map(async ({ _id, _creationTime, projectId: _, customerId, sentBy, tellAt, fixedList, openList, ...row }) => {
      // Where the line about it goes, or waits to go.
      const chats = row.state === "skipped" || (row.state === "sent" && tellAt === undefined) ? []
        : chatsOf(customerId).map(({ chat }) => chat.displayNameOverride ?? chat.name);
      return {
        ...row, id: _id, chats,
        fixedList: fixedList.map(({ ticketId: _, ...issue }) => issue), openList: openList.map(({ ticketId: _, ...issue }) => issue),
        customer: (await ctx.db.get(customerId))?.displayName ?? "",
        sentBy: sentBy && (await ctx.db.get(sentBy))?.name,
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

/** "Send all" and one Send are the same: the drafts the sender saw. */
export const send = staffMutation({
  name: "customer_reports:send", args: { projectId: v.id("projects"), ids: v.array(v.id("customerReports")) },
  handler: async (ctx, { projectId, ids }) => {
    await requireUsableProject(ctx, ctx.actor, projectId);
    const staffId = ctx.actor.role === "staff" && ctx.actor.staffId;
    if (!staffId) throw new Error("NAMED_STAFF_REQUIRED");
    await holdReports(ctx, projectId, ids.slice(0, 100), staffId);
  },
});

/** Takes back what still waits. Fails only when all of it has gone. */
export const undo = staffMutation({
  name: "customer_reports:undo", args: { ids: v.array(v.id("customerReports")) },
  handler: async (ctx, { ids }) => {
    let back = 0;
    for (const id of ids.slice(0, 100)) {
      const found = await staffReport(ctx, ctx.actor, id);
      if (found.state !== "ready") continue;
      await ctx.db.patch(id, { state: "draft", sendAt: undefined, sentBy: undefined });
      back++;
    }
    if (!back) throw new Error("REPORT_SENT");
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

/** The customer's own reports of one Project, newest first. */
export const mine = customerQuery({
  name: "customer_reports:mine", args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }) => {
    const customerId = assertCustomerActor(ctx.actor);
    if (!await findUsableProject(ctx, ctx.actor, projectId)) return [];
    const rows = await ctx.db.query("customerReports").withIndex("by_customer_month",
      q => q.eq("customerId", customerId).eq("projectId", projectId)).order("desc").take(24);
    return rows.filter(row => row.state === "sent").map(row => ({ id: row._id, month: row.month }));
  },
});

/** The page itself. Anything that is not this customer's sent report is nothing. */
export const get = customerQuery({
  name: "customer_reports:get", args: { id: v.string() },
  handler: async (ctx, args) => {
    const customerId = assertCustomerActor(ctx.actor);
    const id = ctx.db.normalizeId("customerReports", args.id), found = id && await ctx.db.get(id);
    if (!found || found.customerId !== customerId || found.state !== "sent") return null;
    const project = await findUsableProject(ctx, ctx.actor, found.projectId);
    if (!project) return null;
    const { month, fixed, open, usualFixMs, lines, fixedList, openList } = found;
    return {
      project: { key: project.key, name: project.name }, customer: (await ctx.db.get(customerId))!.displayName,
      month, fixed, open, lines, ...(usualFixMs === undefined ? {} : { usualFixMs }),
      fixedList: fixedList.map(({ ticketId: _, ...issue }) => issue), openList: openList.map(({ ticketId: _, ...issue }) => issue),
    };
  },
});
