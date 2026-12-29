import { activeDeploymentProject } from "./pilot_access";
import { routingStaffForSession, type RoutingDb } from "./domain/routing_identity";
import type { Doc, Id } from "./_generated/dataModel";
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { internalJobMutation, staffQuery, staffMutation } from "./functions";
import { categoryEnabled, deliverIntakeAlerts, setStaffPreference, staffInboxReader, staffPreferences } from "./domain/staff_inbox";
import { requireUsableProject } from "./domain/projects";

// The admitted session's named staff member is the inbox recipient.
async function recipient(ctx: RoutingDb, session: Doc<"sessionAdmissions">) {
  const staff = await routingStaffForSession(ctx, session);
  return staff?.active ? staff.staffId : null;
}

const projectArgs = { projectId: v.id("projects") };

/** What an inbox row is about: a Ticket, a notice whose next news is late, a question a chat asked, the LINE suggestions, or a month's reports. */
type About = {
  title: string; ticketId?: Id<"tickets">; number?: number; noticeId?: Id<"lineNotices">; nextAt?: number; questionId?: Id<"lineQuestions">;
  line?: "waiting" | "ended" | "unanswered"; ended?: number; reportMonth?: number; drafts?: number;
};

export const page = staffQuery({
  name: "staff_inbox:page", args: { ...projectArgs, paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const staffId = await recipient(ctx, ctx.session);
    const project = await activeDeploymentProject(ctx, args.projectId);
    if (!staffId || !project) return { page: [], isDone: true, continueCursor: "" };
    const { numItems } = args.paginationOpts;
    if (!Number.isInteger(numItems) || numItems < 1 || numItems > 50) throw new Error("INVALID_INPUT");
    const visible = await staffInboxReader(ctx, args.projectId, staffId);
    const rows = await ctx.db.query("staffInbox").withIndex("by_recipient", q =>
      q.eq("projectId", args.projectId).eq("staffId", staffId)).order("desc")
      .paginate({ ...args.paginationOpts, maximumRowsRead: 50 });
    const results = await Promise.all(rows.page.map(async item => {
      const found = await visible(item);
      if (!found) return null;
      const about: About = "ticketNumber" in found ? { ticketId: found._id, number: found.ticketNumber, title: found.title }
        // The screen words these two.
        : "lineSuggestions" in found ? { title: "", line: found.lineSuggestions, ...(item.ended === undefined ? {} : { ended: item.ended }) }
        : "unanswered" in found ? { title: "", line: "unanswered" as const, ended: found.unanswered }
        : "question" in found ? { questionId: found.question._id, title: (found.question.text ?? "").slice(0, 80) }
        : "reportMonth" in found ? { ...found, title: "" }
        // The first words of the notice. They are erased long before the row.
        : { noticeId: found._id, title: (found.textTh ?? found.textEn)?.slice(0, 80) ?? "LINE", nextAt: found.nextAt };
      return { id: item._id, ...about,
        category: item.category, ...(item.noteId ? { noteId: item.noteId } : {}), ...(item.event ? { event: item.event } : {}),
        ...(item.kind ? { kind: item.kind, ...(item.day === undefined ? {} : { day: item.day }) } : {}),
        read: item.readAt !== undefined, date: item._creationTime };
    }));
    return { ...rows, page: results.filter(item => item !== null) };
  },
});

export const settings = staffQuery({
  name: "staff_inbox:settings", args: projectArgs,
  handler: async (ctx, args) => {
    const staffId = await recipient(ctx, ctx.session);
    if (!staffId) return null;
    await requireUsableProject(ctx, ctx.actor, args.projectId);
    const preference = await staffPreferences(ctx, args.projectId, staffId);
    return { intake: categoryEnabled(preference, "intake"), assignment: categoryEnabled(preference, "assignment"),
      reply: categoryEnabled(preference, "reply"), nudge: categoryEnabled(preference, "nudge"), mention: categoryEnabled(preference, "mention") };
  },
});

export const setPreference = staffMutation({
  name: "staff_inbox:setPreference", args: { ...projectArgs, category: v.union(v.literal("intake"), v.literal("assignment"), v.literal("reply"), v.literal("nudge"), v.literal("mention")), enabled: v.boolean() },
  handler: async (ctx, args) => {
    const staffId = await recipient(ctx, ctx.session);
    if (!staffId) throw new Error("NAMED_STAFF_REQUIRED");
    await requireUsableProject(ctx, ctx.actor, args.projectId);
    await setStaffPreference(ctx, args.projectId, staffId, args.category, args.enabled);
  },
});

export const markRead = staffMutation({
  name: "staff_inbox:markRead", args: { id: v.id("staffInbox") },
  handler: async (ctx, args) => {
    const staffId = await recipient(ctx, ctx.session);
    const item = await ctx.db.get(args.id);
    if (!item || !staffId || !await (await staffInboxReader(ctx, item.projectId, staffId))(item)) return false;
    if (item.readAt === undefined) await ctx.db.patch(item._id, { readAt: Date.now() });
    return true;
  },
});

const UNREAD_CAP = 10;
/** Items hidden by a later reassignment stay unread, so older visible ones can sit behind many of them. */
const UNREAD_SCAN = 200;

/** Rows of the inbox with an unread item the reader can still see, one for each thing it is about, counted up to 10. */
export const unreadCount = staffQuery({
  name: "staff_inbox:unreadCount", args: projectArgs,
  handler: async (ctx, args) => {
    const staffId = await recipient(ctx, ctx.session);
    if (!staffId || !await activeDeploymentProject(ctx, args.projectId)) return 0;
    const visible = await staffInboxReader(ctx, args.projectId, staffId);
    const rows = new Set<string>();
    let scanned = 0;
    for await (const item of ctx.db.query("staffInbox").withIndex("by_recipient_read", q =>
      q.eq("projectId", args.projectId).eq("staffId", staffId).eq("readAt", undefined)).order("desc")) {
      const about: string = item.ticketId ?? item.noticeId ?? item.questionId ?? (item.kind === "line_waiting" ? item.ended === undefined ? "waiting" : "ended"
        : item.reportMonth === undefined ? item._id : `${item.reportMonth}`);
      if (!rows.has(about) && await visible(item)) rows.add(about);
      if (rows.size === UNREAD_CAP || ++scanned === UNREAD_SCAN) break;
    }
    return rows.size;
  },
});

/** Opening a Ticket reads its `reply`, `nudge` and `mention` items; intake and assignment items stay. */
export const markTicketRead = staffMutation({
  name: "staff_inbox:markTicketRead", args: { ticketId: v.id("tickets") },
  handler: async (ctx, args) => {
    const staffId = await recipient(ctx, ctx.session);
    if (!staffId) return false;
    const rows = await ctx.db.query("staffInbox").withIndex("by_ticket", q => q.eq("ticketId", args.ticketId)).order("desc").take(100);
    let changed = false;
    for (const item of rows) {
      if (item.staffId !== staffId || (item.category !== "reply" && item.category !== "nudge" && item.category !== "mention") || item.readAt !== undefined) continue;
      await ctx.db.patch(item._id, { readAt: Date.now() });
      changed = true;
    }
    return changed;
  },
});

export const deliverIntake = internalJobMutation({
  name: "staff_inbox:deliverIntake",
  args: {
    ticketId: v.id("tickets"),
    projectVisibilityVersion: v.number(),
    ticketVisibilityVersion: v.number(),
    pilotEpoch: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await deliverIntakeAlerts(ctx, args);
  },
});
