/**
 * The day a Ticket will be ready, and the reminders around it. Staff choose it;
 * the change tells the Ticket's LINE chat, as a status does (domain/tickets.ts).
 */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { bangkokDay, isWorkday, nextWorkday, plannable, PLANNED_REASON_LENGTH, workdaysBefore } from "../../shared/planned-day";
import { requireCurrentVersion } from "../../shared/ticket-state";
import { WORKING_DAY_MS, workingTime } from "../../shared/working-hours";
import { actorFields } from "../authz";
import { chatLink, chatMaySee, lineTalkEnabled, teamHasIt } from "./line_news";
import { mutationOperation } from "./operation";
import { requireWritableTicket } from "./operations";
import { notifyStaffNudge } from "./staff_inbox";
import { applyTicketChange } from "./tickets";

type Ticket = Doc<"tickets">;
/** Reminders go out from this hour in Bangkok. */
const NINE = 9 * 3_600_000;

/** A reminder whose time has passed when a day is chosen counts as sent: whoever chose it knows. */
async function spendReminders(ctx: MutationCtx, id: Ticket["_id"], day: number | undefined, now: number) {
  if (day === undefined) return;
  const nudged = (await ctx.db.get(id))!.nudged;
  const before = now >= workdaysBefore(day, 1) + NINE, on = now >= day + NINE;
  if (before || on) await ctx.db.patch(id, { nudged: { ...nudged, ...(before ? { before: day } : {}), ...(on ? { on: day } : {}) } });
}

/** Sets, moves or removes the day. `reason` says why it moved, and the customer reads it. */
export const updatePlannedFor = mutationOperation({
  args: { id: v.id("tickets"), plannedFor: v.optional(v.number()), reason: v.optional(v.string()), expectedVersion: v.number() },
  handler: async (ctx, args) => {
    const { session, actor } = ctx;
    const doc = await requireWritableTicket(ctx, actor, args.id);
    const currentVersion = requireCurrentVersion(doc, args.expectedVersion);
    const day = args.plannedFor, now = Date.now();
    if (doc.plannedFor === day) return { eventId: null, version: currentVersion };
    if (day !== undefined && !plannable(day, now)) throw new Error("INVALID_PLANNED_DAY");
    if (day !== undefined && doc.status === "done") throw new Error("PLANNED_TICKET_CLOSED");
    const reason = args.reason?.trim();
    if (reason && reason.length > PLANNED_REASON_LENGTH) throw new Error("PLANNED_REASON_TOO_LONG");
    const changed = await applyTicketChange(ctx, {
      doc,
      expectedVersion: args.expectedVersion,
      changes: { plannedFor: day },
      action: "planned_changed",
      // Only a day that moves has something to explain.
      ...(reason && day !== undefined && doc.plannedFor !== undefined ? { reason } : {}),
      author: { sessionId: session._id, ...actorFields(actor) },
      now,
    });
    await spendReminders(ctx, doc._id, day, now);
    return changed;
  },
});

export const undoPlannedFor = mutationOperation({
  args: { eventId: v.id("ticketEvents"), expectedVersion: v.number() },
  handler: async (ctx, args) => {
    const { session, actor } = ctx;
    const event = await ctx.db.get(args.eventId);
    if (!event || event.action !== "planned_changed" || !event.before || !event.after) throw new Error("PLANNED_UNDO_UNAVAILABLE");
    const doc = await requireWritableTicket(ctx, actor, event.ticketId);
    requireCurrentVersion(doc, args.expectedVersion);
    if (doc.plannedFor !== event.after.plannedFor) throw new Error("PLANNED_UNDO_UNAVAILABLE");
    const now = Date.now();
    const { version } = await applyTicketChange(ctx, {
      doc,
      expectedVersion: args.expectedVersion,
      changes: { plannedFor: event.before.plannedFor },
      action: "planned_undone",
      author: { sessionId: session._id, ...actorFields(actor) },
      sourceEventId: event._id,
      now,
    });
    await spendReminders(ctx, doc._id, event.before.plannedFor, now);
    return { version };
  },
});

/** Somebody in the chat asked about a Ticket with no day to give. Returns whether the team hears of it. */
export async function askedWhen(ctx: MutationCtx, ticket: Ticket) {
  const today = bangkokDay(Date.now());
  if (ticket.nudged?.asked === today) return true;
  if (!await notifyStaffNudge(ctx, ticket, "asked_when")) return false;
  await ctx.db.patch(ticket._id, { nudged: { ...ticket.nudged, asked: today } });
  return true;
}

export const REMINDER_PAGE = 100;

/** The day is today, or today is the last workday before it. Returns where the next page starts. */
export async function remindDays(ctx: MutationCtx, now: number, cursor: string | null) {
  const today = bangkokDay(now);
  if (now < today + NINE) return null;
  const last = isWorkday(today) ? nextWorkday(today) : today;
  const page = await ctx.db.query("tickets").withIndex("by_planned", q => q.eq("lifecycle", "active").gte("plannedFor", today).lte("plannedFor", last))
    .paginate({ cursor, numItems: REMINDER_PAGE });
  for (const ticket of page.page) {
    if (!teamHasIt(ticket)) continue;
    const day = ticket.plannedFor!, key = day === today ? "on" as const : "before" as const;
    if (ticket.nudged?.[key] === day) continue;
    // One that reaches nobody is not sent: somebody who gets the Ticket later today still hears.
    if (!await notifyStaffNudge(ctx, ticket, day === today ? "due_today" : "due_tomorrow", day)) continue;
    await ctx.db.patch(ticket._id, { nudged: { ...ticket.nudged, [key]: day } });
  }
  return page.isDone ? null : page.continueCursor;
}

const HOUR = 3_600_000;
/** How long a Ticket may wait for somebody to take it, in working time, before the intake team hears again. */
const UNTAKEN_AFTER_MS = 2 * HOUR;
/** Older ones have waited too long for a reminder to be news. */
const UNTAKEN_WINDOW_MS = 14 * 24 * HOUR;

/** New and nobody's: once to the intake team, and after a working day once to the Owners. Returns where the next page starts. */
export async function remindUntaken(ctx: MutationCtx, now: number, cursor: string | null) {
  const page = await ctx.db.query("tickets").withIndex("by_untaken", q => q.eq("lifecycle", "active").eq("status", "new").eq("assigneeStaffId", undefined)
    .gt("createdAt", now - UNTAKEN_WINDOW_MS).lte("createdAt", now - UNTAKEN_AFTER_MS)).paginate({ cursor, numItems: REMINDER_PAGE });
  for (const ticket of page.page) {
    const waited = workingTime(ticket.createdAt, now);
    let { nudged } = ticket;
    // One that reaches nobody is not marked: whoever joins the intake team still hears.
    if (waited >= UNTAKEN_AFTER_MS && !nudged?.untaken && await notifyStaffNudge(ctx, ticket, "untaken")) nudged = { ...nudged, untaken: now };
    if (waited >= WORKING_DAY_MS && !nudged?.untakenOwners && await notifyStaffNudge(ctx, ticket, "untaken_owner")) nudged = { ...nudged, untakenOwners: now };
    if (nudged !== ticket.nudged) await ctx.db.patch(ticket._id, { nudged });
  }
  return page.isDone ? null : page.continueCursor;
}

/** Three workdays without a word to the chat. Returns where the next page starts. */
export async function remindQuiet(ctx: MutationCtx, now: number, cursor: string | null) {
  const today = bangkokDay(now);
  if (now < today + NINE || !isWorkday(today) || !await lineTalkEnabled(ctx)) return null;
  const page = await ctx.db.query("lineAiTicketLinks").withIndex("by_heard", q => q.eq("resting", undefined).gt("heardAt", 0).lt("heardAt", workdaysBefore(today, 3)))
    .paginate({ cursor, numItems: REMINDER_PAGE });
  for (const link of page.page) {
    const [ticket, chat] = await Promise.all([ctx.db.get(link.ticketId), ctx.db.get(link.chatId)]);
    // A chat that cannot hear of it now may later, so its row stays in the search.
    if (!ticket || !teamHasIt(ticket) || !chat || chat.state !== "active" || chat.notify === "off" || !chatMaySee(chat, await chatLink(ctx, ticket._id), ticket)) continue;
    if (await notifyStaffNudge(ctx, ticket, "quiet")) await ctx.db.patch(link._id, { quietNudged: link.heardAt, resting: true });
  }
  return page.isDone ? null : page.continueCursor;
}
