/**
 * Whose turn it is and what the Ticket's preview says, worked out from what was
 * actually said. A withdrawn question or an undone answer or status change then
 * leaves nothing behind, because no copy of an earlier state is kept.
 */

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { answerText, STORED_ANSWER_WORDS, type AskAnswer, type AskQuestion } from "../../shared/customer-asks";
import { ticketExcerpt } from "./reads";

type Ctx = QueryCtx | MutationCtx;
type Ask = Doc<"customerAsks">;
type Event = Doc<"ticketEvents">;
type LatestReply = NonNullable<Doc<"tickets">["latestReply"]>;

/** Events read back when looking for the start of Waiting. */
const EVENT_SCAN = 200;

export async function latestStaffRequest(ctx: Ctx, id: Id<"tickets">) {
  return await ctx.db.query("ticketMessages").withIndex("by_ticket_role_request_reply", q =>
    q.eq("ticketId", id).eq("role", "staff").eq("requestReply", true)).order("desc").first();
}

/** The change that put the Ticket in Waiting, passing over changes since undone. `undoing` is about to be. */
export async function waitingStart(ctx: Ctx, ticketId: Id<"tickets">, undoing?: Id<"ticketEvents">): Promise<Event | null> {
  let undone = undoing;
  let read = 0;
  for await (const event of ctx.db.query("ticketEvents").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).order("desc")) {
    if (++read > EVENT_SCAN) return null;
    if (undone) {
      if (event._id === undone) undone = undefined;
    } else if (event.action === "status_undone") undone = event.sourceEventId;
    else if (event.after?.status === "waiting" && event.before?.status !== "waiting") return event;
  }
  return null;
}

const saidAt = (ask: Ask) => ask.changedAt ?? ask.answeredAt!;

/** A written request still owed, or that the customer has said something since the Ticket started waiting. */
async function turnFlags(ctx: Ctx, ticketId: Id<"tickets">, asks: Ask[], undoing?: Id<"ticketEvents">) {
  const [start, request, customerMessage] = await Promise.all([
    waitingStart(ctx, ticketId, undoing), latestStaffRequest(ctx, ticketId),
    ctx.db.query("ticketMessages").withIndex("by_ticket_role_request_reply", q =>
      q.eq("ticketId", ticketId).eq("role", "customer")).order("desc").filter(q => q.neq(q.field("late"), true)).first(),
  ]);
  // Rows written by one mutation share its clock, so messages compare with the event's own creation time.
  const since = start?._creationTime ?? 0;
  if (request && request._creationTime >= since && !(customerMessage && customerMessage._creationTime > request._creationTime)) {
    return { awaitingCustomer: true };
  }
  const answered = (customerMessage && customerMessage._creationTime >= since)
    || asks.some(ask => ask.state === "answered" && ask.usedAt === undefined && saidAt(ask) >= (start?.createdAt ?? 0));
  return { awaitingCustomer: false, ...(answered ? { answeredCustomerRequest: true } : {}) };
}

const answersExcerpt = (questions: AskQuestion[], answers: AskAnswer[]) => ticketExcerpt(answers.flatMap(answer => {
  const question = questions.find(item => item.id === answer.questionId)!;
  const text = answer.choices || answer.text ? answerText(question, answer, STORED_ANSWER_WORDS) : answer.note;
  return text ? [text] : [];
}).join(" · ") || STORED_ANSWER_WORDS.none);

/** In LINE the account is the chat's, not the writer's. */
async function writtenBy(ctx: Ctx, row: { customerId?: Id<"customers"> }, sessionId: Id<"sessionAdmissions">) {
  return !row.customerId ? {} : (await ctx.db.get(sessionId))?.method === "line" ? { from: row.customerId, inLine: true as const } : { from: row.customerId };
}

/** The newest message or answer that still counts. */
async function preview(ctx: Ctx, ticketId: Id<"tickets">, asks: Ask[]): Promise<Omit<LatestReply, "awaitingCustomer"> | undefined> {
  const byId = new Map(asks.map(ask => [ask._id, ask]));
  let message: Omit<LatestReply, "awaitingCustomer"> | undefined;
  for await (const row of ctx.db.query("ticketMessages").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).order("desc")) {
    const ask = row.askId && byId.get(row.askId);
    if (ask?.state === "withdrawn") continue;
    const photos = row.mediaKeys?.length ? (await ctx.db.get(ticketId))?.media.filter(file => row.mediaKeys!.includes(file.key) && file.type.startsWith("image/")).length : 0;
    message = {
      role: row.role, at: ask?.sentAt ?? Math.floor(row._creationTime), excerpt: ticketExcerpt(row.body),
      ...(photos ? { photos } : {}),
      ...(row.link ? { hasLink: true } : {}),
      ...await writtenBy(ctx, row, row.authorSessionId),
    };
    break;
  }
  const answered = asks.filter(ask => ask.state === "answered").sort((a, b) => saidAt(b) - saidAt(a))[0];
  if (!answered || (message && message.at > saidAt(answered))) return message;
  const [set, row] = await Promise.all([
    ctx.db.query("questionSets").withIndex("by_ask", q => q.eq("askId", answered._id)).unique(),
    ctx.db.query("questionAnswers").withIndex("by_ask", q => q.eq("askId", answered._id)).unique(),
  ]);
  return { role: "customer", at: saidAt(answered), excerpt: answersExcerpt(set?.questions ?? [], row?.answers ?? []), fromAnswers: true, ...(row ? await writtenBy(ctx, row, row.sessionId) : {}) };
}

/** `latestReply` as it should read now. Only a waiting Ticket carries a turn. */
export async function currentReply(ctx: Ctx, ticket: { _id: Id<"tickets">; status: Doc<"tickets">["status"] }, asks: Ask[],
  undoing?: Id<"ticketEvents">): Promise<LatestReply | undefined> {
  const [reply, flags] = await Promise.all([
    preview(ctx, ticket._id, asks),
    ticket.status === "waiting" ? turnFlags(ctx, ticket._id, asks, undoing) : { awaitingCustomer: false },
  ]);
  return reply && { ...reply, ...flags };
}
