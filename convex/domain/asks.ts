/**
 * Customer questions: drafting, sending, answering and the "Is it fixed?" check.
 * Only an active Ticket with a customer in a usable Project takes part,
 * and anything a caller may not see is ASK_UNAVAILABLE.
 */

import { todayKeys } from "../../shared/ticket-queue";
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { actorFields, assertCustomerActor, assertStaffActor, hasCustomer, ownsTicket, type LiveActor } from "../authz";
import { askAnswerValidator, askQuestionValidator } from "../ask_schema";
import {
  answerText, ASK_LIMITS, ASK_UNSURE, normalizeAnswers, normalizeQuestions, questionProblems, STORED_ANSWER_WORDS, yesNoQuestions,
  type AskAnswer, type AskQuestion,
} from "../../shared/customer-asks";
import { requireCurrentVersion, ticketCustomerQueueGroup } from "../../shared/ticket-state";
import { hashTicketRequest, normalizeRequestId } from "../ticket_requests";
import { askQuestions, openAskSummaries, ticketAsks } from "./ask_hooks";
import { onPricedPage, priceRule } from "./ask_price";
import { PAGE_START, PAGE_START_YES, priceAccepted } from "../../shared/page-questions";
import { PRICE_ASK } from "../../shared/request";
import { dropUnreadAskAlerts, dropUnreadUpdate, recordCustomerAlert, unreadAskAlerts } from "./inbox";
import { customerWriterReader, isColleague } from "./businesses";
import { queueLineNews } from "./line_news";
import { lineWriterReader } from "./line_people";
import { notifyStaffReply, undoStaffReply } from "./staff_inbox";
import { readableTicket } from "./operations";
import { findUsableProject } from "./projects";
import { applyTicketChange } from "./tickets";
import { currentReply, waitingStart } from "./turn";
import { mutationOperation, queryOperation } from "./operation";

type Ask = Doc<"customerAsks">;
type Ticket = Doc<"tickets">;
type Caller = LiveActor;

const DAY = 86_400_000;
const ANSWERED_WITH_SETS = 5;

const unavailable = () => new Error("ASK_UNAVAILABLE");

/** An active Ticket of a customer that the caller may use, or null. */
async function eligibleTicket(ctx: QueryCtx | MutationCtx, actor: Caller, id: Id<"tickets">) {
  const ticket = await readableTicket(ctx, actor, id);
  return ticket?.lifecycle === "active" && hasCustomer(ticket) && await findUsableProject(ctx, actor, ticket.projectId)
    ? ticket : null;
}

async function requireTicket(ctx: QueryCtx | MutationCtx, actor: Caller, id: Id<"tickets">) {
  const ticket = await eligibleTicket(ctx, actor, id);
  if (!ticket) throw unavailable();
  return ticket;
}

/** A price asked of another customer stays theirs, also after the Ticket went on. The person it was asked of takes it along. */
const othersPrice = ({ priceFor }: Ask, ticket: Ticket) => !!priceFor && priceFor.customerId !== ticket.ownerCustomerId
  && (priceFor.businessId === undefined || priceFor.businessId !== ticket.businessId);

/** Customers never see drafts. */
async function requireAsk(ctx: QueryCtx | MutationCtx, actor: Caller, id: Id<"customerAsks">) {
  const ask = await ctx.db.get(id);
  const ticket = ask && await eligibleTicket(ctx, actor, ask.ticketId);
  if (!ask || !ticket || (actor.role === "customer" && (ask.state === "draft" || othersPrice(ask, ticket)))) throw unavailable();
  return { ask, ticket };
}

function answersRow(ctx: QueryCtx | MutationCtx, askId: Id<"customerAsks">) {
  return ctx.db.query("questionAnswers").withIndex("by_ask", q => q.eq("askId", askId)).unique();
}

async function patchTurn(ctx: MutationCtx, ticket: Ticket, patch: Partial<Pick<Ticket, "openAsks" | "customerCheck" | "latestReply">>) {
  await ctx.db.patch(ticket._id, { ...patch, customerQueueGroup: ticketCustomerQueueGroup({ ...ticket, ...patch }), ...todayKeys({ ...ticket, ...patch }) });
}

/** After a question or answer changes, the Ticket's copies of them follow. */
async function syncTurn(ctx: MutationCtx, ticketId: Id<"tickets">) {
  const ticket = (await ctx.db.get(ticketId))!;
  await patchTurn(ctx, ticket, {
    openAsks: await openAskSummaries(ctx, ticketId),
    latestReply: await currentReply(ctx, ticket, await ticketAsks(ctx, ticketId)),
  });
}

function checkNeededBy(neededBy: number | undefined) {
  if (neededBy !== undefined && (!Number.isSafeInteger(neededBy) || neededBy <= 0
    || neededBy > Date.now() + (ASK_LIMITS.neededByDays + 1) * DAY)) throw new Error("ASK_INVALID");
}

function cleanTitle(title: string) {
  const text = title.trim();
  if (text.length > ASK_LIMITS.title) throw new Error("ASK_TOO_LARGE");
  return text;
}

function requireRoom(asks: Ask[], draft: boolean) {
  if (asks.length >= ASK_LIMITS.asksPerTicket
    // Drafts of a page are counted with the pages.
    || (draft && asks.filter(ask => ask.state === "draft" && !ask.pageId).length >= ASK_LIMITS.draftsPerTicket)) throw new Error("ASK_LIMIT");
}

/** Create retries compare the immutable input that made the row. */
async function createReplay(ctx: MutationCtx, ticketId: Id<"tickets">, requestId: string, inputDigest: string, staffId: Id<"staff"> | undefined) {
  const previous = await ctx.db.query("customerAsks").withIndex("by_ticket_request", q =>
    q.eq("ticketId", ticketId).eq("requestId", requestId)).first();
  if (previous && (previous.inputDigest !== inputDigest || previous.createdByStaffId !== staffId)) throw new Error("REQUEST_ID_CONFLICT");
  return previous;
}

const digest = async (input: unknown) => (await hashTicketRequest(JSON.stringify(input))).inputDigest;

async function insertAsk(ctx: MutationCtx, ticket: Ticket, input: {
  kind: Ask["kind"]; title: string; questions: AskQuestion[]; neededBy?: number; requestId: string; inputDigest: string; fromStep?: true; pageId?: Id<"ticketPages">;
  createdByStaffId?: Id<"staff">; price?: Ask["price"]; priceFor?: Ask["priceFor"];
}) {
  const now = Date.now();
  const { questions, neededBy, ...row } = input;
  const askId = await ctx.db.insert("customerAsks", {
    ...row, ...(neededBy === undefined ? {} : { neededBy }), ticketId: ticket._id, projectId: ticket.projectId,
    state: "draft", questionCount: questions.length, revision: 1, createdAt: now, updatedAt: now,
  });
  await ctx.db.insert("questionSets", { askId, ticketId: ticket._id, questions });
  return (await ctx.db.get(askId))!;
}

export type StaffWrite = MutationCtx & { actor: Caller; session: Doc<"sessionAdmissions"> };

/** Sends a draft: the Ticket waits, the conversation gains one post and the customer hears about it. A page and its questions are one post. */
async function deliver(ctx: StaffWrite, ticket: Ticket, ask: Ask, questions: AskQuestion[],
  post?: { body: string; link: { kind: "page"; pageId: Id<"ticketPages"> }; requestId: string }) {
  if (ticket.status === "done") throw new Error("TICKET_RESOLVED");
  if (ask.neededBy !== undefined && ask.neededBy < Date.now()) throw new Error("ASK_INVALID");
  if ((ticket.openAsks?.length ?? 0) >= ASK_LIMITS.openPerTicket) throw new Error("ASK_LIMIT");
  if (questionProblems(questions).length) throw new Error("ASK_INCOMPLETE");
  const { actor, session } = ctx;
  const now = Date.now();
  let doc = ticket;
  if (doc.status !== "waiting") {
    await applyTicketChange(ctx, {
      doc, expectedVersion: doc.version, changes: { status: "waiting" }, action: "status_changed",
      // The question itself is the news; a second "Waiting" item would only repeat it.
      author: { sessionId: session._id, ...actorFields(actor) }, now, silentForCustomer: true,
    });
    doc = (await ctx.db.get(doc._id))!;
  }
  const title = ask.title || Array.from(questions[0].prompt).slice(0, ASK_LIMITS.title).join("");
  const body = ask.kind === "yesno" ? questions[0].prompt : title;
  const messageId = await ctx.db.insert("ticketMessages", {
    ticketId: doc._id, role: "staff", authorSessionId: session._id, staffId: actor.staffId,
    body, requestId: `ask:${ask._id}`, ...post, requestReply: false, askId: ask._id,
  });
  // A page that was taken back can be shared again, and then its questions are new.
  await ctx.db.patch(ask._id, { state: "open", title, messageId, sentAt: now, updatedAt: now,
    firstOpenedAt: undefined, remindedAt: undefined, withdrawnAt: undefined, withdrawnReason: undefined, withdrawnAlerts: undefined, withdrawnTo: undefined });
  await syncTurn(ctx, doc._id);
  await recordCustomerAlert(ctx, doc, { kind: "ask", askId: ask._id });
  return { id: ask._id, revision: ask.revision, state: "open" as const, messageId, moved: { from: ticket.version, to: doc.version } };
}

const sent = (ask: Ask) => ({ id: ask._id, revision: ask.revision, state: ask.state, messageId: ask.messageId!, moved: undefined });

export const saveDraft = mutationOperation({
  args: {
    ticketId: v.id("tickets"), id: v.optional(v.id("customerAsks")), title: v.string(),
    questions: v.array(askQuestionValidator), neededBy: v.optional(v.number()),
    expectedRevision: v.optional(v.number()), requestId: v.string(),
  },
  handler: async (ctx, args) => {
    assertStaffActor(ctx.actor);
    const ticket = await requireTicket(ctx, ctx.actor, args.ticketId);
    const title = cleanTitle(args.title);
    const questions = normalizeQuestions(args.questions);
    const { neededBy } = args;
    checkNeededBy(neededBy);
    if (args.id === undefined) {
      const requestId = normalizeRequestId(args.requestId);
      const inputDigest = await digest({ kind: "questions", title, questions, neededBy: neededBy ?? null });
      const previous = await createReplay(ctx, ticket._id, requestId, inputDigest, ctx.actor.staffId);
      // The caller knows only what it created, so a colleague's later edit still conflicts.
      if (previous) return { id: previous._id, revision: 1, state: previous.state };
      requireRoom(await ticketAsks(ctx, ticket._id), true);
      const ask = await insertAsk(ctx, ticket, {
        kind: "questions", title, questions, neededBy, requestId, inputDigest, createdByStaffId: ctx.actor.staffId,
      });
      return { id: ask._id, revision: ask.revision, state: ask.state };
    }
    const ask = await ctx.db.get(args.id);
    if (!ask || ask.ticketId !== ticket._id) throw unavailable();
    if (ask.pageId) throw new Error("ASK_PAGE_PRIVATE");
    if (ask.state !== "draft" || ask.kind !== "questions" || args.expectedRevision !== ask.revision) throw new Error("ASK_CONFLICT");
    const set = (await ctx.db.query("questionSets").withIndex("by_ask", q => q.eq("askId", ask._id)).unique())!;
    const unchanged = ask.title === title && ask.neededBy === neededBy
      && JSON.stringify(normalizeQuestions(set.questions)) === JSON.stringify(questions);
    if (unchanged) return { id: ask._id, revision: ask.revision, state: ask.state };
    const revision = ask.revision + 1;
    await ctx.db.patch(ask._id, { title, neededBy, questionCount: questions.length, revision, updatedAt: Date.now() });
    await ctx.db.patch(set._id, { questions });
    return { id: ask._id, revision, state: ask.state };
  },
});

async function removeDraft(ctx: MutationCtx, ask: Ask) {
  const set = await ctx.db.query("questionSets").withIndex("by_ask", q => q.eq("askId", ask._id)).unique();
  if (set) await ctx.db.delete(set._id);
  await ctx.db.delete(ask._id);
}

export const deleteDraft = mutationOperation({
  args: { id: v.id("customerAsks") },
  handler: async (ctx, args) => {
    assertStaffActor(ctx.actor);
    const { ask } = await requireAsk(ctx, ctx.actor, args.id);
    if (ask.pageId) throw new Error("ASK_PAGE_PRIVATE");
    if (ask.state !== "draft") throw new Error("ASK_CONFLICT");
    await removeDraft(ctx, ask);
    return null;
  },
});
export const send = mutationOperation({
  args: { id: v.id("customerAsks"), expectedRevision: v.number() },
  handler: async (ctx, args) => {
    assertStaffActor(ctx.actor);
    const { ask, ticket } = await requireAsk(ctx, ctx.actor, args.id);
    if (args.expectedRevision !== ask.revision) throw new Error("ASK_CONFLICT");
    if (ask.state === "open") return sent(ask);
    if (ask.pageId) throw new Error("ASK_PAGE_PRIVATE");
    if (ask.state !== "draft") throw new Error("ASK_CONFLICT");
    return await deliver(ctx, ticket, ask, await askQuestions(ctx, ask._id));
  },
});

export const sendYesNo = mutationOperation({
  args: { ticketId: v.id("tickets"), prompt: v.string(), neededBy: v.optional(v.number()), requestId: v.string() },
  handler: async (ctx, args) => {
    assertStaffActor(ctx.actor);
    const ticket = await requireTicket(ctx, ctx.actor, args.ticketId);
    const questions = normalizeQuestions(yesNoQuestions(args.prompt));
    const prompt = questions[0].prompt;
    if (!prompt) throw new Error("ASK_INCOMPLETE");
    checkNeededBy(args.neededBy);
    const requestId = normalizeRequestId(args.requestId);
    const inputDigest = await digest({ kind: "yesno", prompt, neededBy: args.neededBy ?? null });
    const previous = await createReplay(ctx, ticket._id, requestId, inputDigest, ctx.actor.staffId);
    if (previous) return sent(previous);
    requireRoom(await ticketAsks(ctx, ticket._id), false);
    const ask = await insertAsk(ctx, ticket, {
      kind: "yesno", title: Array.from(prompt).slice(0, ASK_LIMITS.title).join(""), questions,
      neededBy: args.neededBy, requestId, inputDigest, createdByStaffId: ctx.actor.staffId,
    });
    return await deliver(ctx, ticket, ask, questions);
  },
});

async function withdrawOpen(ctx: StaffWrite, ticketId: Id<"tickets">, askId: Id<"customerAsks">) {
  const now = Date.now();
  const { alerts: withdrawnAlerts, people: withdrawnTo } = await dropUnreadAskAlerts(ctx, ticketId, [askId]);
  await ctx.db.patch(askId, { state: "withdrawn", withdrawnReason: "staff", withdrawnAt: now, withdrawnAlerts, withdrawnTo, updatedAt: now });
  await settleTurn(ctx, ticketId, now);
  return now;
}

/** After a question ends, the Ticket's copies follow, and a Ticket that waited only for questions goes back to work. */
async function settleTurn(ctx: StaffWrite, ticketId: Id<"tickets">, now: number) {
  await syncTurn(ctx, ticketId);
  const doc = (await ctx.db.get(ticketId))!;
  if (doc.status !== "waiting" || doc.openAsks || doc.latestReply?.awaitingCustomer || doc.latestReply?.answeredCustomerRequest) return;
  // Only the questions made the Ticket wait, and nothing the customer said since is still to be read: put it back.
  const start = await waitingStart(ctx, doc._id);
  if (start?.before && (await ticketAsks(ctx, doc._id)).some(row => row.sentAt === start.createdAt)) await applyTicketChange(ctx, {
    doc, restoring: true, expectedVersion: doc.version, changes: { status: start.before.status }, action: "status_changed",
    author: { sessionId: ctx.session._id, ...actorFields(ctx.actor) }, now,
  });
}

export const withdraw = mutationOperation({
  args: { id: v.id("customerAsks") },
  handler: async (ctx, args) => {
    assertStaffActor(ctx.actor);
    const { ask, ticket } = await requireAsk(ctx, ctx.actor, args.id);
    if (ask.state === "withdrawn") return null;
    if (ask.state !== "open") throw new Error("ASK_CONFLICT");
    const withdrawnAt = await withdrawOpen(ctx, ticket._id, ask._id);
    return { version: (await ctx.db.get(ticket._id))!.version, withdrawnAt };
  },
});

/** Undo for a withdrawal: the same question is open again, and a Ticket it had sent back to work waits again. */
export const undoWithdraw = mutationOperation({
  // On a Ticket that waits already, a withdrawal leaves the version as it was, so its own time names it.
  args: { id: v.id("customerAsks"), expectedVersion: v.number(), withdrawnAt: v.number() },
  handler: async (ctx, args) => {
    assertStaffActor(ctx.actor);
    const { ask, ticket } = await requireAsk(ctx, ctx.actor, args.id);
    requireCurrentVersion(ticket, args.expectedVersion);
    if (ask.state === "open") return { version: ticket.version };
    // An old price is not asked again. The Undo of the price step that withdrew it goes through `reopenPrice`.
    if (ask.price && ticket.quote?.askId !== ask._id) throw new Error("ASK_CONFLICT");
    return await reopen(ctx, ticket, ask, args.withdrawnAt);
  },
});

async function reopen(ctx: StaffWrite, ticket: Ticket, ask: Ask, withdrawnAt: number) {
  if (ask.state !== "withdrawn" || ask.withdrawnReason !== "staff" || ask.withdrawnAt !== withdrawnAt || ticket.status === "done") throw new Error("ASK_CONFLICT");
  // A question sent since took its place.
  if ((await ticketAsks(ctx, ticket._id)).some(row => row.sentAt !== undefined && row.sentAt > withdrawnAt)) throw new Error("ASK_CONFLICT");
  if (ask.fromStep) {
    // A step that has moved on, or asked again, has let go of this question.
    const plan = await ctx.db.query("ticketStepPlans").withIndex("by_ticket", q => q.eq("ticketId", ticket._id)).unique();
    if (!plan?.asks?.includes(ask._id)) throw new Error("ASK_CONFLICT");
  }
  if ((ticket.openAsks?.length ?? 0) >= ASK_LIMITS.openPerTicket) throw new Error("ASK_LIMIT");
  const now = Date.now();
  // The withdrawal's own step back to work. A price step writes its history after it, so it need not be the last line.
  const latest = await ctx.db.query("ticketEvents").withIndex("by_ticket", q => q.eq("ticketId", ticket._id)).order("desc").take(10);
  const settled = latest.find(event => event.action === "status_changed" && event.createdAt === ask.withdrawnAt && event.before?.status === "waiting");
  if (settled && settled.after?.status === ticket.status) {
    await applyTicketChange(ctx, {
      doc: ticket, expectedVersion: ticket.version, changes: { status: "waiting" }, action: "status_undone",
      author: { sessionId: ctx.session._id, ...actorFields(ctx.actor) }, sourceEventId: settled._id, now, silentForCustomer: true,
    });
    await dropUnreadUpdate(ctx, ticket._id, settled._id);
  }
  await ctx.db.patch(ask._id, { state: "open", withdrawnReason: undefined, withdrawnAt: undefined, withdrawnAlerts: undefined, withdrawnTo: undefined, updatedAt: now });
  await syncTurn(ctx, ticket._id);
  const doc = (await ctx.db.get(ticket._id))!;
  for (const kind of ask.withdrawnAlerts ?? []) await recordCustomerAlert(ctx, doc, { kind, askId: ask._id }, ask.withdrawnTo);
  // The LINE chat may have missed a question that was open for a few seconds only.
  await queueLineNews(ctx, doc, { kind: "ask", ask });
  return { version: doc.version };
}

const ownAsk = async (ctx: QueryCtx | MutationCtx, page: Doc<"ticketPages">) => (await ticketAsks(ctx, page.ticketId)).find(ask => ask.pageId === page._id);

/** The questions of a plan wait with it. They exist from the moment the page does, so sharing never finds them missing. */
export async function draftForPage(ctx: StaffWrite, ticket: Ticket, pageId: Id<"ticketPages">, input: { title: string; questions: AskQuestion[] }) {
  requireRoom(await ticketAsks(ctx, ticket._id), false);
  const title = cleanTitle(input.title), questions = normalizeQuestions(input.questions);
  await insertAsk(ctx, ticket, {
    kind: "questions", title, questions, requestId: `page:${pageId}`, inputDigest: await digest(questions), createdByStaffId: ctx.actor.staffId, pageId,
  });
}

/** What a page would ask when it is shared now; nothing while its questions are open or answered. */
export async function askToSend(ctx: MutationCtx, page: Doc<"ticketPages">) {
  const ask = await ownAsk(ctx, page);
  return ask && (ask.state === "draft" || ask.state === "withdrawn") ? ask : undefined;
}

/** Page and questions go out together, as one message and one alert. */
export async function sendForPage(ctx: StaffWrite, ticket: Ticket, ask: Ask, post: { body: string; requestId: string }) {
  return await deliver(ctx, ticket, ask, await askQuestions(ctx, ask._id), { ...post, link: { kind: "page", pageId: ask.pageId! } });
}

/** The page closes, and its questions with it. An answer stands on what the customer saw, so then the page stays. */
export async function endPageAsk(ctx: StaffWrite, page: Doc<"ticketPages">, removed: boolean) {
  const ask = await ownAsk(ctx, page);
  if (ask?.state === "answered") throw new Error("PAGE_ANSWERED");
  if (ask?.state === "draft" && removed) await removeDraft(ctx, ask);
  return ask?.state === "open" ? await withdrawOpen(ctx, page.ticketId, ask._id) : undefined;
}

const setOf = async (ctx: MutationCtx, askId: Id<"customerAsks">) => (await ctx.db.query("questionSets").withIndex("by_ask", q => q.eq("askId", askId)).unique())!;

/** A new version of a page brings its own questions. What the customer is reading, or has answered, never changes under them. */
export async function replacePageAsk(ctx: StaffWrite, ticket: Ticket, page: Doc<"ticketPages">, input: { title: string; questions: AskQuestion[] } | undefined) {
  const ask = await ownAsk(ctx, page);
  if (!ask) return input && await draftForPage(ctx, ticket, page._id, input);
  const questions = input && normalizeQuestions(input.questions), set = await setOf(ctx, ask._id);
  if (ask.state === "open") {
    if (JSON.stringify(normalizeQuestions(set.questions)) !== JSON.stringify(questions)) throw new Error("PAGE_ASK_OPEN");
  } else if (questions) {
    const now = Date.now();
    // The new time closes the Undo of an earlier take-back: it would open other questions than the ones it closed.
    await ctx.db.patch(ask._id, { title: cleanTitle(input.title), questionCount: questions.length, inputDigest: await digest(questions), revision: ask.revision + 1, updatedAt: now,
      ...(ask.state === "withdrawn" ? { withdrawnAt: now } : {}) });
    await ctx.db.patch(set._id, { questions });
  } else if (ask.state === "draft") await removeDraft(ctx, ask);
  else await ctx.db.patch(ask._id, { pageId: undefined });
}

/** What can be said before the new version is stored. */
export async function requireReplaceableAsk(ctx: MutationCtx, page: Doc<"ticketPages">, asks: boolean) {
  const ask = await ownAsk(ctx, page);
  if (ask?.state === "answered") throw new Error("PAGE_ANSWERED");
  if (ask?.state === "open" && !asks) throw new Error("PAGE_ASK_OPEN");
}

/** Undo of a page that was taken back: its questions are open again. */
export async function resumePageAsk(ctx: StaffWrite, ticket: Ticket, page: Doc<"ticketPages">, withdrawnAt: number) {
  const ask = await ownAsk(ctx, page);
  if (ask) await reopen(ctx, ticket, ask, withdrawnAt);
}

/** The questions a reader can answer, or has answered, on this page. */
export async function pageAskFor(ctx: QueryCtx | MutationCtx, page: Doc<"ticketPages">) {
  const ask = await ownAsk(ctx, page);
  return ask?.state === "open" || ask?.state === "answered" ? ask._id : undefined;
}

/**
 * A step of a big Ticket passes its question on. The customer gets the question
 * and its ready answers, and nothing that says it came from a step.
 */
export async function askForStep(ctx: StaffWrite, ticketId: Id<"tickets">, input: { prompt: string; choices?: string[]; requestId: string }) {
  assertStaffActor(ctx.actor);
  const ticket = await requireTicket(ctx, ctx.actor, ticketId);
  const questions = normalizeQuestions([{ id: "q1", prompt: input.prompt, answer: input.choices ? "one" : "text", required: true,
    options: (input.choices ?? []).map((label, index) => ({ id: `o${index + 1}`, label })) }]);
  requireRoom(await ticketAsks(ctx, ticketId), false);
  const ask = await insertAsk(ctx, ticket, {
    kind: "questions", title: "", questions, requestId: input.requestId, inputDigest: await digest(questions), createdByStaffId: ctx.actor.staffId, fromStep: true,
  });
  return (await deliver(ctx, ticket, ask, questions)).id;
}

/** What became of a step's question; nothing once it was withdrawn. */
export async function stepAskState(ctx: QueryCtx | MutationCtx, askId: Id<"customerAsks">) {
  const ask = await ctx.db.get(askId);
  if (ask?.state === "open") return { state: "open" as const, seen: ask.firstOpenedAt !== undefined };
  if (ask?.state !== "answered") return undefined;
  const [question] = await askQuestions(ctx, askId);
  const answer = (await answersRow(ctx, askId))?.answers[0];
  const said = [answerText(question, answer, STORED_ANSWER_WORDS), ...(answer?.note ? [answer.note] : [])].join(" · ");
  // "Not sure" decides nothing, so staff read it and answer themselves.
  return { state: "answered" as const, at: ask.changedAt ?? ask.answeredAt!, unsure: answer?.choices?.includes(ASK_UNSURE) ?? false, said };
}

/** The step is done with its question: one still open is withdrawn, and an answer can no longer change. */
export async function endStepAsk(ctx: StaffWrite, ticketId: Id<"tickets">, askId: Id<"customerAsks">) {
  const ask = await ctx.db.get(askId);
  if (ask?.state === "open") return await withdrawOpen(ctx, ticketId, askId);
  if (ask?.state !== "answered") return;
  const now = Date.now();
  await ctx.db.patch(askId, { usedAt: now, updatedAt: now });
  await settleTurn(ctx, ticketId, now);
}

/** Undo gives the step its question back. An answer is news again; a withdrawn question stays withdrawn. */
export async function resumeStepAsk(ctx: MutationCtx, ticketId: Id<"tickets">, askId: Id<"customerAsks">) {
  if ((await ctx.db.get(askId))?.usedAt === undefined) return;
  await ctx.db.patch(askId, { usedAt: undefined, updatedAt: Date.now() });
  await syncTurn(ctx, ticketId);
}

const isLocked = (ask: Ask) => ask.lockedAt !== undefined || ask.usedAt !== undefined;

export const remind = mutationOperation({
  args: { id: v.id("customerAsks") },
  handler: async (ctx, args) => {
    assertStaffActor(ctx.actor);
    const { ask, ticket } = await requireAsk(ctx, ctx.actor, args.id);
    if (ask.state !== "open") throw new Error("ASK_CONFLICT");
    const now = Date.now();
    if (ask.remindedAt !== undefined && now - ask.remindedAt < ASK_LIMITS.reminderMs) throw new Error("ASK_REMINDED");
    await ctx.db.patch(ask._id, { remindedAt: now, updatedAt: now });
    await patchTurn(ctx, ticket, { openAsks: await openAskSummaries(ctx, ticket._id) });
    await recordCustomerAlert(ctx, ticket, { kind: "reminder", askId: ask._id });
    return { remindedAt: now };
  },
});

/**
 * First opening, or first answer from a list, is what staff see as "Seen". Opening it is news for the reader only;
 * an answer leaves nothing to do for anybody.
 */
async function seen(ctx: MutationCtx, ask: Ask, reader?: Id<"customers">) {
  const now = Date.now();
  if (ask.firstOpenedAt === undefined) await ctx.db.patch(ask._id, { firstOpenedAt: now });
  for (const item of await unreadAskAlerts(ctx, ask.ticketId, [ask._id])) if (!reader || item.customerId === reader) await ctx.db.patch(item._id, { readAt: now });
}

/** Asks the Ticket's own person for this price. The Ticket waits, as with every question. */
export async function askPrice(ctx: StaffWrite, ticketId: Id<"tickets">, price: NonNullable<Ask["price"]>, at: number) {
  const ticket = await requireTicket(ctx, ctx.actor, ticketId);
  const questions = normalizeQuestions([{ id: PAGE_START, prompt: PRICE_ASK.prompt, answer: "one", required: true,
    options: [{ id: PAGE_START_YES, label: "Yes" }, { id: "no", label: "No" }] }]);
  requireRoom(await ticketAsks(ctx, ticketId), false);
  const ask = await insertAsk(ctx, ticket, {
    kind: "questions", title: PRICE_ASK.title, questions, price: { baht: price.baht, days: price.days, gets: price.gets },
    priceFor: { customerId: ticket.ownerCustomerId!, ...(ticket.businessId ? { businessId: ticket.businessId } : {}) },
    requestId: `price:${at}:${Date.now()}`, inputDigest: await digest(price), createdByStaffId: ctx.actor.staffId,
  });
  return (await deliver(ctx, ticket, ask, questions)).id;
}

/** The price it asked for no longer counts: an open question is withdrawn, an answer can no longer change. */
export async function takeBackPrice(ctx: StaffWrite, ticketId: Id<"tickets">, askId: Id<"customerAsks">) {
  const ask = await ctx.db.get(askId);
  if (ask?.state === "open") await withdrawOpen(ctx, ticketId, askId);
  else if (ask?.state === "answered" && ask.lockedAt === undefined) await ctx.db.patch(askId, { lockedAt: Date.now() });
}

/** Whether the question a step took back at `at` can stand again. One withdrawn some other time stays as it is. */
export async function priceReturns(ctx: QueryCtx | MutationCtx, ticket: Ticket, askId: Id<"customerAsks">, at: number) {
  const ask = await ctx.db.get(askId);
  if (!ask) return false;
  return ask.state !== "withdrawn" || ask.withdrawnAt !== at || (ticket.status !== "done" && (ticket.openAsks?.length ?? 0) < ASK_LIMITS.openPerTicket
    && !(await ticketAsks(ctx, ticket._id)).some(row => row._id !== askId && row.sentAt !== undefined && row.sentAt > at));
}

/**
 * Undo of the step made at `at`: the question it withdrew is open again, the answer it locked can change again.
 * False when that cannot be done any more.
 */
export async function reopenPrice(ctx: StaffWrite, ticketId: Id<"tickets">, askId: Id<"customerAsks">, at: number) {
  const ticket = (await ctx.db.get(ticketId))!;
  if (!await priceReturns(ctx, ticket, askId, at)) return false;
  const ask = (await ctx.db.get(askId))!;
  if (ask.state === "answered" && ask.lockedAt === at) await ctx.db.patch(askId, { lockedAt: undefined });
  else if (ask.state === "withdrawn" && ask.withdrawnAt === at) await reopen(ctx, ticket, ask, at);
  return true;
}

/** The customer's yes or no on the Ticket itself: only to the Request's own price question. A priced page can name another price. */
async function recordPriceAnswer(ctx: MutationCtx & { actor: Caller; session: Doc<"sessionAdmissions"> }, ticketId: Id<"tickets">, ask: Ask, answers: readonly AskAnswer[]) {
  const doc = (await ctx.db.get(ticketId))!, quote = doc.quote;
  if (doc.kind !== "request" || !quote?.price || doc.status === "done" || quote.askId !== ask._id) return;
  const start = answers.find(item => item.questionId === PAGE_START), now = Date.now();
  const yes = priceAccepted(answers), no = start?.choices?.[0] === "no";
  const { yes: _yes, no: _no, ...rest } = quote;
  if (!yes && !no && !quote.yes && !quote.no) return;
  await applyTicketChange(ctx, {
    doc, expectedVersion: doc.version, action: "quote_changed", author: { sessionId: ctx.session._id, ...actorFields(ctx.actor) }, now,
    changes: { quote: { ...rest, ...(yes ? { yes: { at: now, by: assertCustomerActor(ctx.actor) } } : no ? { no: { at: now, ...(start!.note ? { reason: start!.note } : {}) } } : {}) } },
  });
}

/** This price is the own person's to decide about: every answer, or the yes among these. */
const theirsToDecide = (rule: Awaited<ReturnType<typeof priceRule>>, ...sets: (readonly AskAnswer[] | undefined)[]) =>
  rule === "all" || rule === "start" && sets.some(answers => answers && priceAccepted(answers));

/** Everybody of the customer may answer, but only the Ticket's own person says yes to a price, and only they take that yes back. */
async function requirePriceRight(ctx: MutationCtx & { actor: Caller }, ask: Ask, ticket: Ticket, ...sets: (readonly AskAnswer[] | undefined)[]) {
  if (!ownsTicket(ctx.actor, ticket) && theirsToDecide(await priceRule(ctx, ask, await askQuestions(ctx, ask._id)), ...sets)) throw new Error("PRICE_OWN_PERSON");
}

export const markSeen = mutationOperation({
  args: { id: v.id("customerAsks") },
  handler: async (ctx, args) => {
    const customerId = assertCustomerActor(ctx.actor);
    const { ask } = await requireAsk(ctx, ctx.actor, args.id);
    await seen(ctx, ask, customerId);
    return null;
  },
});

export const answer = mutationOperation({
  args: { id: v.id("customerAsks"), answers: v.array(askAnswerValidator), requestId: v.string(),
    /** When the answer that these ones replace was given, or null for a question that had none. Pages from before this do not say it. */
    replaces: v.optional(v.union(v.number(), v.null())) },
  handler: async (ctx, args) => {
    const customerId = assertCustomerActor(ctx.actor);
    const { ask, ticket } = await requireAsk(ctx, ctx.actor, args.id);
    if (ask.state === "withdrawn") throw new Error("ASK_WITHDRAWN");
    const requestId = normalizeRequestId(args.requestId);
    const questions = await askQuestions(ctx, ask._id);
    const answers = normalizeAnswers(questions, args.answers);
    const row = await answersRow(ctx, ask._id);
    const same = !!row && JSON.stringify(normalizeAnswers(questions, row.answers)) === JSON.stringify(answers);
    const result = (answeredAt: number, changedAt: number | undefined) =>
      ({ id: ask._id, answeredAt, ...(changedAt === undefined ? {} : { changedAt }) });
    if (row && row.requestId === requestId) {
      if (!same) throw new Error("REQUEST_ID_CONFLICT");
      return result(row.submittedAt, row.changedAt);
    }
    if (isLocked(ask)) throw new Error("ASK_LOCKED");
    if (row && same) return result(row.submittedAt, row.changedAt);
    // A colleague answered while this one was being written. They read it first, and then say whether theirs takes its place.
    if (args.replaces !== undefined && args.replaces !== (row ? row.changedAt ?? row.submittedAt : null)) throw new Error("ASK_ANSWERED");
    await requirePriceRight(ctx, ask, ticket, answers, row?.answers);
    const now = Date.now();
    if (row) await ctx.db.patch(row._id, { answers, requestId, customerId, sessionId: ctx.session._id, changedAt: now });
    else await ctx.db.insert("questionAnswers", {
      askId: ask._id, ticketId: ticket._id, customerId, sessionId: ctx.session._id, answers, requestId, submittedAt: now,
    });
    await ctx.db.patch(ask._id, { state: "answered", ...(row ? { changedAt: now } : { answeredAt: now }), updatedAt: now });
    await seen(ctx, ask);
    await syncTurn(ctx, ticket._id);
    // A changed answer is one piece of news, not two.
    if (row) await undoStaffReply(ctx, ticket._id, "answers", ask.changedAt ?? ask.answeredAt);
    await notifyStaffReply(ctx, ticket, "answers");
    await recordPriceAnswer(ctx, ticket._id, ask, answers);
    // Composed when it goes out, so an answer changed back before then says nothing.
    if (priceAccepted(answers) && (ask.price || await onPricedPage(ctx, ask))) await queueLineNews(ctx, ticket, { kind: "accepted", ask });
    return result(row?.submittedAt ?? now, row ? now : undefined);
  },
});

/** Undo for an answer: the ask is open again, as if it had not been answered. The app now changes answers instead; pages opened before that still call this. */
export const retract = mutationOperation({
  args: { id: v.id("customerAsks") },
  handler: async (ctx, args) => {
    assertCustomerActor(ctx.actor);
    const { ask, ticket } = await requireAsk(ctx, ctx.actor, args.id);
    if (ask.state === "withdrawn") throw new Error("ASK_WITHDRAWN");
    if (ask.state === "open") return null;
    if (isLocked(ask)) throw new Error("ASK_LOCKED");
    if ((ticket.openAsks?.length ?? 0) >= ASK_LIMITS.openPerTicket) throw new Error("ASK_LIMIT");
    const row = (await answersRow(ctx, ask._id))!;
    await requirePriceRight(ctx, ask, ticket, row.answers);
    await ctx.db.delete(row._id);
    await ctx.db.patch(ask._id, { state: "open", answeredAt: undefined, changedAt: undefined, updatedAt: Date.now() });
    await syncTurn(ctx, ticket._id);
    await undoStaffReply(ctx, ticket._id, "answers", ask.changedAt ?? ask.answeredAt);
    await recordPriceAnswer(ctx, ticket._id, ask, []);
    return null;
  },
});

export const confirmFixed = mutationOperation({
  args: { ticketId: v.id("tickets"), fixed: v.boolean(), expectedVersion: v.number() },
  handler: async (ctx, args) => {
    assertCustomerActor(ctx.actor);
    const ticket = await requireTicket(ctx, ctx.actor, args.ticketId);
    requireCurrentVersion(ticket, args.expectedVersion);
    if (ticket.status !== "done") throw unavailable();
    if (args.fixed) {
      if (ticket.customerCheck !== "confirmed") {
        await patchTurn(ctx, ticket, { customerCheck: "confirmed" });
        await notifyStaffReply(ctx, ticket, "fixed");
      }
      return { version: ticket.version };
    }
    const { version } = await applyTicketChange(ctx, {
      doc: ticket, expectedVersion: ticket.version, changes: { status: "in_progress" }, action: "status_changed",
      author: { sessionId: ctx.session._id, ...actorFields(ctx.actor) }, now: Date.now(), silentForCustomer: true,
    });
    await notifyStaffReply(ctx, ticket, "not_fixed");
    return { version };
  },
});

export const undoConfirmFixed = mutationOperation({
  args: { ticketId: v.id("tickets"), expectedVersion: v.number() },
  handler: async (ctx, args) => {
    const customerId = assertCustomerActor(ctx.actor);
    const ticket = await requireTicket(ctx, ctx.actor, args.ticketId);
    requireCurrentVersion(ticket, args.expectedVersion);
    if (ticket.status === "done") {
      if (ticket.customerCheck === "confirmed") {
        await patchTurn(ctx, ticket, { customerCheck: "asked" });
        await undoStaffReply(ctx, ticket._id, "fixed");
      } else if (ticket.customerCheck !== "asked") throw new Error("STATUS_UNDO_UNAVAILABLE");
      return { version: ticket.version };
    }
    const events = await ctx.db.query("ticketEvents").withIndex("by_ticket", q => q.eq("ticketId", ticket._id)).order("desc").take(50);
    const reopen = events[0];
    if (reopen?.action !== "status_changed" || reopen.actorCustomerId !== customerId || reopen.before?.status !== "done"
      || reopen.after?.status !== ticket.status) throw new Error("STATUS_UNDO_UNAVAILABLE");
    // The shop pays the resolution the customer is restoring, as resolved by whoever resolved it.
    const resolved = events.slice(1).find(event => event.after?.status === "done" && event.before?.status !== "done");
    const { version } = await applyTicketChange(ctx, {
      doc: ticket, expectedVersion: ticket.version, changes: { status: "done" }, action: "status_undone",
      author: { sessionId: ctx.session._id, ...actorFields(ctx.actor) }, sourceEventId: reopen._id, now: Date.now(),
      silentForCustomer: true, rewardAuthor: { actorStaffId: resolved?.actorStaffId },
    });
    await undoStaffReply(ctx, ticket._id, "not_fixed");
    return { version };
  },
});

/** The fields both sides see. Staff also see delivery state and the draft revision. */
function publicAsk(ask: Ask, role: Caller["role"]) {
  return {
    id: ask._id, kind: ask.kind, state: ask.state,
    // A withdrawn question's wording is not repeated to the customer.
    title: role === "customer" && ask.state === "withdrawn" ? "" : ask.title,
    questionCount: ask.questionCount, locked: isLocked(ask),
    ...(ask.price && !(role === "customer" && ask.state === "withdrawn") ? { price: ask.price } : {}),
    ...(ask.pageId && (role === "staff" || ask.state !== "withdrawn") ? { pageId: ask.pageId } : {}),
    ...(ask.neededBy === undefined ? {} : { neededBy: ask.neededBy }),
    ...(ask.sentAt === undefined ? {} : { sentAt: ask.sentAt }),
    ...(ask.answeredAt === undefined ? {} : { answeredAt: ask.answeredAt }),
    ...(ask.changedAt === undefined ? {} : { changedAt: ask.changedAt }),
    ...(role === "staff" ? {
      revision: ask.revision,
      ...(ask.fromStep ? { fromStep: true as const } : {}),
      ...(ask.firstOpenedAt === undefined ? {} : { seenAt: ask.firstOpenedAt }),
      ...(ask.remindedAt === undefined ? {} : { remindedAt: ask.remindedAt }),
    } : {}),
  };
}

type AskContent = { questions?: AskQuestion[]; answers?: AskAnswer[]; by?: string; lineName?: string; lineTeam?: true };
/** Staff see who answered, in the app or in the LINE chat. The customer's people see which of them did in the app. */
async function askContent(ctx: QueryCtx & { actor: Caller }, ticket: Ticket, ask: Ask): Promise<AskContent> {
  const row = ask.state === "answered" ? await answersRow(ctx, ask._id) : null, staff = ctx.actor.role === "staff";
  const line = row && staff ? await lineWriterReader(ctx)(row.sessionId) : undefined;
  return {
    questions: await askQuestions(ctx, ask._id), ...(row ? { answers: row.answers } : {}),
    ...(row ? await customerWriterReader(ctx, ticket)(row, row.sessionId) : {}),
    ...(line ? { lineName: line.lineName, ...(line.lineTeam ? { lineTeam: line.lineTeam } : {}) } : {}),
  };
}

export const forTicket = queryOperation({
  args: { ticketId: v.id("tickets") },
  handler: async (ctx, args) => {
    const { actor } = ctx;
    const ticket = await readableTicket(ctx, actor, args.ticketId);
    if (!ticket) throw unavailable();
    if (!await eligibleTicket(ctx, actor, ticket._id)) return [];
    const asks = (await ticketAsks(ctx, ticket._id))
      .filter(ask => actor.role === "staff" || (ask.state !== "draft" && !othersPrice(ask, ticket)))
      .sort((a, b) => b.createdAt - a.createdAt || b._creationTime - a._creationTime);
    const withSets = new Set(actor.role === "staff" ? asks.filter(ask => ask.state === "answered")
      .sort((a, b) => b.answeredAt! - a.answeredAt!).slice(0, ANSWERED_WITH_SETS).map(ask => ask._id) : []);
    return await Promise.all(asks.map(async ask => ({
      ...publicAsk(ask, actor.role),
      ...(withSets.has(ask._id) ? await askContent(ctx, ticket, ask) : {} as AskContent),
    })));
  },
});

export const get = queryOperation({
  // A link can carry anything, so a malformed id reads as an unavailable question.
  args: { id: v.string() },
  handler: async (ctx, args) => {
    const { actor } = ctx;
    const id = ctx.db.normalizeId("customerAsks", args.id);
    if (!id) throw unavailable();
    const { ask, ticket } = await requireAsk(ctx, actor, id);
    const hidden = actor.role === "customer" && ask.state === "withdrawn";
    const content: AskContent = hidden ? {} : await askContent(ctx, ticket, ask);
    const rule = hidden || actor.role === "staff" || ownsTicket(actor, ticket) ? undefined : await priceRule(ctx, ask, content.questions ?? []);
    return {
      ...publicAsk(ask, actor.role), ticketId: ask.ticketId,
      ...(ask.withdrawnReason ? { withdrawnReason: ask.withdrawnReason } : {}),
      // Only its own person decides about the price, so a colleague reads who that is before they try.
      ...(rule ? { priceBy: await decidesAbout(ctx, actor, ticket) } : {}),
      // And there is nothing here they could answer or change.
      ...(theirsToDecide(rule, content.answers) ? { ownOnly: true as const } : {}),
      ...content,
    };
  },
});

/** The name of the person who decides about its price. Empty when nobody of the reader's customer can: staff then choose somebody. */
async function decidesAbout(ctx: QueryCtx, reader: Caller, ticket: Ticket) {
  const { ownerCustomerId, projectId } = ticket, person = ownerCustomerId && await ctx.db.get(ownerCustomerId);
  // Somebody who has moved away, is disabled or has left the Project cannot open it any more.
  return person?.status === "active" && isColleague(reader, person)
    && await ctx.db.query("projectMembers").withIndex("by_project", q => q.eq("projectId", projectId).eq("customerId", person._id)).unique() ? person.displayName : "";
}

/** What a conversation post shows about its ask. */
export async function messageAsk(ctx: QueryCtx, ticket: Ticket, askId: Id<"customerAsks">, role: Caller["role"]) {
  const ask = await ctx.db.get(askId);
  if (!ask || ask.ticketId !== ticket._id || (role === "customer" && othersPrice(ask, ticket))) return undefined;
  const row = ask.kind === "yesno" && ask.state === "answered" ? await answersRow(ctx, ask._id) : null;
  const first = row?.answers[0];
  const choice = first?.choices?.[0];
  const text = first?.other ?? first?.note;
  const { id, kind, state, title, questionCount, neededBy, locked, answeredAt } = publicAsk(ask, role);
  return {
    id, kind, state, title, questionCount, locked,
    ...(neededBy === undefined ? {} : { neededBy }),
    ...(answeredAt === undefined ? {} : { answeredAt }),
    ...(first ? { reply: { ...(choice ? { choice } : {}), ...(text ? { text } : {}) } } : {}),
  };
}
