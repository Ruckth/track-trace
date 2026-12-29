/**
 * What people in an approved LINE chat can do without AI: tap a button under a
 * question, a fix or what was agreed, ask what is open, what happened and when, and reply to the
 * bot to add words to an issue. An answer or a reply is saved for the chat's
 * Ticket owner, by the same operations as in the app, under a session of its own
 * that names who it was.
 */
import { declinedClose } from "../../shared/request";
import { v, type Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import { sealLineSecret } from "../line_crypto";
import type { LineChoice, LinePeriod } from "../../shared/line-choice";
import { ASK_UNSURE } from "../../shared/customer-asks";
import { bangkokDay } from "../../shared/planned-day";
import {
  asksStory, asksWeek, asksWhatIsOpen, asksWhen, choiceName, heading, lineStatus, lineTexts, LINE_MESSAGES, looseWords, openIssues, readTap,
  reopenMessage, storyMessage, tappable, textMessage, weekMessage, WEEK_LIST, whenAnswer, whenList, writtenReferences,
  type LineMessage, type LineTap, type LineTexts, statusWord,
} from "../../shared/line-messages";
import { parseTicketReference } from "../../shared/ticket-numbers";
import { expectsPlainAnswer, MAX_TITLE_LENGTH, validateTicketText } from "../../shared/ticket-state";
import { canReadTicket, customerActor, hasCustomer } from "../authz";
import { agreementsOf, recordAgreement } from "./agreements";
import { askQuestions, ticketAsks } from "./ask_hooks";
import { answer, confirmFixed } from "./asks";
import { lastClose } from "./closings";
import { tagSpans } from "../line_schema";
import { postLineTeamMessage, sendMessage } from "./conversation";
import { acceptLineAiEvents, LINE_AI_MAX_TEXT_LENGTH, opaqueLineSenderDigest, opaqueLinePersonDigest, triggerWords } from "./line_ai_intake";
import { readLineAiConnection } from "./line_ai_settings";
import { answersByItself } from "./line_mode";
import { askNews, asksAboutPrice, issueOf, queueDelivery, statusEvent, talkingChat } from "./line_compose";
import { chatHeard, chatLink, chatMaySee, linkToChat, lineTalkOn } from "./line_news";
import { passToStaff } from "./line_suggestions";
import { assistantEnrollment } from "./line_ai_review";
import { isTeam, lineSession, lineWriterReader, seePerson, teamSender } from "./line_people";
import { readyTap, withdrawQuestion } from "./line_ready";
import { sentAbout, sentIn, type SentAbout } from "./line_sent";
import { chatTickets, dayOf, periodOfChat, storyOf } from "./line_story";
import { askedWhen } from "./planned";
import { isMember } from "./projects";
import { createTicketRecord } from "./tickets";
import { latestStaffRequest } from "./turn";
import { openedMessage, workTapped } from "./line_work";
import { planFiles, sentWith, type SentWith } from "./line_files";

const LIST = 10;
/** Spoken requests answered in one chat within ten minutes. Past it the bot says nothing. */
const ANSWERS = 10;
const ANSWER_WINDOW_MS = 10 * 60_000;
/** How long words and points wait for a tap. */
const REOPEN_MS = 24 * 60 * 60_000;
/** New issues the bot opens for one chat in one Bangkok day. */
const ISSUES_A_DAY = 10;

export const lineTalkEvent = v.object({
  webhookEventId: v.string(), lineChatId: v.string(), timestamp: v.number(), tap: v.optional(v.string()),
  replyToken: v.optional(v.string()), senderDigest: v.optional(v.string()), personDigest: v.optional(v.string()), senderCipher: v.optional(v.string()),
  when: v.optional(v.string()),
  /** The message the bot takes, so nothing else should read it. */
  messageId: v.optional(v.string()),
  week: v.optional(v.union(v.literal("this"), v.literal("last"))),
  /** Somebody asked what happened: an issue reference, or "" for the one they replied to. */
  story: v.optional(v.string()),
  /** The message replied to, and the words to add to its issue. */
  quoted: v.optional(v.string()), words: v.optional(v.string()), tags: v.optional(tagSpans),
  unsent: v.optional(v.string()),
  /** It is the bot's only if `quoted` is a message of the bot. */
  ifOurs: v.optional(v.boolean()),
});
type TalkEvent = Infer<typeof lineTalkEvent>;

const short = (value: unknown, limit = 256): value is string => typeof value === "string" && value.length > 0 && value.length <= limit;

/** A request in fixed words. `loose`: a reply without a tag, where "help" or "open" is about the issue. */
function requestIn(words: string, loose: boolean) {
  const when = asksWhen(words), week = asksWeek(words), story = asksStory(words);
  if (when) return { when: when.reference ?? "" };
  if (week) return { week };
  if (story) return { story: story.reference ?? "" };
  return asksWhatIsOpen(words) && !(loose && looseWords(words)) ? {} : undefined;
}

/**
 * Taps on our buttons, fixed requests, replies and withdrawals. Anything else is left to whoever reads messages.
 * Whether a reply is to the bot is only known where the database is, in `acceptLineTalk`.
 */
export async function trimLineTalk(botId: string, rawEvents: unknown[]): Promise<TalkEvent[]> {
  if (!lineTalkOn()) return [];
  const found: TalkEvent[] = [];
  for (const raw of rawEvents) {
    if (!raw || typeof raw !== "object") continue;
    const { type, mode, timestamp, webhookEventId, replyToken, source, postback, message, unsend } = raw as Record<string, unknown>;
    // A withdrawal counts whoever has control of the chat.
    if ((mode !== undefined && mode !== "active" && type !== "unsend") || !short(webhookEventId) || !Number.isSafeInteger(timestamp) || !source || typeof source !== "object") continue;
    const from = source as Record<string, unknown>, lineChatId = from.type === "group" ? from.groupId : from.type === "room" ? from.roomId : from.userId;
    if (!short(lineChatId)) continue;
    const common = { webhookEventId, lineChatId, timestamp: timestamp as number, ...(short(replyToken) ? { replyToken } : {}) };
    const sender = async () => short(from.userId) ? {
      senderDigest: await opaqueLineSenderDigest(botId, lineChatId, from.userId),
      personDigest: await opaqueLinePersonDigest(botId, from.userId), senderCipher: await sealLineSecret(from.userId),
    } : {};
    if (type === "postback") {
      const tap = (postback as { data?: unknown } | undefined)?.data;
      if (!short(tap, 300) || !readTap(tap)) continue;
      found.push({ ...common, tap, ...await sender() });
    } else if (type === "unsend") {
      const unsent = (unsend as { messageId?: unknown } | undefined)?.messageId;
      if (short(unsent)) found.push({ ...common, unsent });
    } else if (type === "message") {
      const { id, type: kind, text, mention, quotedMessageId } = (message ?? {}) as Record<string, unknown>;
      if (kind !== "text" || typeof text !== "string" || !short(id)) continue;
      const { hasSelf, text: words, tags } = triggerWords(text, mention);
      const quoted = short(quotedMessageId) ? quotedMessageId : undefined;
      // Alone with the bot nobody has to tag it, so there only the words count.
      const addressed = hasSelf || (from.type === "user" && !!words);
      if (!addressed && !(quoted && words)) continue;
      const request = requestIn(words, !hasSelf && !!quoted);
      if (request) {
        // "What happened" alone names no issue: only the message it replies to can.
        const needsQuoted = !addressed || request.story === "";
        if (needsQuoted && !quoted) continue;
        found.push({ ...common, messageId: id, ...request, ...(quoted ? { quoted } : {}), ...(needsQuoted ? { ifOurs: true } : {}), ...await sender() });
      } else if (quoted && words) {
        const cut = words.length === LINE_AI_MAX_TEXT_LENGTH && text.length > words.length;
        found.push({ ...common, messageId: id, quoted, ifOurs: true, words: cut ? `${words.slice(0, -1).replace(/[\uD800-\uDBFF]$/, "")}…` : words,
          ...(tags ? { tags } : {}), ...await sender() });
      }
    }
  }
  return found;
}

const chatOf = (ctx: MutationCtx, botId: Id<"lineBots">, lineChatId: string) =>
  ctx.db.query("lineChats").withIndex("by_bot_chat", q => q.eq("botId", botId).eq("lineChatId", lineChatId)).unique();

/** A reply to a message of the bot in this chat. Words for an issue also need somebody they can be saved for. */
async function repliesToBot(ctx: MutationCtx, botId: Id<"lineBots">, event: TalkEvent) {
  const chat = await chatOf(ctx, botId, event.lineChatId);
  // Most replies are between two people. This settles those before the bot, its Project and its lifecycle are read.
  if (!chat || !await sentIn(ctx, chat._id, event.quoted!).first()) return false;
  const talking = await talkingChat(ctx, chat);
  if (!talking || event.timestamp < chat.joinedAt) return false;
  const { rows, seen } = await sentAbout(ctx, talking.chat, event.quoted!);
  if (!rows.length) return false;
  // About an issue the chat may not hear of now, it gets no answer and nobody else reads it either.
  if (event.words === undefined || !seen.length) return true;
  // Where the bot answers by itself, every reply to it is read, whoever owns the issue.
  if (await readsByItself(ctx, talking, event.timestamp)) return true;
  const owner = await chatOwner(ctx, talking.chat);
  return !!owner && seen.some(ticket => mayAct(owner, ticket));
}

async function readsByItself(ctx: MutationCtx, talking: Talking, at: number) {
  return await answersByItself(ctx, { ...talking, connection: await readLineAiConnection(ctx, talking.project._id) }, at);
}

/** A withdrawn message adds nothing: what waits for a tap goes, and a late delivery finds the mark. */
async function withdraw(ctx: MutationCtx, botId: Id<"lineBots">, event: TalkEvent) {
  const chat = await chatOf(ctx, botId, event.lineChatId);
  if (!chat) return;
  const now = Date.now();
  await ctx.db.insert("lineTalkEvents", { ...event, botId, receivedAt: now, doneAt: now });
  for (const row of await ctx.db.query("lineReopens").withIndex("by_message", q => q.eq("chatId", chat._id).eq("messageId", event.unsent!)).take(5)) {
    await ctx.db.patch(row._id, { words: undefined, title: undefined, points: undefined, files: undefined, turnedAway: undefined });
  }
  await withdrawQuestion(ctx, chat._id, event.unsent!);
}

/** Returns the messages the bot takes only because they reply to it, so nothing else reads them. */
export async function acceptLineTalk(ctx: MutationCtx, botId: Id<"lineBots">, events: TalkEvent[]) {
  const taken = new Set<string>();
  for (const { messageId, ifOurs, ...event } of events) {
    const seen = await ctx.db.query("lineTalkEvents").withIndex("by_bot_event", q => q.eq("botId", botId).eq("webhookEventId", event.webhookEventId)).unique();
    if (!seen && ifOurs && !await repliesToBot(ctx, botId, event)) continue;
    if (ifOurs) taken.add(messageId!);
    if (seen) continue;
    if (event.unsent !== undefined) { await withdraw(ctx, botId, event); continue; }
    const eventId = await ctx.db.insert("lineTalkEvents", { ...event, ...(event.words === undefined ? {} : { messageId }), botId, receivedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.line_talk.act, { eventId });
  }
  return taken;
}

export type Talking = NonNullable<Awaited<ReturnType<typeof talkingChat>>>;
/** `about`: the issues of each message, when they are not all of `ticketIds`. */
export type Said = { messages: LineMessage[]; ticketIds: Id<"tickets">[]; about?: Id<"tickets">[][]; personId?: Id<"linePeople"> };
/** A line about one issue. */
export const note = (ticket: Doc<"tickets">, text: string, personId?: Id<"linePeople">): Said =>
  ({ messages: [textMessage(`${issueOf(ticket).reference} ${text}`)], ticketIds: [ticket._id], personId });

/** The person who stands for everybody who writes in the chat: active, still in the Project, and still of the chat's customer. */
export async function chatOwner(ctx: Pick<QueryCtx, "db">, chat: Doc<"lineChats">) {
  const owner = chat.ownerCustomerId && await ctx.db.get(chat.ownerCustomerId);
  return owner && owner.status === "active" && (chat.businessId === undefined || owner.businessId === chat.businessId) && await isMember(ctx, chat.projectId, { role: "customer", customerId: owner._id }) ? owner : undefined;
}

/** What is written or tapped in the chat goes on this Ticket: whoever stands for the chat could do it in the app. */
export const mayAct = (owner: Doc<"customers"> | undefined, ticket: Doc<"tickets">): owner is Doc<"customers"> =>
  !!owner && hasCustomer(ticket) && canReadTicket(customerActor(owner), ticket);

type Held = Doc<"lineReopens">;
/** Keeps words or points on the server until a tap, at most a day. The button carries only the ID. */
export async function hold(ctx: MutationCtx, chat: Doc<"lineChats">, row: Omit<Held, "_id" | "_creationTime" | "chatId" | "joinedAt" | "createdAt">) {
  const heldId = await ctx.db.insert("lineReopens", { ...row, chatId: chat._id, joinedAt: chat.joinedAt, createdAt: Date.now() });
  await ctx.scheduler.runAfter(REOPEN_MS, internal.line_talk.forget, { heldId });
  return heldId;
}

/** The start of a text, no longer than `limit` as the app counts it. No character is split. */
export function startOf(text: string, limit: number) {
  if (text.length <= limit) return text;
  const characters = Array.from(text);
  let count = 0, length = 0;
  while (length + characters[count].length <= limit) length += characters[count++].length;
  // A mark stays with its letter, and a joined emoji stays whole.
  while (count > 1 && (/^[\p{M}\p{Emoji_Modifier}\u200d]/u.test(characters[count]) || characters[count - 1] === "\u200d")) count--;
  return characters.slice(0, count).join("");
}

/**
 * A title no longer than a Ticket takes: the start of what somebody wrote, for an issue nobody named, or what
 * the AI offered.
 */
export function firstWords(text: string) {
  const clean = text.replace(/[\s\p{Cc}]+/gu, " ").trim();
  if (clean.length <= MAX_TITLE_LENGTH) return clean;
  const cut = startOf(clean, MAX_TITLE_LENGTH - 1);
  // Thai has no spaces between words, so a cut there stays where it falls.
  const space = cut.lastIndexOf(" ");
  return `${space > cut.length / 2 ? cut.slice(0, space) : cut}…`;
}

export type CannotOpen = "LINE_AI_ACT_NO_OWNER" | "LINE_AI_ACT_CREATE_OFF" | "LINE_AI_ACT_DAILY_ISSUES";
/**
 * A new issue from words written in the chat, for its Ticket owner, at most ten a day. The description is
 * what the person wrote, and nothing else. The photos sent with it follow; `left`: some file cannot.
 */
export async function openChatIssue(ctx: MutationCtx, talking: Talking, input: { title: string; words: string; digest: string; sent: SentWith }) {
  const { chat, project } = talking, now = Date.now();
  const owner = await chatOwner(ctx, chat);
  if (!owner) return "LINE_AI_ACT_NO_OWNER" satisfies CannotOpen;
  if (!chat.allowCreate) return "LINE_AI_ACT_CREATE_OFF" satisfies CannotOpen;
  const today = bangkokDay(now), count = chat.itselfOpened?.day === today ? chat.itselfOpened.count : 0;
  if (count >= ISSUES_A_DAY) return "LINE_AI_ACT_DAILY_ISSUES" satisfies CannotOpen;
  const text = validateTicketText(firstWords(input.title), input.words);
  const { person, session } = await lineSession(ctx, chat, owner, input.digest);
  const ticket = await createTicketRecord(ctx, {
    project, ...text, media: [], ownership: { origin: "customer", ownerCustomerId: owner._id },
    author: { sessionId: session._id, actorRole: "customer", actorCustomerId: owner._id, createdVia: "line" }, now,
  });
  await linkToChat(ctx, ticket, chat);
  await ctx.db.patch(chat._id, { itselfOpened: { day: today, count: count + 1 } });
  const left = await planFiles(ctx, talking, ticket._id, input.sent, { sessionId: session._id, customerId: owner._id });
  return { ticket, personId: person._id, left };
}

/** A line that names no issue. */
const plainly = (text: string): Said => ({ messages: [textMessage(text)], ticketIds: [] });

/**
 * Words a tap could not do anything with wait for staff, under the chat's settings of now, so that staff see
 * them. False: with the assistant off for the chat nobody would.
 */
export async function handOver(ctx: MutationCtx, intakeId: Id<"lineAiIntakes"> | undefined, words: string, passed: { choice: LineChoice; warning?: string }) {
  const intake = intakeId && await ctx.db.get(intakeId);
  const still = intake && await assistantEnrollment(ctx, { botId: intake.botId, chatId: intake.chatId, projectId: intake.projectId, joinedAt: intake.joinedAt });
  if (!intake || !still) return false;
  const current = {
    text: words, chatRevision: still.chat.assistantRevision ?? 0, botRevision: still.bot.assistantRevision ?? 0,
    projectVisibilityVersion: still.project.inboxVisibilityVersion ?? 0, connectionRevision: still.connection.revision,
  };
  await ctx.db.patch(intake._id, current);
  await passToStaff(ctx, { ...intake, ...current }, { ...passed, connection: still.connection, says: true });
  return true;
}

/** What staff read the words as, when a tap hands them over. */
export const readAs = (intent: "report" | "again", ref: string | null, title: string | null): LineChoice =>
  ({ intent, ref, answerId: null, period: null, title, summary: null, points: [], sure: true });

/**
 * "No, something new": the same words become a new issue, so nobody types twice. What the bot may not
 * open goes to the team, as any new problem it may not open does.
 */
async function somethingNew(ctx: MutationCtx, talking: Talking, event: Doc<"lineTalkEvents">, held: Held): Promise<Said> {
  const texts = lineTexts[talking.bot.locale], words = held.words;
  if (words === undefined || Date.now() >= held.createdAt + REOPEN_MS) return plainly(texts.closed);
  await ctx.db.patch(held._id, { words: undefined, title: undefined, files: undefined, turnedAway: undefined });
  const title = firstWords(held.title ?? words);
  const made = await openChatIssue(ctx, talking, { title, words, digest: held.digest, sent: sentWith(held) });
  if (typeof made !== "string") {
    return {
      messages: [await openedMessage(ctx, talking, made.ticket, made.left)], ticketIds: [made.ticket._id],
      personId: event.senderDigest === held.digest ? made.personId : undefined,
    };
  }
  const passed = await handOver(ctx, held.intakeId, words, { warning: made, choice: readAs("report", null, title) });
  return plainly(passed ? texts.passed : texts.notPassed);
}

async function tapped(ctx: MutationCtx, talking: Talking, event: Doc<"lineTalkEvents">, tap: Exclude<LineTap, { kind: "work" }>): Promise<Said | undefined> {
  if (tap.kind === "help") return await readyTap(ctx, talking, event, tap);
  const { chat, bot } = talking, texts = lineTexts[bot.locale];
  const askId = tap.kind === "ask" ? ctx.db.normalizeId("customerAsks", tap.id) : null, ask = askId && await ctx.db.get(askId);
  const changeId = tap.kind === "fixed" ? ctx.db.normalizeId("ticketEvents", tap.id) : null, change = changeId && await ctx.db.get(changeId);
  const heldId = tap.kind === "reopen" || tap.kind === "agree" ? ctx.db.normalizeId("lineReopens", tap.id) : null, held = heldId && await ctx.db.get(heldId);
  if (held && (held.chatId !== chat._id || held.joinedAt !== chat.joinedAt)) return undefined;
  // "Something new" is about the words, whatever became of the old issue.
  if (tap.kind === "reopen" && !tap.open && held?.again) return await somethingNew(ctx, talking, event, held);
  const ticketId = ask?.ticketId ?? change?.ticketId ?? held?.ticketId, ticket = ticketId ? await ctx.db.get(ticketId) : null;
  // A button that belongs to another chat gets no answer at all. What waited for an issue that has gone,
  // or that the chat may no longer hear of, is answered without naming it.
  if (!ticket || !chatMaySee(chat, await chatLink(ctx, ticket._id), ticket)) return heldId ? plainly(texts.closed) : undefined;
  const say = (text: string, personId?: Id<"linePeople">) => note(ticket, text, personId);
  const owner = await chatOwner(ctx, chat);
  if (!mayAct(owner, ticket)) return say(texts.closed);
  const act = async () => {
    const { person, session } = await lineSession(ctx, chat, owner, event.senderDigest ?? "unknown");
    return { person, as: { ...ctx, actor: customerActor(owner), session } };
  };

  if (tap.kind === "agree") {
    const points = held!.points;
    if (!points || Date.now() >= held!.createdAt + REOPEN_MS) return say(texts.closed);
    await ctx.db.patch(held!._id, { points: undefined });
    if (!tap.right) return say(texts.writeAgain);
    // An older question cannot replace what was confirmed since it was asked.
    // Also when that was taken back meanwhile.
    if (((await agreementsOf(ctx, ticket._id).first())?.askedAt ?? 0) > held!.createdAt) return say(texts.closed);
    const { person } = await act();
    await recordAgreement(ctx, ticket, { chatId: chat._id, points, personId: person._id, askedAt: held!.createdAt });
    return say(texts.writtenDown, person._id);
  }

  if (tap.kind === "reopen") {
    const words = held!.words;
    if (words === undefined || Date.now() >= held!.createdAt + REOPEN_MS) return say(texts.closed);
    await ctx.db.patch(held!._id, { words: undefined, title: undefined, files: undefined, turnedAway: undefined });
    const done = ticket.status === "done", now = statusWord(texts, ticket);
    if (!tap.open) return say(done ? texts.staysClosed : now);
    // An old button cannot speak for a later fix.
    const later = done && (await statusEvent(ctx, ticket._id))?._id !== held!.closeEventId;
    // Already open, and the team has asked something since: these words were not written as its answer.
    // The team's own words answer nothing, so they still go on.
    if (later || (!done && expectsPlainAnswer(ticket) && !await teamSender(ctx, chat, held!.digest))) {
      // Somebody said it is back, so staff get the words.
      if (!held!.again) return say(later ? texts.closed : now);
      const passed = await handOver(ctx, held!.intakeId, words, { choice: readAs("again", issueOf(ticket).reference, null) });
      return say(passed ? texts.passed : texts.notPassed);
    }
    const tapper = done ? await act() : undefined;
    if (tapper) await confirmFixed.handler(tapper.as, { ticketId: ticket._id, fixed: false, expectedVersion: ticket.version });
    // Under the name of who wrote the words, which need not be who tapped.
    const { by } = await addFromLine(ctx, ticket._id, { chat, owner, digest: held!.digest, body: words, requestId: `line:${event._id}` });
    const left = await planFiles(ctx, talking, ticket._id, sentWith(held!), by) ? ` ${texts.fileLeftOut}` : "";
    if (!tapper) return say(texts.added + left);
    const lines = held!.again && (await lastClose(ctx, ticket._id))?.lines;
    return say((lines ? texts.openWithLast : texts.keepGoing) + left, tapper.person._id);
  }

  if (tap.kind === "fixed") {
    if (ticket.status !== "done" || (await statusEvent(ctx, ticket._id))?._id !== changeId) return say(statusWord(texts, ticket));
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
  if (given && await lineWriterReader(ctx)(given.sessionId) === undefined) return say(texts.answeredElsewhere);
  const { person, as } = await act();
  await answer.handler(as, { id: ask!._id, answers: [{ questionId: question.id, choices: [tap.choice] }], requestId: `line:${event._id}` });
  return say(texts.saved(tap.choice === ASK_UNSURE ? texts.unsure : label), person._id);
}

type From = { chat: Doc<"lineChats">; owner: Doc<"customers">; digest: string; body: string; requestId: string };
/**
 * Words written to the bot go on the issue: as the chat's Ticket owner's, or as the team's when a person
 * staff marked as Team wrote them. `by` is who their photos go under.
 */
export async function addFromLine(ctx: MutationCtx, ticketId: Id<"tickets">, { chat, owner, digest, body, requestId }: From) {
  const { person, session } = await lineSession(ctx, chat, owner, digest);
  let teamMessageId: Id<"ticketMessages"> | undefined;
  if (await teamSender(ctx, chat, digest)) {
    teamMessageId = await postLineTeamMessage(ctx, ticketId, { body, requestId, authorSessionId: session._id });
    // The team has spoken in the chat, so the quiet clock starts again.
    await chatHeard(ctx, chat._id, [ticketId]);
  } else await addWords({ ...ctx, actor: customerActor(owner), session }, ticketId, body, requestId);
  return { personId: person._id, by: { sessionId: session._id, customerId: owner._id, ...(teamMessageId ? { teamMessageId } : {}) } };
}

/** A customer's message on the issue, as the app would send it. */
export async function addWords(as: Parameters<typeof sendMessage.handler>[0], ticketId: Id<"tickets">, body: string, requestId: string) {
  const ticket = (await as.db.get(ticketId))!;
  // While the team waits for an answer, what the customer writes is that answer.
  const answering = expectsPlainAnswer(ticket) ? {
    answeringRequest: true, expectedVersion: ticket.version,
    answerRequest: ticket.latestReply?.awaitingCustomer ? (await latestStaffRequest(as, ticketId))?._id ?? null : null,
  } : {};
  await sendMessage.handler(as, { id: ticketId, body, requestId, ...answering });
}

/** Everything this chat asked for that is not done, newest first. */
export const openInChat = async (ctx: MutationCtx, chat: Doc<"lineChats">) => (await chatTickets(ctx, chat)).filter(({ ticket }) => ticket.status !== "done");

/** The chat has just read the day it has, or that it has none, so that is no news later. */
async function knowsDay(ctx: MutationCtx, link: Doc<"lineAiTicketLinks">, ticket: Doc<"tickets">) {
  if (link.planned !== ticket.plannedFor) await ctx.db.patch(link._id, { planned: ticket.plannedFor });
}

/** The questions of these issues that wait for the chat, as many as fit beside one other message. */
async function openQuestions(ctx: MutationCtx, tickets: Doc<"tickets">[], texts: LineTexts) {
  const questions: { message: LineMessage; ticketId: Id<"tickets"> }[] = [];
  for (const ticket of tickets) {
    if (!ticket.openAsks?.length) continue;
    for (const ask of await ticketAsks(ctx, ticket._id)) {
      if (ask.state === "open" && questions.length < LINE_MESSAGES - 1) questions.push({ message: await askNews(ctx, ticket, ask, texts), ticketId: ticket._id });
    }
  }
  return questions;
}

/** One message about several issues, then the questions that wait. */
function withQuestions(message: LineMessage, shown: Id<"tickets">[], questions: Awaited<ReturnType<typeof openQuestions>>): Said {
  return {
    messages: [message, ...questions.map(question => question.message)], ticketIds: shown,
    about: [shown, ...questions.map(question => [question.ticketId])],
  };
}

/** The open issues, and the questions that wait for the chat. */
export async function whatIsOpen(ctx: MutationCtx, { chat, bot }: Talking): Promise<Said> {
  const texts = lineTexts[bot.locale], open = await openInChat(ctx, chat);
  const shown = open.slice(0, LIST);
  for (const { ticket, link } of shown) {
    const status = lineStatus(ticket.status);
    // They have just read it, so the same status is no news later.
    if (link.told !== status) await ctx.db.patch(link._id, { told: status });
    await knowsDay(ctx, link, ticket);
  }
  const list = openIssues(texts, shown.map(({ ticket }) => {
    const { day, passed } = dayOf(ticket, bot.locale);
    return { ...issueOf(ticket), status: lineStatus(ticket.status), ...(day && !passed ? { day } : {}) };
  }), open.length);
  return withQuestions(list, shown.map(({ ticket }) => ticket._id), await openQuestions(ctx, shown.map(({ ticket }) => ticket), texts));
}

export async function catchUp(ctx: MutationCtx, { chat, bot }: Talking, period: LinePeriod): Promise<Said> {
  const texts = lineTexts[bot.locale], week = await periodOfChat(ctx, chat, bot.locale, period);
  const fixed = week.fixed.slice(0, WEEK_LIST), working = week.working.slice(0, WEEK_LIST), waiting = week.waiting.slice(0, WEEK_LIST);
  const message = weekMessage(texts, {
    period, days: week.days,
    fixed: week.fixed.map(({ ticket, line }) => ({ ...issueOf(ticket), line })),
    working: week.working.map(ticket => {
      const { day, passed } = dayOf(ticket, bot.locale);
      return { ...issueOf(ticket), ...(day && !passed ? { day } : {}) };
    }),
    waiting: week.waiting.map(issueOf),
  });
  const shown = [...fixed.map(row => row.ticket), ...working, ...waiting].map(ticket => ticket._id);
  return withQuestions(message, shown, await openQuestions(ctx, waiting, texts));
}

/** A number as written, as this chat's issue. Another chat's number finds nothing, so it tells nothing about it. */
export async function issueNamed(ctx: MutationCtx, { chat, project }: Talking, reference: string) {
  const [key, digits] = reference.split("-"), parsed = parseTicketReference(`${key}-${digits.padStart(4, "0")}`);
  const link = parsed?.projectKey === project.key ? await ctx.db.query("lineAiTicketLinks").withIndex("by_chat_ticket",
    q => q.eq("chatId", chat._id).eq("joinedAt", chat.joinedAt).eq("ticketNumber", parsed.ticketNumber)).unique() : null;
  const ticket = link && await ctx.db.get(link.ticketId);
  return link && chatMaySee(chat, link, ticket) ? { ticket, link } : undefined;
}

/** A reply to a message about several issues names none. It is asked to, once for that message. */
async function whichOne(ctx: MutationCtx, { bot }: Talking, { rows, seen }: SentAbout): Promise<Said | undefined> {
  if (!seen.length || rows.some(row => row.hinted)) return undefined;
  for (const row of rows) await ctx.db.patch(row._id, { hinted: true });
  return { messages: [textMessage(lineTexts[bot.locale].writeNumber)], ticketIds: seen.map(ticket => ticket._id) };
}

export async function whatHappened(ctx: MutationCtx, talking: Talking, reference: string, about?: SentAbout): Promise<Said | undefined> {
  if (!reference && about && about.rows.length > 1) return await whichOne(ctx, talking, about);
  const ticket = reference ? (await issueNamed(ctx, talking, reference))?.ticket : about?.seen[0];
  if (!ticket) return undefined;
  const { issue, facts } = await storyOf(ctx, ticket, talking.bot.locale);
  return { messages: [storyMessage(issue, facts)], ticketIds: [ticket._id] };
}

/** "When?" is answered from the saved day. Without one the team hears that somebody asked. */
export async function whenIsItReady(ctx: MutationCtx, talking: Talking, reference: string, team: boolean): Promise<Said | undefined> {
  const { chat, bot } = talking, texts = lineTexts[bot.locale];
  if (reference) {
    const named = await issueNamed(ctx, talking, reference);
    if (!named) return undefined;
    const { ticket, link } = named, done = ticket.status === "done", { day, passed } = dayOf(ticket, bot.locale);
    // Our own team asking is nothing to remind the team of.
    const told = !team && !done && (!day || passed) && await askedWhen(ctx, ticket);
    if (!done) await knowsDay(ctx, link, ticket);
    return { messages: [textMessage(`${heading(issueOf(ticket))}\n${whenAnswer(texts, { done, day, passed, told, declined: declinedClose(ticket) })}`)], ticketIds: [ticket._id] };
  }
  const open = await openInChat(ctx, chat), shown = open.slice(0, LIST), issues = [];
  let told = false;
  for (const { ticket, link } of shown) {
    const issue = { ...issueOf(ticket), ...dayOf(ticket, bot.locale) };
    if (!team && (!issue.day || issue.passed) && await askedWhen(ctx, ticket)) told = true;
    await knowsDay(ctx, link, ticket);
    issues.push(issue);
  }
  return { messages: [whenList(texts, issues, open.length, told)], ticketIds: shown.map(({ ticket }) => ticket._id) };
}

/** Ten spoken requests were answered in this chat lately. Taps do not count. */
export async function saidEnough(ctx: MutationCtx, chat: Doc<"lineChats">) {
  const lately = await ctx.db.query("lineDeliveries").withIndex("by_spoken", q => q.eq("chatId", chat._id).gt("spokenAt", Date.now() - ANSWER_WINDOW_MS)).take(ANSWERS);
  return lately.length >= ANSWERS;
}

/** When a reply asks "when?" without a number, it means the issue of the message it replies to. */
async function whenAsked(ctx: MutationCtx, talking: Talking, reference: string, team: boolean, about?: SentAbout) {
  if (reference || !about?.rows.length || about.rows.length > 1) return await whenIsItReady(ctx, talking, reference, team);
  return about.seen[0] && await whenIsItReady(ctx, talking, issueOf(about.seen[0]).reference, team);
}

type Reply = {
  words: string; messageId: string; senderDigest?: string; requestId: string;
  /** Photos sent with the words. They go where the words go. */
  files?: SentWith["files"];
  turnedAway?: string[];
  answers: { replyToken?: string; receivedAt: number };
};

/** The one issue a reply speaks of: the only one of the message replied to, or the one whose number it writes. */
export function repliedIssue({ rows, seen }: SentAbout, words: string): Doc<"tickets"> | undefined {
  if (rows.length <= 1) return seen[0];
  const written = writtenReferences(words).map(reference => reference.split("-"));
  const named = seen.filter(row => written.some(([key, digits]) => key.toUpperCase() === row.projectKey && Number(digits) === row.ticketNumber));
  return named.length === 1 ? named[0] : undefined;
}

/**
 * The words of a reply go on its issue. A closed one is opened again only on a yes, which is asked for only
 * within the answer limit. `saved`: the words are kept, on the issue or until that yes.
 */
export async function keepReply(ctx: MutationCtx, talking: Talking, ticket: Doc<"tickets">, owner: Doc<"customers">, reply: Reply) {
  const { chat, bot } = talking, texts = lineTexts[bot.locale], limited = await saidEnough(ctx, chat);
  const answers = async (said: Said) => { await queueDelivery(ctx, talking, { ...said, answers: reply.answers, spoken: true }); };
  const digest = reply.senderDigest ?? "unknown";
  const { person } = await lineSession(ctx, chat, owner, digest);
  let saved: "added" | "asked" | "told" | undefined;
  if (ticket.status !== "done") {
    const { by } = await addFromLine(ctx, ticket._id, { chat, owner, digest, body: reply.words, requestId: reply.requestId });
    saved = "added";
    const left = await planFiles(ctx, talking, ticket._id, sentWith(reply), by);
    if (!limited) await answers(note(ticket, left ? `${texts.added} ${texts.fileLeftOut}` : texts.added));
  } else if (await teamSender(ctx, chat, digest)) {
    // Only the customer says that a fixed issue is not fixed.
    saved = "told";
    if (!limited) await answers(note(ticket, statusWord(texts, ticket)));
  } else if (!limited) {
    const heldId = await hold(ctx, chat, {
      ticketId: ticket._id, closeEventId: (await statusEvent(ctx, ticket._id))?._id, messageId: reply.messageId, words: reply.words, digest,
      ...(reply.files?.length ? { files: reply.files } : {}), ...(reply.turnedAway ? { turnedAway: reply.turnedAway } : {}),
    });
    saved = "asked";
    await answers({ messages: [reopenMessage(texts, issueOf(ticket), heldId)], ticketIds: [ticket._id] });
  }
  return { personId: person._id, saved };
}

/** Where the bot answers by itself, the AI reads a reply first. What it cannot sort goes the way of step 3. */
async function handToAi(ctx: MutationCtx, talking: Talking, event: Doc<"lineTalkEvents">) {
  const { chat, bot } = talking, messageId = event.messageId!;
  if (!event.senderDigest || !await readsByItself(ctx, talking, event.timestamp)) return false;
  // Words about an issue the chat may not hear of are never sent anywhere.
  if (!(await sentAbout(ctx, chat, event.quoted!)).seen.length) return false;
  await acceptLineAiEvents(ctx, { bot, now: Date.now(), events: [{
    eventType: "text", webhookEventId: event.webhookEventId, timestamp: event.timestamp, kind: chat.kind, lineChatId: chat.lineChatId,
    messageId, senderDigest: event.senderDigest, text: event.words!, quoted: event.quoted, ...(event.tags ? { tags: event.tags } : {}),
    ...(event.replyToken ? { replyToken: event.replyToken } : {}), ...(event.senderCipher ? { senderCipher: event.senderCipher } : {}),
  }] }, {
    onSchedule: async (_ctx, { intakeId, availableAt }) => {
      await ctx.scheduler.runAfter(Math.max(0, availableAt - Date.now()), internal.line_ai_processing.process, { intakeId });
    },
  });
  return !!await ctx.db.query("lineAiIntakes").withIndex("by_bot_message", q => q.eq("botId", bot._id).eq("messageId", messageId)).unique();
}

/** A reply in words: read by the AI where the bot answers by itself, and otherwise saved on its issue. */
async function addFromReply(ctx: MutationCtx, talking: Talking, event: Doc<"lineTalkEvents">): Promise<Id<"linePeople"> | undefined> {
  const { chat } = talking, words = event.words!;
  if (await ctx.db.query("lineTalkEvents").withIndex("by_bot_unsent", q => q.eq("botId", event.botId).eq("lineChatId", event.lineChatId).eq("unsent", event.messageId!)).first()) return undefined;
  if (await handToAi(ctx, talking, event)) return undefined;
  const about = await sentAbout(ctx, chat, event.quoted!), ticket = repliedIssue(about, words);
  if (!ticket && about.rows.length > 1) {
    const asked = await saidEnough(ctx, chat) ? undefined : await whichOne(ctx, talking, about);
    if (asked) await queueDelivery(ctx, talking, { ...asked, answers: event, spoken: true });
    return undefined;
  }
  const owner = await chatOwner(ctx, chat);
  if (!ticket || !mayAct(owner, ticket)) return undefined;
  return (await keepReply(ctx, talking, ticket, owner, {
    words, messageId: event.messageId!, senderDigest: event.senderDigest, requestId: `line:${event._id}`, answers: event,
  })).personId;
}

/** Does what one tap, request or reply asks for and queues the answer. Returns whose name to look up. */
export async function actOnTalk(ctx: MutationCtx, event: Doc<"lineTalkEvents">) {
  const talking = await talkingChat(ctx, await chatOf(ctx, event.botId, event.lineChatId));
  // Something from before the bot joined this time is not this chat's to use.
  if (!talking || event.timestamp < talking.chat.joinedAt) return undefined;
  const { chat, bot } = talking;
  if (event.tap !== undefined) {
    const tap = readTap(event.tap);
    // Every button is the customer's to press. It stays for them.
    if (tap && await isTeam(ctx, bot._id, event.personDigest)) {
      const personId = await seePerson(ctx, chat, event.senderDigest, event.personDigest), person = personId && await ctx.db.get(personId);
      // Once in a while is enough: a colleague who keeps tapping must not use up the chat's answers.
      if (person && !((person.toldAt ?? 0) > Date.now() - ANSWER_WINDOW_MS) && !await saidEnough(ctx, chat)) {
        await ctx.db.patch(person._id, { toldAt: Date.now() });
        await queueDelivery(ctx, talking, { ...plainly(lineTexts[bot.locale].forCustomer), answers: event, spoken: true });
      }
      return personId;
    }
    const said = tap && (tap.kind === "work" ? await workTapped(ctx, talking, event.senderDigest, tap) : await tapped(ctx, talking, event, tap));
    // "Still stuck" may have said what there is to say already, and only names who tapped.
    if (said?.messages.length) await queueDelivery(ctx, talking, { ...said, answers: event });
    await seePerson(ctx, chat, event.senderDigest, event.personDigest, true);
    return said?.personId;
  }
  const seen = await seePerson(ctx, chat, event.senderDigest, event.personDigest);
  const team = await teamSender(ctx, chat, event.senderDigest);
  if (event.words !== undefined) return await addFromReply(ctx, talking, event) ?? seen;
  // Checked first: a request that gets no answer changes nothing.
  if (await saidEnough(ctx, chat)) return seen;
  const about = event.quoted === undefined ? undefined : await sentAbout(ctx, chat, event.quoted);
  // A reply to what was said about an issue the chat may not hear of now gets no answer, whatever it asks.
  if (about?.rows.length && !about.seen.length) return seen;
  const said = event.week !== undefined ? await catchUp(ctx, talking, event.week === "last" ? "last_week" : "this_week")
    : event.story !== undefined ? await whatHappened(ctx, talking, event.story, about)
    : event.when !== undefined ? await whenAsked(ctx, talking, event.when, team, about)
    : await whatIsOpen(ctx, talking);
  if (said) await queueDelivery(ctx, talking, { ...said, answers: event, spoken: true });
  return seen;
}
