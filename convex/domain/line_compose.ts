/** Turns waiting news into the messages one LINE request carries. */
import { declinedClose } from "../../shared/request";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import { LINE_MESSAGES, LINE_TEXT, askMessage, askedMessage, fixedMessage, heading, lineStatus, lineTexts, pageMessage, plannedNews, priceMessage, textMessage, type LineLocale, type LineMessage, type LineTexts } from "../../shared/line-messages";
import { priceAccepted } from "../../shared/page-questions";
import { bangkokDay, dayName, shortDay } from "../../shared/planned-day";
import { partRequestId } from "../../shared/reply-text";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { outsideLine } from "../../shared/ticket-pages";
import { agreementsOf } from "./agreements";
import { askQuestions } from "./ask_hooks";
import { namesAmount, onPricedPage } from "./ask_price";
import { pageImages, photoImages } from "./chat_pictures";
import { currentClosing } from "./closings";
import { admittedLineProject } from "./line";
import { currentLineLifecycle } from "./line_ai_review";
import { chatLink, chatMaySee, lineTalkEnabled, STATUS_WAIT_MS } from "./line_news";
import { pageFrames } from "./page_files";
import { pageLink } from "./pages";
import { fixedIn } from "./versions";

type Reader = Pick<QueryCtx, "db">;
type Ticket = Doc<"tickets">;

/** A message that LINE has not taken by then is old news. */
export const DELIVERY_FRESH_MS = 6 * 60 * 60_000;
/** LINE promises a minute. */
const REPLY_TOKEN_MS = 50_000;

/** Where the bot may talk now: a running bot in an approved chat it has not left, for a Project in use. */
export async function talkingChat(ctx: Reader, chat: Doc<"lineChats"> | null) {
  if (!chat || chat.state !== "active" || !await lineTalkEnabled(ctx)) return null;
  const [bot, project] = await Promise.all([ctx.db.get(chat.botId), admittedLineProject(ctx, chat.projectId)]);
  return bot?.state === "active" && bot.projectId === chat.projectId && project && await currentLineLifecycle(ctx, chat) ? { chat, bot, project } : null;
}

export const issueOf = (ticket: Ticket) => ({ reference: formatTicketNumber(ticket.ticketNumber, ticket.projectKey), title: ticket.title });

/** The app opens on the issue, for its owner. Without the app's address there is no link. */
export function customerLink(ticket: Ticket, extra: { ask?: string; page?: string } = {}) {
  const [app] = pageFrames();
  return app && outsideLine(`${app}/customer?${new URLSearchParams({ project: ticket.projectKey, ticket: ticket._id, ...extra })}`);
}

/** It is about money, so none of its words are for a chat, and it is not answered there: nobody can tell who taps. */
export const asksAboutPrice = async (ctx: Reader, ask: Doc<"customerAsks">) => !!ask.price || await onPricedPage(ctx, ask) || namesAmount(ask.title, await askQuestions(ctx, ask._id));

/** All a chat hears about a page with a price: that there is one, and where its owner sees it. */
const priceNews = (ticket: Ticket, texts: LineTexts, extra: { ask?: string; page?: string }) => priceMessage(texts, issueOf(ticket), customerLink(ticket, extra));

export async function askNews(ctx: Reader, ticket: Ticket, ask: Doc<"customerAsks">, texts: LineTexts) {
  if (ask.price || await onPricedPage(ctx, ask)) return priceNews(ticket, texts, { ask: ask._id });
  const questions = await askQuestions(ctx, ask._id), link = customerLink(ticket, { ask: ask._id });
  return namesAmount(ask.title, questions) ? askedMessage(texts, issueOf(ticket), link)
    : askMessage(texts, issueOf(ticket), { id: ask._id, sentAt: ask.sentAt!, title: ask.title, questions }, link);
}

/** What a shared page looks like in the chat. Its owner signs in, unless anyone with the link may open it. */
async function pageNews(ctx: Reader, ticket: Ticket, page: Doc<"ticketPages">, locale: LineLocale) {
  const open = pageLink(page), link = page.audience === undefined ? open && outsideLine(open) : customerLink(ticket, { page: page._id });
  const title = typeof page.title === "string" ? page.title : page.title?.[locale];
  return link && title ? pageMessage(lineTexts[locale], issueOf(ticket), title, await pageImages(ctx, page._id), link) : undefined;
}

/** The change that gave the Ticket its status. */
export async function statusEvent(ctx: Reader, ticketId: Id<"tickets">) {
  const events = await ctx.db.query("ticketEvents").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).order("desc").take(50);
  return events.find(event => event.before?.status !== event.after?.status);
}

/** Why the day it has now was chosen, as whoever moved it wrote. */
async function movedBecause(ctx: Reader, ticket: Ticket) {
  const events = await ctx.db.query("ticketEvents").withIndex("by_ticket", q => q.eq("ticketId", ticket._id)).order("desc").take(50);
  return events.find(event => event.action === "planned_changed" && event.after?.plannedFor === ticket.plannedFor)?.reason;
}

/** Words for the issue's own message, a message that stands alone, or both. */
type Piece = { line?: string; message?: LineMessage };

/** Whether the way to answer stands under this message. A long text asks with its first part, and the way stands under its last. */
async function asksUnder(ctx: Reader, message: Doc<"ticketMessages">) {
  const sentAs = (requestId: string) => ctx.db.query("ticketMessages")
    .withIndex("by_ticket_request", q => q.eq("ticketId", message.ticketId).eq("requestId", requestId)).unique();
  const [, start, part] = /^(.+):(\d)$/.exec(message.requestId) ?? [];
  const first = start ? await sentAs(start) : null;
  if (await sentAs(first ? partRequestId(start, Number(part) - 1) : partRequestId(message.requestId, 0))) return false;
  // With a link or files the first part leads to the app already.
  return first ? first.requestReply !== false && !first.link && !first.mediaKeys?.length : message.requestReply !== false;
}

/** What one row still has to say, or nothing. */
async function pieceOf(ctx: Reader, row: Doc<"lineNews">, ticket: Ticket, link: Doc<"lineAiTicketLinks">, locale: LineLocale): Promise<Piece | undefined> {
  const texts = lineTexts[locale];
  if (row.kind === "planned") {
    const day = ticket.plannedFor;
    // A fixed issue has no day left to talk about.
    if (ticket.status === "done" || link.planned === day) return undefined;
    if (day === undefined) return { line: texts.noDayNow };
    return { line: plannedNews(texts, dayName(day, locale), link.planned !== undefined, link.planned === undefined ? undefined : await movedBecause(ctx, ticket)) };
  }
  if (row.kind === "status") {
    const status = lineStatus(ticket.status);
    if (link.told === status) return undefined;
    if (status === "working") return { line: texts.working };
    // What the team waits for is a question or a message of its own.
    if (status !== "done" || declinedClose(ticket)) return undefined;
    const fixed = ticket.customerCheck === "asked" ? await statusEvent(ctx, ticket._id) : undefined;
    const closing = await currentClosing(ctx, ticket), version = await fixedIn(ctx, ticket);
    if (!fixed && !closing) return { line: version ? `${texts.done}\n${texts.fixedIn(version)}` : texts.done };
    return { message: fixedMessage(texts, issueOf(ticket), fixed?._id, closing ?? undefined, await photoImages(ctx, ticket._id, closing?.pictures ?? []), version) };
  }
  if (row.kind === "reply") {
    const message = await ctx.db.get(row.messageId!);
    if (!message || message.ticketId !== ticket._id) return undefined;
    const { link: shared, body, mediaKeys } = message;
    const page = shared?.kind === "page" ? await ctx.db.get(shared.pageId) : null;
    // The words that went with a price stay in the app. A price taken back says nothing.
    if (page?.priced) return page.state === "published" && page.audience !== "staff" ? { message: priceNews(ticket, texts, { page: page._id }) } : undefined;
    // A page taken back before the message went out is not named.
    const template = page?.template ? page : undefined, taken = !!template && (template.state !== "published" || template.audience === "staff");
    const card = template && !taken ? await pageNews(ctx, ticket, template, locale) : undefined;
    const at = (name: string, address: string | undefined) => address ? `${name}: ${address}` : name;
    // A page or a file opens in the app, where its owner is signed in. The chat gets no open address to it.
    const extras = [
      ...(shared && !card && !taken ? [shared.kind === "external" ? shared.url : at(texts.page, customerLink(ticket, { page: shared.pageId }))] : []),
      ...(mediaKeys?.length ? [at(texts.files(mediaKeys.length), customerLink(ticket))] : []),
    ];
    const asks = ticket.status === "waiting" && !extras.length && !card && await asksUnder(ctx, message) && customerLink(ticket);
    const line = [body, ...extras, ...(asks ? [at(texts.answer, asks)] : [])].filter(Boolean).join("\n");
    return card ? { ...(line ? { line } : {}), message: card } : line ? { line } : undefined;
  }
  if (row.kind === "unagreed") {
    // Put back, or written anew since: there is nothing to say.
    const newest = await agreementsOf(ctx, ticket._id).first();
    return newest?._id === row.agreementId && newest?.takenBackAt !== undefined
      ? { line: texts.takenBack(shortDay(bangkokDay(newest.createdAt), locale)) } : undefined;
  }
  const ask = await ctx.db.get(row.askId!);
  if (row.kind === "accepted") {
    if (ask?.state !== "answered" || !await onPricedPage(ctx, ask)) return undefined;
    const given = await ctx.db.query("questionAnswers").withIndex("by_ask", q => q.eq("askId", ask._id)).unique();
    return given && priceAccepted(given.answers) ? { line: texts.priceAccepted } : undefined;
  }
  return ask?.state === "open" ? { message: await askNews(ctx, ticket, ask, texts) } : undefined;
}

/** Everything about one issue stands together: its words in one message, then its questions. */
type Block = { ticket: Ticket; lines: string[]; messages: LineMessage[] };
const size = (blocks: Block[]) => blocks.reduce((total, block) => total + Number(block.lines.length > 0) + block.messages.length, 0);
const words = ({ ticket, lines }: Block) => [heading(issueOf(ticket)), lines.join("\n\n")].join("\n");

/** Adds it, unless the request or the message is full. */
function place(blocks: Block[], ticket: Ticket, piece: Piece) {
  const found = blocks.find(block => block.ticket._id === ticket._id), block = found ?? { ticket, lines: [], messages: [] };
  const { line, message } = piece, added = Number(!!line && !block.lines.length) + Number(!!message);
  if (size(blocks) + added > LINE_MESSAGES) return false;
  if (line && block.lines.length && words(block).length + line.length + 2 > LINE_TEXT) return false;
  if (line) block.lines.push(line);
  if (message) block.messages.push(message);
  if (!found) blocks.push(block);
  return true;
}

/** Sends what is due in this chat, as one request. What does not fit goes with the next one. */
export async function flushNews(ctx: MutationCtx, chatId: Id<"lineChats">) {
  const now = Date.now(), limit = 50;
  // Changes that would go out within the next moments ride along. Those that wait for the morning do not.
  const rows = await ctx.db.query("lineNews").withIndex("by_chat_state", q => q.eq("chatId", chatId).eq("state", "waiting").lte("dueAt", now + STATUS_WAIT_MS)).take(limit);
  if (!rows.some(row => row.dueAt <= now)) return;
  const talking = await talkingChat(ctx, await ctx.db.get(chatId));
  const chat = talking?.chat.notify === "off" ? undefined : talking?.chat;
  const blocks: Block[] = [], sent: Id<"lineNews">[] = [], shown = new Set<string>(), later = new Set<Id<"tickets">>();
  let left = rows.length === limit;
  // "We're on it" reads before the day, whichever was set first.
  rows.sort((a, b) => Number(a.kind === "planned") - Number(b.kind === "planned") || a.dueAt - b.dueAt);
  for (const row of rows) {
    // The parts of a long text stay in order: after one that does not fit, the rest of its Ticket waits, too.
    if (later.has(row.ticketId)) continue;
    const link = await chatLink(ctx, row.ticketId), ticket = await ctx.db.get(row.ticketId);
    const piece = chat && talking && link && row.joinedAt === chat.joinedAt && chatMaySee(chat, link, ticket)
      ? await pieceOf(ctx, row, ticket, link, talking.bot.locale) : undefined;
    // A question and its reminder are one message.
    const key = piece?.message && !piece.line ? JSON.stringify(piece.message) : undefined;
    if (!piece || (key && shown.has(key))) await ctx.db.patch(row._id, { state: "dropped", updatedAt: now });
    else if (place(blocks, ticket!, piece)) { sent.push(row._id); if (key) shown.add(key); }
    else { left = true; later.add(row.ticketId); continue; }
    if (row.kind === "status" && chat && link && ticket) await ctx.db.patch(link._id, { told: lineStatus(ticket.status) });
    if (row.kind === "planned" && piece && link && ticket) await ctx.db.patch(link._id, { planned: ticket.plannedFor });
  }
  if (left) await ctx.scheduler.runAfter(1_000, internal.line_news.flush, { chatId });
  if (!talking || !sent.length) return;
  const deliveryId = await queueDelivery(ctx, talking, {
    ticketIds: blocks.map(block => block.ticket._id),
    about: blocks.flatMap(block => Array<Id<"tickets">[]>(Number(block.lines.length > 0) + block.messages.length).fill([block.ticket._id])),
    messages: blocks.flatMap(block => [...(block.lines.length ? [textMessage(words(block))] : []), ...block.messages]),
  });
  for (const id of sent) await ctx.db.patch(id, { state: "sent", deliveryId, updatedAt: now });
}

type Talking = NonNullable<Awaited<ReturnType<typeof talkingChat>>>;
/** `answers`: the reply token of what somebody just said or tapped. `spoken`: it was said, so it counts towards the limit. */
export async function queueDelivery(ctx: MutationCtx, { chat, bot, project }: Talking, input: {
  messages: LineMessage[]; ticketIds: Id<"tickets">[]; about?: Id<"tickets">[][]; noticeChatId?: Id<"lineNoticeChats">; reportId?: Id<"customerReports">; spoken?: boolean; answers?: { replyToken?: string; receivedAt: number };
  /** It carries the answer a person of the team just sent to this question. */
  questionId?: Id<"lineQuestions">;
  /** It says that people can now write in their own words. */
  ownWords?: boolean;
}) {
  const now = Date.now();
  const deliveryId = await ctx.db.insert("lineDeliveries", {
    chatId: chat._id, joinedAt: chat.joinedAt, botId: bot._id, projectId: project._id, ticketIds: input.ticketIds, messages: JSON.stringify(input.messages),
    ...(input.noticeChatId ? { noticeChatId: input.noticeChatId } : {}),
    ...(input.reportId ? { reportId: input.reportId } : {}),
    ...(input.answers ? { answer: true } : {}),
    ...(input.about ? { about: input.about } : {}),
    ...(input.spoken ? { spokenAt: now } : {}),
    ...(input.ownWords ? { ownWords: true } : {}),
    ...(input.questionId ? { questionId: input.questionId } : {}),
    ...(input.answers?.replyToken ? { replyToken: input.answers.replyToken, replyUntil: input.answers.receivedAt + REPLY_TOKEN_MS } : {}),
    retryKey: crypto.randomUUID(), state: "pending", attempt: 0, nextAt: now, createdAt: now, updatedAt: now, expiresAt: now + DELIVERY_FRESH_MS,
  });
  await ctx.scheduler.runAfter(0, internal.line_news.send, { deliveryId });
  return deliveryId;
}
