import { activeDeploymentProject, epochStamp } from "../pilot_access";
import { ROUTING_LIMITS } from "../../shared/ticket-routing";
import { customerWrote } from "./businesses";
import { inboxEpoch, inboxRetentionMs } from "./inbox";
import { readOnce } from "./read_once";
import { openPromise } from "./line_notice_promise";
import { suggestionWaits } from "./line_ai_review";
import { bangkokDay } from "../../shared/planned-day";
import { routingStaffById, routingStaffDirectory } from "./routing_identity";
import { queuePush } from "./push";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { WithoutSystemFields } from "convex/server";

type Reader = Pick<QueryCtx, "db">;
type Category = Doc<"staffInbox">["category"];
type Preference = Doc<"staffInboxPreferences"> | null;

export function staffPreferences(ctx: Reader, projectId: Id<"projects">, staffId: string) {
  return ctx.db.query("staffInboxPreferences").withIndex("by_project_staff",
    q => q.eq("projectId", projectId).eq("staffId", staffId)).unique();
}

const generationField = { intake: "intakeGeneration", assignment: "assignmentGeneration", reply: "replyGeneration", nudge: "nudgeGeneration", mention: "mentionGeneration" } as const;
const generation = (preference: Preference, category: Category) => preference?.[generationField[category]] ?? 0;
export const categoryEnabled = (preference: Preference, category: Category) => preference?.[category] !== false;

/** Every new row goes through here, so each one reaches the person's phones too. */
async function addItem(ctx: MutationCtx, item: WithoutSystemFields<Doc<"staffInbox">>) {
  await queuePush(ctx, await ctx.db.insert("staffInbox", item), item.staffId);
}

/**
 * Preference rows are never deleted. Each change advances that category's
 * generation, so items from before a withdrawal stay hidden after re-opting in.
 */
export async function setStaffPreference(ctx: MutationCtx, projectId: Id<"projects">, staffId: string, category: Category, enabled: boolean) {
  const preference = await staffPreferences(ctx, projectId, staffId);
  if (categoryEnabled(preference, category) === enabled) return;
  const next = {
    intake: categoryEnabled(preference, "intake"), assignment: categoryEnabled(preference, "assignment"),
    reply: categoryEnabled(preference, "reply"), nudge: categoryEnabled(preference, "nudge"),
    mention: categoryEnabled(preference, "mention"), [category]: enabled,
    [generationField[category]]: generation(preference, category) + 1,
  };
  if (preference) await ctx.db.patch(preference._id, next);
  else await ctx.db.insert("staffInboxPreferences", { projectId, staffId, ...next });
}

// Called only by the mutation committing the corresponding Ticket change. A replay
// of an existing create or assignment receipt never reaches this insertion.
export async function notifyAssignee(ctx: MutationCtx, ticket: Doc<"tickets">, staffId: string, eventId: Id<"ticketAssignmentEvents">) {
  const preference = await staffPreferences(ctx, ticket.projectId, staffId);
  if (!categoryEnabled(preference, "assignment")) return;
  const project = await activeDeploymentProject(ctx, ticket.projectId);
  if (!project) return;
  await addItem(ctx, {
    projectVisibilityVersion: project.inboxVisibilityVersion ?? 0, projectId: ticket.projectId, ticketId: ticket._id, category: "assignment", staffId, assignmentEventId: eventId,
    visibilityVersion: ticket.inboxVisibilityVersion ?? 0, preferenceGeneration: generation(preference, "assignment"),
    ...epochStamp(await inboxEpoch(ctx)),
  });
}

/** A team note names this person. The caller alerts each person once for a note. */
export async function notifyMention(ctx: MutationCtx, ticket: Doc<"tickets">, staffId: string, noteId: Id<"ticketNotes">) {
  const preference = await staffPreferences(ctx, ticket.projectId, staffId);
  if (!categoryEnabled(preference, "mention")) return;
  const project = await activeDeploymentProject(ctx, ticket.projectId);
  if (!project) return;
  await addItem(ctx, {
    projectVisibilityVersion: project.inboxVisibilityVersion ?? 0, projectId: ticket.projectId, ticketId: ticket._id, category: "mention", staffId, noteId,
    visibilityVersion: ticket.inboxVisibilityVersion ?? 0, preferenceGeneration: generation(preference, "mention"),
    ...epochStamp(await inboxEpoch(ctx)),
  });
}

type ReplyEvent = NonNullable<Doc<"staffInbox">["event"]>;
const REPLACED_LIMIT = 20;

async function unreadReplies(ctx: Reader, ticketId: Id<"tickets">) {
  const recent = await ctx.db.query("staffInbox").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).order("desc").take(100);
  return recent.filter(item => item.category === "reply" && item.readAt === undefined);
}

const replyNews = (item: Doc<"staffInbox">): ReplyEvent[] => [...(item.replaced ?? []), item.event ?? "reply"];

/** A customer message, answer or verdict: kept on the Ticket, and an alert for whoever has it. Whoever wrote it hears what comes next. */
export async function notifyStaffReply(ctx: Parameters<typeof customerWrote>[0], ticket: Doc<"tickets">, event: ReplyEvent) {
  await customerWrote(ctx, ticket._id);
  const news = (await ctx.db.get(ticket._id))?.customerNews ?? [];
  await ctx.db.patch(ticket._id, { customerNews: [...news, { event, at: Date.now() }].slice(-REPLACED_LIMIT) });
  await alertStaff(ctx, ticket, event);
}

type Recipient = { staffId: string; intakeMembership?: Id<"projectIntakeStaff"> };

async function intakeTeam(ctx: MutationCtx, projectId: Id<"projects">) {
  const intake = await ctx.db.query("projectIntakeStaff").withIndex("by_project_staff",
    q => q.eq("projectId", projectId)).take(ROUTING_LIMITS.staff);
  const recipients: Recipient[] = [];
  for (const member of intake) {
    if ((await routingStaffById(ctx, member.staffId))?.active) recipients.push({ staffId: member.staffId, intakeMembership: member._id });
  }
  return recipients;
}

/** Whoever has the Ticket, otherwise the active intake team. */
async function ticketTeam(ctx: MutationCtx, ticket: Doc<"tickets">) {
  const assignee = ticket.assigneeStaffId && (await routingStaffById(ctx, ticket.assigneeStaffId))?.active
    ? ticket.assigneeStaffId : undefined;
  return assignee ? [{ staffId: assignee } as Recipient] : await intakeTeam(ctx, ticket.projectId);
}

/**
 * Goes to the active assignee, otherwise to the active intake team. Unread
 * `reply` items for one Ticket and person collapse into the newest.
 */
async function alertStaff(ctx: MutationCtx, ticket: Doc<"tickets">, event: ReplyEvent) {
  const project = await activeDeploymentProject(ctx, ticket.projectId);
  if (!project) return;
  const recipients = await ticketTeam(ctx, ticket);
  if (!recipients.length) return;
  const epoch = epochStamp(await inboxEpoch(ctx));
  const unread = await unreadReplies(ctx, ticket._id);
  for (const { staffId, intakeMembership } of recipients) {
    const preference = await staffPreferences(ctx, ticket.projectId, staffId);
    if (!categoryEnabled(preference, "reply")) continue;
    const mine = unread.filter(item => item.staffId === staffId).reverse();
    const replaced = mine.flatMap(replyNews).slice(-REPLACED_LIMIT);
    for (const item of mine) await ctx.db.delete(item._id);
    await addItem(ctx, {
      projectVisibilityVersion: project.inboxVisibilityVersion ?? 0, projectId: ticket.projectId, ticketId: ticket._id,
      category: "reply", event, staffId, ...(replaced.length ? { replaced } : {}), ...(intakeMembership ? { intakeMembership } : {}),
      visibilityVersion: ticket.inboxVisibilityVersion ?? 0, preferenceGeneration: generation(preference, "reply"), ...epoch,
    });
  }
}

type NudgeKind = NonNullable<Doc<"staffInbox">["kind"]>;
/** The day's two reminders are about one thing, so the later one takes the place of the earlier. */
const forOwners = (kind: NudgeKind | undefined) => kind === "untaken_owner" || kind === "price_ok";
const nudgeAbout = (kind: NudgeKind) => kind === "due_tomorrow" || kind === "due_today" ? "due" : kind === "untaken_owner" ? "untaken" : kind;

/** Where a reminder may go now, or nowhere. */
async function reminderProject(ctx: MutationCtx, projectId: Id<"projects">) {
  try {
    const [project, epoch] = await Promise.all([activeDeploymentProject(ctx, projectId), inboxEpoch(ctx)]);
    return project && { project, epoch: epochStamp(epoch) };
  } catch (error) {
    // A closed pilot gets no reminders, and the job that sends them goes on.
    if (error instanceof Error && (error.message === "PILOT_UNAVAILABLE" || error.message === "PILOT_CAPABILITY_DISABLED")) return null;
    throw error;
  }
}

/**
 * A reminder about something that is no Ticket: to one person while they still work here, else to intake.
 * The LINE suggestions, and the questions from LINE that ran out, are one line however many it stands for,
 * so the unread one before it goes.
 */
export async function notifyProjectNudge(ctx: MutationCtx, projectId: Id<"projects">,
  about: { kind: NudgeKind; noticeId?: Id<"lineNotices">; reportMonth?: number; ended?: number }, staffId?: string) {
  const open = await reminderProject(ctx, projectId);
  if (!open) return;
  const recipients: Recipient[] = staffId && (await routingStaffById(ctx, staffId))?.active ? [{ staffId }] : await intakeTeam(ctx, projectId);
  for (const { staffId, intakeMembership } of recipients) {
    const preference = await staffPreferences(ctx, projectId, staffId);
    if (!categoryEnabled(preference, "nudge")) continue;
    let { ended } = about;
    if (about.kind === "line_waiting" || about.kind === "line_question") {
      const unread = await ctx.db.query("staffInbox").withIndex("by_recipient_read",
        q => q.eq("projectId", projectId).eq("staffId", staffId).eq("readAt", undefined)).order("desc").take(200);
      for (const item of unread) {
        if (item.kind !== about.kind || (item.ended === undefined) !== (ended === undefined)) continue;
        // What ended unread adds up.
        if (ended !== undefined) ended += item.ended!;
        await ctx.db.delete(item._id);
      }
    }
    await addItem(ctx, {
      projectVisibilityVersion: open.project.inboxVisibilityVersion ?? 0, projectId, ...about, ...(ended === undefined ? {} : { ended }), category: "nudge", staffId,
      ...(intakeMembership ? { intakeMembership } : {}), visibilityVersion: 0, preferenceGeneration: generation(preference, "nudge"), ...open.epoch,
    });
  }
}

/** A question the chat waits to have answered: to whoever has its Ticket, else to intake. */
export async function notifyQuestionNudge(ctx: MutationCtx, projectId: Id<"projects">, questionId: Id<"lineQuestions">, ticket?: Doc<"tickets">) {
  // One line each for a question, however often it comes back.
  for (const item of await ctx.db.query("staffInbox").withIndex("by_question", q => q.eq("questionId", questionId)).take(100)) await ctx.db.delete(item._id);
  const open = await reminderProject(ctx, projectId);
  if (!open) return;
  for (const { staffId, intakeMembership } of ticket ? await ticketTeam(ctx, ticket) : await intakeTeam(ctx, projectId)) {
    const preference = await staffPreferences(ctx, projectId, staffId);
    if (!categoryEnabled(preference, "nudge")) continue;
    await addItem(ctx, {
      projectVisibilityVersion: open.project.inboxVisibilityVersion ?? 0, projectId, category: "nudge", kind: "line_question", questionId, staffId,
      ...(intakeMembership ? { intakeMembership } : {}), visibilityVersion: 0, preferenceGeneration: generation(preference, "nudge"), ...open.epoch,
    });
  }
}

/** The questions that wait about a Ticket follow it to whoever has it now. */
export async function passOnQuestions(ctx: MutationCtx, ticketId: Id<"tickets">) {
  const ticket = (await ctx.db.get(ticketId))!;
  for (const question of await ctx.db.query("lineQuestions").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).order("desc").take(100)) {
    if (question.state === "waiting" && question.expiresAt > Date.now()) await notifyQuestionNudge(ctx, question.projectId, question._id, ticket);
  }
}

/** A reminder to whoever has the Ticket, or to intake. Returns whether anybody gets it. */
export async function notifyStaffNudge(ctx: MutationCtx, ticket: Doc<"tickets">, kind: NudgeKind, day?: number) {
  const open = await reminderProject(ctx, ticket.projectId);
  if (!open) return false;
  // After a working day without anybody, the Owners hear of it, on the intake team or not. A written price is theirs too,
  // and what an Owner wants changed goes to whoever wrote it.
  const writer = kind === "price_change" ? ticket.quote?.price?.by : undefined;
  const recipients: Recipient[] = forOwners(kind)
    ? (await routingStaffDirectory(ctx, ROUTING_LIMITS.staff)).filter(person => person.role === "owner")
    : writer && (await routingStaffById(ctx, writer))?.active ? [{ staffId: writer }] : await ticketTeam(ctx, ticket);
  if (!recipients.length) return false;
  const unread = (await ctx.db.query("staffInbox").withIndex("by_ticket", q => q.eq("ticketId", ticket._id)).order("desc").take(100))
    .filter(item => item.category === "nudge" && item.readAt === undefined && nudgeAbout(item.kind!) === nudgeAbout(kind));
  let reached = false;
  for (const { staffId, intakeMembership } of recipients) {
    const preference = await staffPreferences(ctx, ticket.projectId, staffId);
    if (!categoryEnabled(preference, "nudge")) continue;
    for (const item of unread) if (item.staffId === staffId) await ctx.db.delete(item._id);
    await addItem(ctx, {
      projectVisibilityVersion: open.project.inboxVisibilityVersion ?? 0, projectId: ticket.projectId, ticketId: ticket._id,
      category: "nudge", kind, ...(day === undefined ? {} : { day }), staffId, ...(intakeMembership ? { intakeMembership } : {}),
      visibilityVersion: ticket.inboxVisibilityVersion ?? 0, preferenceGeneration: generation(preference, "nudge"), ...open.epoch,
    });
    reached = true;
  }
  return reached;
}

/** A reminder that what happened since has answered, or a closed Ticket, is no longer shown. */
async function staleNudge(ctx: Reader, item: Doc<"staffInbox">, ticket: Doc<"tickets">) {
  if (item.kind === "untaken" || item.kind === "untaken_owner") return ticket.status !== "new" || ticket.assigneeStaffId !== undefined;
  // A price waits whatever the status says.
  if (item.kind === "price_ok") return ticket.okWaits === undefined;
  if (item.kind === "price_change") return !ticket.quote?.change;
  if (ticket.status === "done") return true;
  // While the customer has the next step, only their question still waits for the team.
  // Neither is answered by what the chat writes next: somebody there cannot work.
  if (item.kind === "cannot_work") return false;
  if (ticket.status === "waiting" && item.kind !== "asked_when") return true;
  if (item.kind === "due_tomorrow" || item.kind === "due_today") return ticket.plannedFor !== item.day;
  if (item.kind === "asked_when") return ticket.plannedFor !== undefined && ticket.plannedFor >= bangkokDay(Date.now());
  const link = await ctx.db.query("lineAiTicketLinks").withIndex("by_ticket", q => q.eq("ticketId", ticket._id)).unique();
  return (link?.heardAt ?? 0) > item._creationTime;
}

/** The reports of one month that still wait for staff. Once each is sent or skipped, the reminder goes. */
async function waitingReports(ctx: Reader, projectId: Id<"projects">, month: number) {
  const drafts = (await ctx.db.query("customerReports").withIndex("by_project_month",
    q => q.eq("projectId", projectId).eq("month", month).eq("state", "draft")).take(500)).length;
  return drafts ? { reportMonth: month, drafts } : null;
}

/** The Ticket went back to somebody who was not told what the customer said since. */
export async function passOnReplies(ctx: MutationCtx, ticketId: Id<"tickets">, since: number) {
  const ticket = (await ctx.db.get(ticketId))!;
  for (const { event, at } of ticket.customerNews ?? []) if (at >= since) await alertStaff(ctx, ticket, event);
}

/** Undo takes back that unread news and shows what it had replaced, so an earlier message is never lost. `at`: when it was said, or the latest. */
export async function undoStaffReply(ctx: MutationCtx, ticketId: Id<"tickets">, event: ReplyEvent, at?: number) {
  const said = (await ctx.db.get(ticketId))?.customerNews ?? [];
  const taken = said.map(item => item.event === event && (at === undefined || item.at === at)).lastIndexOf(true);
  if (taken >= 0) await ctx.db.patch(ticketId, { customerNews: said.filter((_, index) => index !== taken) });
  for (const item of await unreadReplies(ctx, ticketId)) {
    const news = replyNews(item);
    const index = news.lastIndexOf(event);
    if (index < 0) continue;
    news.splice(index, 1);
    const last = news.pop();
    if (last) await ctx.db.patch(item._id, { event: last, replaced: news.length ? news : undefined });
    else await ctx.db.delete(item._id);
  }
}

export async function deliverIntakeAlerts(
  ctx: MutationCtx,
  args: {
    ticketId: Id<"tickets">;
    projectVisibilityVersion: number;
    ticketVisibilityVersion: number;
    pilotEpoch?: string;
  },
) {
  const ticket = await ctx.db.get(args.ticketId);
  if (!ticket || ticket.lifecycle !== "active") return;
  if ((ticket.inboxVisibilityVersion ?? 0) !== args.ticketVisibilityVersion) return;
  const intake = await ctx.db.query("projectIntakeStaff").withIndex("by_project_staff",
    q => q.eq("projectId", ticket.projectId)).collect();
  if (!intake.length) return;
  let project: Doc<"projects"> | null;
  let currentEpoch: string | undefined;
  try {
    [project, currentEpoch] = await Promise.all([
      activeDeploymentProject(ctx, ticket.projectId),
      inboxEpoch(ctx),
    ]);
  } catch (error) {
    // The pilot closed after the Ticket committed: skip alerts. Anything else is a real failure.
    if (error instanceof Error && (error.message === "PILOT_UNAVAILABLE" || error.message === "PILOT_CAPABILITY_DISABLED")) return;
    throw error;
  }
  if (!project || (project.inboxVisibilityVersion ?? 0) !== args.projectVisibilityVersion) return;
  if (currentEpoch !== args.pilotEpoch) return;
  const existing = await ctx.db.query("staffInbox").withIndex("by_ticket",
    q => q.eq("ticketId", ticket._id)).collect();
  const delivered = new Set(existing.filter(row => row.category === "intake").map(row => row.staffId));
  const epoch = epochStamp(currentEpoch);
  for (const member of intake) {
    if (delivered.has(member.staffId)) continue;
    if (!(await routingStaffById(ctx, member.staffId))?.active) continue;
    const preference = await staffPreferences(ctx, ticket.projectId, member.staffId);
    if (!categoryEnabled(preference, "intake")) continue;
    await addItem(ctx, {
      projectVisibilityVersion: project.inboxVisibilityVersion ?? 0, projectId: ticket.projectId, ticketId: ticket._id, category: "intake",
      staffId: member.staffId, intakeMembership: member._id,
      visibilityVersion: ticket.inboxVisibilityVersion ?? 0, preferenceGeneration: generation(preference, "intake"), ...epoch,
    });
    delivered.add(member.staffId);
  }
}

/**
 * Loads the recipient's current Project, preferences and epoch once. An item
 * displays, counts and marks read only inside the interval it was created in:
 * same epoch, Project and Ticket visibility, preference generation (with the
 * category still enabled), intake membership row, and assignment interval.
 * Returns what the item is about: its Ticket, or for an item without one the
 * notice or the LINE suggestions, which have their own way to stop mattering.
 */
export async function staffInboxReader(ctx: Reader, projectId: Id<"projects">, staffId: string) {
  const [project, preference, epoch] = await Promise.all([
    activeDeploymentProject(ctx, projectId), staffPreferences(ctx, projectId, staffId), inboxEpoch(ctx),
  ]);
  // One Ticket often has several items, and a Ticket row can be large.
  const ticketOf = readOnce((id: Id<"tickets">) => ctx.db.get(id));
  const waits = readOnce((id: Id<"projects">) => suggestionWaits(ctx, id));
  return async (item: Doc<"staffInbox">) => {
    if (!project || item.staffId !== staffId || item.projectId !== projectId || item.pilotEpoch !== epoch
      || item._creationTime < Date.now() - inboxRetentionMs
      || !categoryEnabled(preference, item.category) || item.preferenceGeneration !== generation(preference, item.category)
      || item.projectVisibilityVersion !== (project.inboxVisibilityVersion ?? 0)) return null;
    // A reply item delivered through the intake team stays tied to that membership row.
    if (item.category === "intake" || item.intakeMembership) {
      const member = item.intakeMembership && await ctx.db.get(item.intakeMembership);
      if (!member || member.staffId !== staffId || member.projectId !== item.projectId) return null;
    }
    // How many ended unread stays to be read. That some wait is said only while one does.
    if (item.kind === "line_waiting") return item.ended !== undefined || await waits(projectId) ? { lineSuggestions: item.ended === undefined ? "waiting" as const : "ended" as const } : null;
    if (item.kind === "line_question") {
      // How many ran out stays to be read.
      if (item.ended !== undefined) return { unanswered: item.ended };
      // Gone as soon as somebody answered it, it was taken back or its day is over.
      const question = await ctx.db.get(item.questionId!);
      return question?.state === "waiting" && question.expiresAt > Date.now() ? { question } : null;
    }
    if (!item.ticketId) return item.noticeId ? await openPromise(ctx, item.noticeId, projectId)
      : item.reportMonth === undefined ? null : await waitingReports(ctx, projectId, item.reportMonth);
    const ticket = await ticketOf(item.ticketId);
    if (!ticket || ticket.projectId !== item.projectId || ticket.lifecycle !== "active" ||
      (ticket.inboxVisibilityVersion ?? 0) !== item.visibilityVersion) return null;
    if (item.category === "nudge" && await staleNudge(ctx, item, ticket)) return null;
    if (forOwners(item.kind) && (await routingStaffById(ctx, staffId))?.role !== "owner") return null;
    // Gone while the note is deleted or no longer names them; Undo brings it back.
    if (item.category === "mention") {
      const note = await ctx.db.get(item.noteId!);
      if (!note || note.deletedAt !== undefined || !note.mentions.includes(staffId)) return null;
    }
    if ((item.category === "reply" || item.category === "nudge") && ticket.assigneeStaffId !== staffId && item.kind !== "price_ok"
      && !(item.kind === "price_change" && ticket.quote?.price?.by === staffId)) {
      // With an active assignee only they see it; otherwise the current intake team does.
      if (ticket.assigneeStaffId && (await routingStaffById(ctx, ticket.assigneeStaffId))?.active) return null;
      const member = item.kind === "untaken_owner" || await ctx.db.query("projectIntakeStaff").withIndex("by_project_staff",
        q => q.eq("projectId", projectId).eq("staffId", staffId)).first();
      if (!member) return null;
    }
    // A later reassignment back to this person starts a new interval with its own item.
    if (item.category === "assignment" && (ticket.assigneeStaffId !== staffId
      || item.assignmentEventId === undefined || ticket.assigneeEventId !== item.assignmentEventId)) return null;
    return ticket;
  };
}

export async function visibleStaffInboxTicket(ctx: Reader, item: Doc<"staffInbox">, staffId: string) {
  return (await staffInboxReader(ctx, item.projectId, staffId))(item);
}

// The Owner-facing operation validates both IDs against the active staff roster.
// Preserve rows that stay designated so their current visibility interval continues.
export async function replaceIntakeTeam(ctx: MutationCtx, projectId: Id<"projects">, staffIds: string[]) {
  const wanted = new Set(staffIds);
  if (wanted.size !== staffIds.length || wanted.size > ROUTING_LIMITS.staff) throw new Error("INVALID_INTAKE_TEAM");
  const current = await ctx.db.query("projectIntakeStaff").withIndex("by_project_staff", q => q.eq("projectId", projectId)).collect();
  for (const member of current) {
    if (!wanted.delete(member.staffId)) await ctx.db.delete(member._id);
  }
  for (const staffId of Array.from(wanted)) await ctx.db.insert("projectIntakeStaff", { projectId, staffId });
}
