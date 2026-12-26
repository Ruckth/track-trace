/**
 * What people in an approved LINE chat can do without AI: tap a button under a
 * question or a fix, and ask what is open. An answer is saved for the chat's
 * Ticket owner, by the same operations as in the app, under a session of its own
 * that names who tapped.
 */
import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import { sealLineSecret } from "../line_crypto";
import { ASK_UNSURE } from "../../shared/customer-asks";
import {
  asksWhatIsOpen, asksWhen, choiceName, heading, lineStatus, lineTexts, LINE_MESSAGES, openIssues, readTap, tappable, textMessage, whenAnswer, whenList,
  type LineLocale, type LineMessage, type LineTap,
} from "../../shared/line-messages";
import { bangkokDay, dayName } from "../../shared/planned-day";
import { parseTicketReference } from "../../shared/ticket-numbers";
import { askQuestions, ticketAsks } from "./ask_hooks";
import { answer, confirmFixed } from "./asks";
import { normalizeTriggerText, opaqueLineSenderDigest, parseSelfMentions } from "./line_ai_intake";
import { askNews, asksAboutPrice, issueOf, queueDelivery, statusEvent, talkingChat } from "./line_compose";
import { chatLink, chatMaySee, lineTalkOn } from "./line_news";
import { lineNameReader, lineSession } from "./line_people";
import { askedWhen } from "./planned";
import { isMember } from "./projects";

const LIST = 10;

export const lineTalkEvent = v.object({
  webhookEventId: v.string(), lineChatId: v.string(), timestamp: v.number(), tap: v.optional(v.string()),
  replyToken: v.optional(v.string()), senderDigest: v.optional(v.string()), senderCipher: v.optional(v.string()),
  when: v.optional(v.string()),
  /** The message asked what is open or when it is ready, so nothing else should read it. */
  messageId: v.optional(v.string()),
});
type TalkEvent = Infer<typeof lineTalkEvent>;

const short = (value: unknown, limit = 256): value is string => typeof value === "string" && value.length > 0 && value.length <= limit;

/** Taps on our buttons, and messages that ask what is open or when. Anything else is left to whoever reads messages. */
export async function trimLineTalk(botId: string, rawEvents: unknown[]): Promise<TalkEvent[]> {
  if (!lineTalkOn()) return [];
  const found: TalkEvent[] = [];
  for (const raw of rawEvents) {
    if (!raw || typeof raw !== "object") continue;
    const { type, mode, timestamp, webhookEventId, replyToken, source, postback, message } = raw as Record<string, unknown>;
    if ((mode !== undefined && mode !== "active") || !short(webhookEventId) || !Number.isSafeInteger(timestamp) || !source || typeof source !== "object") continue;
    const from = source as Record<string, unknown>, lineChatId = from.type === "group" ? from.groupId : from.type === "room" ? from.roomId : from.userId;
    if (!short(lineChatId)) continue;
    const common = { webhookEventId, lineChatId, timestamp: timestamp as number, ...(short(replyToken) ? { replyToken } : {}) };
    if (type === "postback") {
      const tap = (postback as { data?: unknown } | undefined)?.data;
      if (!short(tap, 300) || !readTap(tap)) continue;
      found.push({ ...common, tap, ...(short(from.userId) ? {
        senderDigest: await opaqueLineSenderDigest(botId, lineChatId, from.userId), senderCipher: await sealLineSecret(from.userId),
      } : {}) });
    } else if (type === "message") {
      const { id, type: kind, text, mention } = (message ?? {}) as Record<string, unknown>;
      if (kind !== "text" || typeof text !== "string" || !short(id)) continue;
      const { hasSelf, spans } = parseSelfMentions(mention, text.length), words = normalizeTriggerText(text, spans);
      // Alone with the bot nobody has to tag it, so there only the words count.
      if (!hasSelf && (from.type !== "user" || !words)) continue;
      const when = asksWhen(words);
      if (when) found.push({ ...common, messageId: id, when: when.reference ?? "" });
      else if (asksWhatIsOpen(words)) found.push({ ...common, messageId: id });
    }
  }
  return found;
}

export async function acceptLineTalk(ctx: MutationCtx, botId: Id<"lineBots">, events: TalkEvent[]) {
  for (const { messageId, ...event } of events) {
    if (await ctx.db.query("lineTalkEvents").withIndex("by_bot_event", q => q.eq("botId", botId).eq("webhookEventId", event.webhookEventId)).unique()) continue;
    const eventId = await ctx.db.insert("lineTalkEvents", { ...event, botId, receivedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.line_talk.act, { eventId });
  }
}

type Talking = NonNullable<Awaited<ReturnType<typeof talkingChat>>>;
type Said = { messages: LineMessage[]; ticketIds: Id<"tickets">[]; personId?: Id<"linePeople"> };

/** The customer the chat answers for: active, and still in the Project. */
async function chatOwner(ctx: MutationCtx, chat: Doc<"lineChats">) {
  const owner = chat.ownerCustomerId && await ctx.db.get(chat.ownerCustomerId);
  return owner && owner.status === "active" && await isMember(ctx, chat.projectId, { role: "customer", customerId: owner._id }) ? owner : undefined;
}

async function tapped(ctx: MutationCtx, talking: Talking, event: Doc<"lineTalkEvents">, tap: LineTap): Promise<Said | undefined> {
  const { chat, bot } = talking, texts = lineTexts[bot.locale];
  const askId = tap.kind === "ask" ? ctx.db.normalizeId("customerAsks", tap.id) : null, ask = askId && await ctx.db.get(askId);
  const changeId = tap.kind === "fixed" ? ctx.db.normalizeId("ticketEvents", tap.id) : null, change = changeId && await ctx.db.get(changeId);
  const ticketId = ask?.ticketId ?? change?.ticketId, ticket = ticketId ? await ctx.db.get(ticketId) : null;
  // A button that belongs to another chat gets no answer at all.
  if (!ticket || !chatMaySee(chat, await chatLink(ctx, ticket._id), ticket)) return undefined;
  const say = (text: string, personId?: Id<"linePeople">): Said => ({ messages: [textMessage(`${issueOf(ticket).reference} ${text}`)], ticketIds: [ticket._id], personId });
  const owner = await chatOwner(ctx, chat);
  if (!owner || ticket.ownerCustomerId !== owner._id) return say(texts.closed);
  const act = async () => {
    const { person, session } = await lineSession(ctx, chat, owner, event.senderDigest ?? "unknown");
    return { person, as: { ...ctx, actor: { role: "customer" as const, customerId: owner._id }, session } };
  };

  if (tap.kind === "fixed") {
    if (ticket.status !== "done" || (await statusEvent(ctx, ticket._id))?._id !== changeId) return say(texts[lineStatus(ticket.status)]);
    if (tap.fixed && ticket.customerCheck === "confirmed") return undefined;
    const { person, as } = await act();
    await confirmFixed.handler(as, { ticketId: ticket._id, fixed: tap.fixed, expectedVersion: ticket.version });
    return say(tap.fixed ? texts.thanks : texts.keepGoing, person._id);
  }

  const question = tappable(await askQuestions(ctx, ask!._id)), label = question && choiceName(question, tap.choice, texts);
  if (!question || !label || await asksAboutPrice(ctx, ask!) || ask!.sentAt !== tap.version || (ask!.state !== "open" && ask!.state !== "answered") || ask!.lockedAt !== undefined || ask!.usedAt !== undefined) return say(texts.closed);
  const given = await ctx.db.query("questionAnswers").withIndex("by_ask", q => q.eq("askId", ask!._id)).unique();
  if (given?.answers[0]?.choices?.[0] === tap.choice) return undefined;
  // The group can change its own answer. One the owner gave in the app stands.
  if (given && await lineNameReader(ctx)(given.sessionId) === undefined) return say(texts.answeredElsewhere);
  const { person, as } = await act();
  await answer.handler(as, { id: ask!._id, answers: [{ questionId: question.id, choices: [tap.choice] }], requestId: `line:${event._id}` });
  return say(texts.saved(tap.choice === ASK_UNSURE ? texts.unsure : label), person._id);
}

/** Everything this chat asked for that is not done, newest first. */
async function openInChat(ctx: MutationCtx, chat: Doc<"lineChats">) {
  const links = await ctx.db.query("lineAiTicketLinks").withIndex("by_chat_ticket", q => q.eq("chatId", chat._id).eq("joinedAt", chat.joinedAt)).order("desc").take(200);
  const open: { ticket: Doc<"tickets">; link: Doc<"lineAiTicketLinks"> }[] = [];
  for (const link of links) {
    const ticket = await ctx.db.get(link.ticketId);
    if (chatMaySee(chat, link, ticket) && ticket.status !== "done") open.push({ ticket, link });
  }
  return open;
}

/** The chat has just read the day it has, or that it has none, so that is no news later. */
async function knowsDay(ctx: MutationCtx, link: Doc<"lineAiTicketLinks">, ticket: Doc<"tickets">) {
  if (link.planned !== ticket.plannedFor) await ctx.db.patch(link._id, { planned: ticket.plannedFor });
}

/** The day in words, and whether it has passed. */
const dayOf = (ticket: Doc<"tickets">, locale: LineLocale) => ticket.plannedFor === undefined ? {}
  : { day: dayName(ticket.plannedFor, locale), passed: ticket.plannedFor < bangkokDay(Date.now()) };

/** The open issues, and the questions that wait for the chat. */
async function whatIsOpen(ctx: MutationCtx, { chat, bot }: Talking): Promise<Said> {
  const texts = lineTexts[bot.locale], open = await openInChat(ctx, chat);
  const shown = open.slice(0, LIST), questions: LineMessage[] = [];
  for (const { ticket, link } of shown) {
    const status = lineStatus(ticket.status);
    // They have just read it, so the same status is no news later.
    if (link.told !== status) await ctx.db.patch(link._id, { told: status });
    await knowsDay(ctx, link, ticket);
    if (!ticket.openAsks?.length) continue;
    for (const ask of await ticketAsks(ctx, ticket._id)) if (ask.state === "open" && questions.length < LINE_MESSAGES - 1) questions.push(await askNews(ctx, ticket, ask, texts));
  }
  return {
    messages: [openIssues(texts, shown.map(({ ticket }) => {
      const { day, passed } = dayOf(ticket, bot.locale);
      return { ...issueOf(ticket), status: lineStatus(ticket.status), ...(day && !passed ? { day } : {}) };
    }), open.length), ...questions],
    ticketIds: shown.map(({ ticket }) => ticket._id),
  };
}

/** "When?" is answered from the saved day. Without one the team hears that somebody asked. */
async function whenIsItReady(ctx: MutationCtx, { chat, bot, project }: Talking, reference: string): Promise<Said | undefined> {
  const texts = lineTexts[bot.locale];
  if (reference) {
    // A number that is not this chat's gets no answer, so it tells nothing about it.
    const [key, digits] = reference.split("-"), parsed = parseTicketReference(`${key}-${digits.padStart(4, "0")}`);
    const link = parsed?.projectKey === project.key ? await ctx.db.query("lineAiTicketLinks").withIndex("by_chat_ticket",
      q => q.eq("chatId", chat._id).eq("joinedAt", chat.joinedAt).eq("ticketNumber", parsed.ticketNumber)).unique() : null;
    const ticket = link && await ctx.db.get(link.ticketId);
    if (!link || !chatMaySee(chat, link, ticket)) return undefined;
    const done = ticket.status === "done", { day, passed } = dayOf(ticket, bot.locale);
    const told = !done && (!day || passed) && await askedWhen(ctx, ticket);
    if (!done) await knowsDay(ctx, link, ticket);
    return { messages: [textMessage(`${heading(issueOf(ticket))}\n${whenAnswer(texts, { done, day, passed, told })}`)], ticketIds: [ticket._id] };
  }
  const open = await openInChat(ctx, chat), shown = open.slice(0, LIST), issues = [];
  let told = false;
  for (const { ticket, link } of shown) {
    const issue = { ...issueOf(ticket), ...dayOf(ticket, bot.locale) };
    if ((!issue.day || issue.passed) && await askedWhen(ctx, ticket)) told = true;
    await knowsDay(ctx, link, ticket);
    issues.push(issue);
  }
  return { messages: [whenList(texts, issues, open.length, told)], ticketIds: shown.map(({ ticket }) => ticket._id) };
}

/** Does what one tap or request asks for and queues the answer. Returns whose name to look up. */
export async function actOnTalk(ctx: MutationCtx, event: Doc<"lineTalkEvents">) {
  const chat = await ctx.db.query("lineChats").withIndex("by_bot_chat", q => q.eq("botId", event.botId).eq("lineChatId", event.lineChatId)).unique();
  const talking = await talkingChat(ctx, chat);
  // Something from before the bot joined this time is not this chat's to use.
  if (!talking || event.timestamp < talking.chat.joinedAt) return undefined;
  const tap = event.tap === undefined ? undefined : readTap(event.tap);
  const said = event.when !== undefined ? await whenIsItReady(ctx, talking, event.when)
    : event.tap === undefined ? await whatIsOpen(ctx, talking) : tap && await tapped(ctx, talking, event, tap);
  if (said) await queueDelivery(ctx, talking, { ...said, answers: event });
  return said?.personId;
}

