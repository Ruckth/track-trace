/**
 * Ready answers. A chat asks how to do something, the AI only finds which listed question fits, and
 * nothing goes to the chat until a person of the team taps. See docs/line-bots.md.
 */
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { ANSWER_LIMITS, languageOf, wordingIn, type AnswerWords } from "../../shared/line-answers";
import type { LineChoice } from "../../shared/line-choice";
import { lineTexts, namesMoney, readyMessage, textMessage, type LineTap } from "../../shared/line-messages";
import { sha256Hex } from "../../shared/ticket-pages";
import { currentAssistantOptIn } from "./line";
import { maskTags } from "./line_ai_intake";
import { issueOf, queueDelivery, talkingChat } from "./line_compose";
import { planFiles } from "./line_files";
import { chatLink, chatMaySee } from "./line_news";
import { lineSession } from "./line_people";
import { answerPage } from "./line_ready_page";
import { sentAbout } from "./line_sent";
import {
  addWords, chatOwner, firstWords, handOver, issueNamed, keepReply, note, openChatIssue, readAs, saidEnough, type CannotOpen, type Said, type Talking,
} from "./line_talk";
import { openedMessage } from "./line_work";
import { notifyQuestionNudge } from "./staff_inbox";

type Question = Doc<"lineQuestions">;
type Reader = Pick<QueryCtx, "db">;

/** How long a question waits for somebody of the team. */
export const QUESTION_WAIT_MS = 24 * 60 * 60_000;
/** The same person asking the same thing again this soon is not a second question. */
const SAME_MS = 10 * 60_000;
/** How long the words stay once an answer went, for "Still stuck". */
const KEEP_WORDS_MS = 7 * 24 * 60 * 60_000;

const onAnswers = (ctx: Reader, projectId: Id<"projects">) => ctx.db.query("lineAnswers")
  .withIndex("by_project", q => q.eq("projectId", projectId).eq("removedAt", undefined).eq("on", true)).take(ANSWER_LIMITS.on);

/** What the AI picks from: questions only, in the language of the message where there is one. It never sees an answer. */
export async function askedQuestions(ctx: Reader, projectId: Id<"projects">, text: string) {
  const locale = languageOf(text);
  return (await onAnswers(ctx, projectId)).map(answer => ({ id: `a${answer.number}`, question: wordingIn(answer, locale).question }));
}

async function fitting(ctx: Reader, projectId: Id<"projects">, shortId: string | null) {
  if (!shortId) return undefined;
  const found = await ctx.db.query("lineAnswers").withIndex("by_project_number", q => q.eq("projectId", projectId).eq("number", Number(shortId.slice(1)))).unique();
  return found && found.on && found.removedAt === undefined ? found._id : undefined;
}

async function ask(ctx: MutationCtx, id: Id<"lineQuestions">, projectId: Id<"projects">, ticket: Doc<"tickets"> | undefined, expiresAt: number) {
  await ctx.scheduler.runAfter(expiresAt - Date.now(), internal.line_ready.expire, { id });
  await notifyQuestionNudge(ctx, projectId, id, ticket);
}

type Asked = Pick<Doc<"lineAiIntakes">, "_id" | "text" | "tags" | "quoted" | "messageId" | "senderDigest" | "replyToken" | "createdAt" | "files">;

/**
 * The chat asked how. It reads that the team was asked and nothing else; the question waits for a tap.
 * Undefined: this chat hears no news, so it goes to staff as any other message does.
 */
export async function askTeam(ctx: MutationCtx, talking: Talking, row: Asked, choice: LineChoice): Promise<{ did: "team"; personId?: Id<"linePeople"> } | undefined> {
  const { chat, project } = talking, now = Date.now();
  if (chat.notify === "off") return undefined;
  const asked = maskTags(row.text, row.tags).toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "");
  const same = await sha256Hex(new TextEncoder().encode(asked));
  const lately = await ctx.db.query("lineQuestions")
    .withIndex("by_chat_sender", q => q.eq("chatId", chat._id).eq("senderDigest", row.senderDigest).gt("createdAt", now - SAME_MS)).take(20);
  if (lately.some(item => item.joinedAt === chat.joinedAt && item.same === same && item.state !== "withdrawn")) return { did: "team" };

  const about = row.quoted === undefined ? undefined : await sentAbout(ctx, chat, row.quoted);
  const ticket = about?.rows.length === 1 && about.seen.length === 1 ? about.seen[0]
    : choice.ref ? (await issueNamed(ctx, talking, choice.ref))?.ticket : undefined;
  const owner = await chatOwner(ctx, chat);
  const person = owner && (await lineSession(ctx, chat, owner, row.senderDigest)).person;
  const answerId = await fitting(ctx, project._id, choice.answerId), expiresAt = now + QUESTION_WAIT_MS;
  const id = await ctx.db.insert("lineQuestions", {
    chatId: chat._id, joinedAt: chat.joinedAt, projectId: project._id, ...(ticket ? { ticketId: ticket._id } : {}),
    messageId: row.messageId, text: row.text, intakeId: row._id, ...(row.files.length ? { files: row.files } : {}), same, senderDigest: row.senderDigest, ...(person ? { personId: person._id } : {}),
    ...(owner ? { ownerCustomerId: owner._id } : {}), ...(answerId ? { answerId } : {}), state: "waiting", createdAt: now, expiresAt,
  });
  await ask(ctx, id, project._id, ticket, expiresAt);
  if (!await saidEnough(ctx, chat)) {
    await queueDelivery(ctx, talking, {
      messages: [textMessage(lineTexts[talking.bot.locale].askedTeam)], ticketIds: [],
      answers: { replyToken: row.replyToken, receivedAt: row.createdAt }, spoken: true,
    });
  }
  return { did: "team", ...(person ? { personId: person._id } : {}) };
}

/** Why nothing may go to the chat that asked: it was switched off or left, it has another owner, or the issue is no longer its own. */
export type Held = "chat" | "off" | "owner" | "hidden";

export async function heldBack(ctx: Reader, question: Question): Promise<{ why: Held } | { why?: undefined; talking: Talking; ticket?: Doc<"tickets"> }> {
  const talking = await talkingChat(ctx, await ctx.db.get(question.chatId));
  if (!talking || talking.chat.joinedAt !== question.joinedAt) return { why: "chat" };
  const { chat, bot, project } = talking;
  if (chat.notify === "off" || !currentAssistantOptIn(chat, bot.assistantRevision ?? 0, project.inboxVisibilityVersion ?? 0)) return { why: "off" };
  if ((await chatOwner(ctx, chat))?._id !== question.ownerCustomerId) return { why: "owner" };
  if (!question.ticketId) return { talking };
  const ticket = await ctx.db.get(question.ticketId);
  return chatMaySee(chat, await chatLink(ctx, question.ticketId), ticket) ? { talking, ticket } : { why: "hidden" };
}

const heldCodes = { chat: "LINE_QUESTION_CHAT", off: "LINE_QUESTION_OFF", owner: "LINE_QUESTION_OWNER", hidden: "LINE_QUESTION_HIDDEN" } as const;

/** Trimmed and within the limits. Money never goes into a LINE message. */
export function checkWords({ answer, steps }: AnswerWords): AnswerWords {
  const words = { answer: answer.trim(), steps: steps.map(step => step.trim()).filter(Boolean) };
  if (!words.answer || words.answer.length > ANSWER_LIMITS.answer || words.steps.length > ANSWER_LIMITS.steps
    || words.steps.some(step => step.length > ANSWER_LIMITS.step)) throw new Error("INVALID_INPUT");
  if (namesMoney([words.answer, ...words.steps].join("\n"))) throw new Error("LINE_ANSWER_PRICE");
  return words;
}

/**
 * The tap of a person of the team: the only way an answer reaches a chat. With `answerId` it is the ready
 * answer that was found, checked again now; `words` are what staff wrote or changed. Once per question.
 */
export async function sendAnswer(ctx: MutationCtx, question: Question, input: {
  answerId?: Id<"lineAnswers">;
  /** When the answer was last changed, as the sender saw it. */
  seen?: number;
  words?: AnswerWords;
}): Promise<"sent" | "already"> {
  if (question.state === "sending" || question.state === "sent") return "already";
  const now = Date.now();
  if (question.state !== "waiting" || question.expiresAt <= now) throw new Error("LINE_QUESTION_GONE");
  const held = await heldBack(ctx, question);
  if (held.why) throw new Error(heldCodes[held.why]);
  const { talking, ticket } = held, { chat, bot, project } = talking;

  let { words } = input, link: string | undefined;
  if (input.answerId) {
    const answer = await ctx.db.get(input.answerId);
    if (!answer || answer.projectId !== project._id || question.answerId !== answer._id || !answer.on || answer.removedAt !== undefined) throw new Error("LINE_ANSWER_GONE");
    if (!words) {
      if (answer.updatedAt !== input.seen) throw new Error("LINE_ANSWER_CHANGED");
      words = wordingIn(answer, bot.locale);
    }
    // A page that was taken back, shows a price or is not open to this customer is left out. Staff see that before.
    if (answer.pageId) link = (await answerPage(ctx, project._id, answer.pageId, chat)).url;
  }
  if (!words) throw new Error("INVALID_INPUT");
  const checked = checkWords(words);
  await queueDelivery(ctx, talking, {
    messages: [readyMessage(lineTexts[bot.locale], { ...checked, ...(ticket ? { issue: issueOf(ticket) } : {}), link, id: question._id, version: now })],
    ticketIds: ticket ? [ticket._id] : [], questionId: question._id,
  });
  await ctx.db.patch(question._id, { state: "sending", sentAt: now, answerId: input.answerId, helped: undefined, stuck: undefined, failed: undefined });
  return "sent";
}

/** The answer reached the chat, or may have. */
async function arrived(ctx: MutationCtx, question: Question) {
  await ctx.db.patch(question._id, { state: "sent" });
  const answer = question.answerId && await ctx.db.get(question.answerId);
  if (answer) await ctx.db.patch(answer._id, { sent: answer.sent + 1 });
  await ctx.scheduler.runAfter(KEEP_WORDS_MS, internal.line_ready.erase, { id: question._id, sentAt: question.sentAt! });
}

/** What became of the answer's delivery. One that LINE did not take comes back to the team. */
export async function readyDelivered(ctx: MutationCtx, questionId: Id<"lineQuestions">, state: Doc<"lineDeliveries">["state"]) {
  const question = await ctx.db.get(questionId);
  if (question?.state !== "sending") return;
  if (state === "accepted" || state === "unknown") return await arrived(ctx, question);
  if (state === "pending") return;
  if (question.expiresAt <= Date.now()) return await ctx.db.patch(question._id, { state: "expired", text: undefined, files: undefined });
  await ctx.db.patch(question._id, { state: "waiting", failed: true });
  await notifyQuestionNudge(ctx, question.projectId, question._id, question.ticketId ? await ctx.db.get(question.ticketId) ?? undefined : undefined);
}

/** Back to the team: nothing that went to the chat helped, and there is nowhere else to put it. */
async function bringBack(ctx: MutationCtx, talking: Talking, question: Question, ticket: Doc<"tickets"> | undefined) {
  const expiresAt = Date.now() + QUESTION_WAIT_MS, owner = await chatOwner(ctx, talking.chat);
  await ctx.db.patch(question._id, {
    state: "waiting", again: true, answerId: undefined, ticketId: ticket?._id, ownerCustomerId: owner?._id, expiresAt,
  });
  await ask(ctx, question._id, question.projectId, ticket, expiresAt);
}

/** "That helped" or "Still stuck", under an answer the team sent. Each counts once. */
export async function readyTap(
  ctx: MutationCtx, talking: Talking, event: Doc<"lineTalkEvents">, tap: Extract<LineTap, { kind: "help" }>,
): Promise<Said | undefined> {
  const { chat, bot } = talking, texts = lineTexts[bot.locale];
  const id = ctx.db.normalizeId("lineQuestions", tap.id);
  let question = id && await ctx.db.get(id);
  // A button that belongs to another chat gets no answer at all.
  if (!question || question.chatId !== chat._id || question.joinedAt !== chat.joinedAt) return undefined;
  const found = question.ticketId ? await ctx.db.get(question.ticketId) : null;
  const ticket = found && chatMaySee(chat, await chatLink(ctx, found._id), found) ? found : undefined;
  // About an issue the chat may no longer hear of, a tap is only passed on to the team.
  const hidden = !!question.ticketId && !ticket;
  const say = (text: string, personId?: Id<"linePeople">): Said => ticket ? note(ticket, text, personId) : { messages: [textMessage(text)], ticketIds: [], personId };
  if (question.sentAt !== tap.version || question.stuck && !tap.helped) return question.sentAt === tap.version ? undefined : say(texts.closed);
  if (question.state === "sending") {
    await arrived(ctx, question);
    question = (await ctx.db.get(question._id))!;
  }
  if (question.state !== "sent") return say(texts.closed);

  if (tap.helped) {
    if (question.helped) return undefined;
    await ctx.db.patch(question._id, { helped: true });
    const answer = question.answerId && await ctx.db.get(question.answerId);
    if (answer) await ctx.db.patch(answer._id, { helped: answer.helped + 1 });
    if (hidden) return undefined;
    return say(ticket && ticket.status !== "done" ? texts.gladWorking : texts.glad);
  }

  if (question.text === undefined) return say(texts.closed);
  await ctx.db.patch(question._id, { stuck: true });
  const owner = await chatOwner(ctx, chat), digest = event.senderDigest ?? "unknown", body = texts.stuckAfter(question.text);
  const theirs = owner && owner._id === question.ownerCustomerId ? owner : undefined;
  // The photos of the question go where its words go. One that LINE no longer has is counted as left out.
  const sent = { textMessageId: question.messageId, files: question.files ?? [] };
  let warning: CannotOpen | undefined;
  if (ticket && theirs && ticket.ownerCustomerId === theirs._id) {
    if (ticket.status !== "done") {
      const { person, session } = await lineSession(ctx, chat, theirs, digest);
      await addWords({ ...ctx, actor: { role: "customer", customerId: theirs._id }, session }, ticket._id, body, `line:${event._id}`);
      const left = await planFiles(ctx, talking, ticket._id, sent, { sessionId: session._id, customerId: theirs._id });
      return say(left ? `${texts.stuckTold} ${texts.fileLeftOut}` : texts.stuckTold, person._id);
    }
    // A fixed issue is opened again only on a yes, which this asks for.
    const { personId, saved } = await keepReply(ctx, talking, ticket, theirs, {
      words: body, messageId: question.messageId, senderDigest: digest, requestId: `line:${event._id}`, files: question.files,
      answers: { replyToken: event.replyToken, receivedAt: event.receivedAt },
    });
    if (saved) return { messages: [], ticketIds: [], personId };
  } else if (!question.ticketId && theirs) {
    const made = await openChatIssue(ctx, talking, { title: firstWords(question.text), words: body, digest, sent });
    if (typeof made !== "string") {
      return { messages: [await openedMessage(ctx, talking, made.ticket, made.left)], ticketIds: [made.ticket._id], personId: made.personId };
    }
    warning = made;
  }
  // What the bot cannot put on an issue waits for staff as any such message does. Where it cannot, the question comes back.
  const choice = ticket ? readAs("again", issueOf(ticket).reference, null) : readAs("report", null, firstWords(question.text));
  if (!await handOver(ctx, question.intakeId, body, { warning, choice })) await bringBack(ctx, talking, question, ticket);
  return say(texts.stuckTold);
}

/** A withdrawn message asks nothing: its words go, and one that still waits is closed. */
export async function withdrawQuestion(ctx: MutationCtx, chatId: Id<"lineChats">, messageId: string) {
  for (const question of await ctx.db.query("lineQuestions").withIndex("by_chat_message", q => q.eq("chatId", chatId).eq("messageId", messageId)).take(5)) {
    await ctx.db.patch(question._id, { text: undefined, files: undefined, ...(question.state === "waiting" ? { state: "withdrawn" as const } : {}) });
  }
}
