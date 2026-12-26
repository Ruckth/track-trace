/**
 * "Can you still work?", asked in the answer to a new issue and answered with one tap. "No" makes the
 * issue urgent and reminds the team. It never touches an urgency staff have set. See docs/line-bots.md.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { heading, lineStatus, lineTexts, textMessage, workMessage, type LineMessage, type LineTap } from "../../shared/line-messages";
import { issueOf } from "./line_compose";
import { chatLink, chatMaySee } from "./line_news";
import { lineSession } from "./line_people";
import { chatOwner, note, type Said, type Talking } from "./line_talk";
import { notifyStaffNudge } from "./staff_inbox";
import { applyTicketChange, recordTicketEvent } from "./tickets";

export const WORK_MS = 24 * 60 * 60_000;
export const CANNOT_WORK_URGENCY = 90;

export const workSettings = (ctx: Pick<QueryCtx, "db">, projectId: Id<"projects">) =>
  ctx.db.query("lineWorkQuestions").withIndex("by_project", q => q.eq("projectId", projectId)).unique();

/** The answer to a new issue, with the question. Nothing where the Project switched it off. */
async function askToWork(ctx: MutationCtx, { chat, bot, project }: Talking, ticket: Doc<"tickets">, extra?: string): Promise<LineMessage | undefined> {
  const settings = await workSettings(ctx, project._id);
  if (settings?.off) return undefined;
  const texts = lineTexts[bot.locale];
  const id = await ctx.db.insert("lineWorkAsks", { chatId: chat._id, joinedAt: chat.joinedAt, ticketId: ticket._id, askedAt: Date.now() });
  return workMessage(texts, issueOf(ticket), id, settings?.[bot.locale] ?? texts.canWork, extra);
}

/** The answer to a new issue, whichever way the bot opened it. `left`: a file of the message could not come along. */
export async function openedMessage(ctx: MutationCtx, talking: Talking, ticket: Doc<"tickets">, left: boolean): Promise<LineMessage> {
  const texts = lineTexts[talking.bot.locale], extra = left ? texts.fileLeftOut : undefined;
  return await askToWork(ctx, talking, ticket, extra)
    ?? textMessage([heading(issueOf(ticket)), texts.sentToTeam, extra].filter(Boolean).join("\n"));
}

/** Staff have the last word on urgency, also when they took it off again. */
async function urgencyIsStaffs(ctx: MutationCtx, ticket: Doc<"tickets">) {
  return ticket.urgencyScore !== undefined || !!await ctx.db.query("ticketEvents").withIndex("by_ticket", q => q.eq("ticketId", ticket._id))
    .filter(q => q.or(q.eq(q.field("action"), "urgency_changed"), q.eq(q.field("action"), "urgency_undone"))).first();
}

export async function workTapped(
  ctx: MutationCtx, { chat, bot }: Talking, senderDigest: string | undefined, tap: Extract<LineTap, { kind: "work" }>,
): Promise<Said | undefined> {
  const id = ctx.db.normalizeId("lineWorkAsks", tap.id), asked = id && await ctx.db.get(id);
  // A button that belongs to another chat gets no answer at all.
  if (!asked || asked.chatId !== chat._id || asked.joinedAt !== chat.joinedAt) return undefined;
  const ticket = await ctx.db.get(asked.ticketId);
  if (!ticket || !chatMaySee(chat, await chatLink(ctx, ticket._id), ticket)) return undefined;
  // "No" ends it, and a second "Yes" says nothing. "Yes" leaves room for somebody who cannot work after all.
  if (asked.answeredAt !== undefined || (tap.works && asked.yesAt !== undefined)) return undefined;
  const texts = lineTexts[bot.locale], owner = await chatOwner(ctx, chat), now = Date.now();
  if (!owner || ticket.ownerCustomerId !== owner._id || now >= asked.askedAt + WORK_MS) return note(ticket, texts.closed);
  if (ticket.status === "done") return note(ticket, texts[lineStatus(ticket.status)]);
  await ctx.db.patch(asked._id, tap.works ? { yesAt: now } : { answeredAt: now });
  const { person, session } = await lineSession(ctx, chat, owner, senderDigest ?? "unknown");
  const author = { sessionId: session._id, actorRole: "customer" as const, actorCustomerId: owner._id, createdVia: "line" as const };
  await recordTicketEvent(ctx, { ticketId: ticket._id, action: tap.works ? "can_work" : "cannot_work", ...author, createdAt: now });
  let told = false;
  if (!tap.works) {
    if (!await urgencyIsStaffs(ctx, ticket)) await applyTicketChange(ctx, {
      doc: ticket, expectedVersion: ticket.version, changes: { urgencyScore: CANNOT_WORK_URGENCY }, action: "urgency_changed", author, now,
    });
    told = await notifyStaffNudge(ctx, (await ctx.db.get(ticket._id))!, "cannot_work");
  }
  // "We've told the team" only when a reminder reached somebody.
  return note(ticket, told ? texts.workTold : texts.workNoted, person._id);
}
