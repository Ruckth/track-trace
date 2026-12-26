/** Turns waiting news into the messages one LINE request carries. */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import { LINE_MESSAGES, LINE_TEXT, askMessage, fixedMessage, heading, lineStatus, lineTexts, plannedNews, textMessage, type LineLocale, type LineMessage, type LineTexts } from "../../shared/line-messages";
import { bangkokDay, dayName, shortDay } from "../../shared/planned-day";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { agreementsOf } from "./agreements";
import { askQuestions } from "./ask_hooks";
import { currentClosing } from "./closings";
import { admittedLineProject } from "./line";
import { currentLineLifecycle } from "./line_ai_review";
import { chatLink, chatMaySee, lineTalkEnabled, STATUS_WAIT_MS } from "./line_news";
import { pageFrames } from "./page_files";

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
  return app && `${app}/customer?${new URLSearchParams({ project: ticket.projectKey, ticket: ticket._id, ...extra })}`;
}

/** It belongs to a page with a price, which only the Ticket's customer may see. */
export const asksAboutPrice = async (ctx: Reader, ask: Doc<"customerAsks">) => !!ask.pageId && (await ctx.db.get(ask.pageId))?.priced === true;

export async function askNews(ctx: Reader, ticket: Ticket, ask: Doc<"customerAsks">, texts: LineTexts) {
  const [questions, priced] = await Promise.all([askQuestions(ctx, ask._id), asksAboutPrice(ctx, ask)]);
  return askMessage(texts, issueOf(ticket), { id: ask._id, sentAt: ask.sentAt!, title: ask.title, questions, priced }, customerLink(ticket, { ask: ask._id }));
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

type Piece = { line: string } | { message: LineMessage };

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
    if (status !== "done") return undefined;
    const fixed = ticket.customerCheck === "asked" ? await statusEvent(ctx, ticket._id) : undefined;
    const closing = await currentClosing(ctx, ticket);
    return fixed || closing ? { message: fixedMessage(texts, issueOf(ticket), fixed?._id, closing ?? undefined) } : { line: texts.done };
  }
  if (row.kind === "reply") {
    const message = await ctx.db.get(row.messageId!);
    if (!message || message.ticketId !== ticket._id) return undefined;
    const { link: shared, body, mediaKeys } = message;
    const at = (name: string, address: string | undefined) => address ? `${name}: ${address}` : name;
    // A page or a file opens in the app, where its owner is signed in. The chat gets no open address to it.
    const extras = [
      ...(shared ? [shared.kind === "external" ? shared.url : at(texts.page, customerLink(ticket, { page: shared.pageId }))] : []),
      ...(mediaKeys?.length ? [at(texts.files(mediaKeys.length), customerLink(ticket))] : []),
    ];
    const asks = message.requestReply !== false && ticket.status === "waiting" && !extras.length && customerLink(ticket);
    return { line: [body, ...extras, ...(asks ? [at(texts.answer, asks)] : [])].filter(Boolean).join("\n") };
  }
  if (row.kind === "unagreed") {
    // Put back, or written anew since: there is nothing to say.
    const newest = await agreementsOf(ctx, ticket._id).first();
    return newest?._id === row.agreementId && newest?.takenBackAt !== undefined
      ? { line: texts.takenBack(shortDay(bangkokDay(newest.createdAt), locale)) } : undefined;
  }
  const ask = await ctx.db.get(row.askId!);
  return ask?.state === "open" ? { message: await askNews(ctx, ticket, ask, texts) } : undefined;
}

/** Everything about one issue stands together: its words in one message, then its questions. */
type Block = { ticket: Ticket; lines: string[]; messages: LineMessage[] };
const size = (blocks: Block[]) => blocks.reduce((total, block) => total + Number(block.lines.length > 0) + block.messages.length, 0);
const words = ({ ticket, lines }: Block) => [heading(issueOf(ticket)), lines.join("\n\n")].join("\n");

/** Adds it, unless the request or the message is full. */
function place(blocks: Block[], ticket: Ticket, piece: Piece) {
  const found = blocks.find(block => block.ticket._id === ticket._id), block = found ?? { ticket, lines: [], messages: [] };
  if ("line" in piece && block.lines.length) {
    if (words(block).length + piece.line.length + 2 > LINE_TEXT) return false;
  } else if (size(blocks) >= LINE_MESSAGES) return false;
  if ("line" in piece) block.lines.push(piece.line);
  else block.messages.push(piece.message);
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
  const blocks: Block[] = [], sent: Id<"lineNews">[] = [], shown = new Set<string>();
  let left = rows.length === limit;
  // "We're on it" reads before the day, whichever was set first.
  rows.sort((a, b) => Number(a.kind === "planned") - Number(b.kind === "planned") || a.dueAt - b.dueAt);
  for (const row of rows) {
    const link = await chatLink(ctx, row.ticketId), ticket = await ctx.db.get(row.ticketId);
    const piece = chat && talking && link && row.joinedAt === chat.joinedAt && chatMaySee(chat, link, ticket)
      ? await pieceOf(ctx, row, ticket, link, talking.bot.locale) : undefined;
    // A question and its reminder are one message.
    const key = piece && "message" in piece ? JSON.stringify(piece.message) : undefined;
    if (!piece || (key && shown.has(key))) await ctx.db.patch(row._id, { state: "dropped", updatedAt: now });
    else if (place(blocks, ticket!, piece)) { sent.push(row._id); if (key) shown.add(key); }
    else { left = true; continue; }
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
  messages: LineMessage[]; ticketIds: Id<"tickets">[]; about?: Id<"tickets">[][]; noticeChatId?: Id<"lineNoticeChats">; spoken?: boolean; answers?: { replyToken?: string; receivedAt: number };
  /** It says that people can now write in their own words. */
  ownWords?: boolean;
}) {
  const now = Date.now();
  const deliveryId = await ctx.db.insert("lineDeliveries", {
    chatId: chat._id, joinedAt: chat.joinedAt, botId: bot._id, projectId: project._id, ticketIds: input.ticketIds, messages: JSON.stringify(input.messages),
    ...(input.noticeChatId ? { noticeChatId: input.noticeChatId } : {}),
    ...(input.answers ? { answer: true } : {}),
    ...(input.about ? { about: input.about } : {}),
    ...(input.spoken ? { spokenAt: now } : {}),
    ...(input.ownWords ? { ownWords: true } : {}),
    ...(input.answers?.replyToken ? { replyToken: input.answers.replyToken, replyUntil: input.answers.receivedAt + REPLY_TOKEN_MS } : {}),
    retryKey: crypto.randomUUID(), state: "pending", attempt: 0, nextAt: now, createdAt: now, updatedAt: now, expiresAt: now + DELIVERY_FRESH_MS,
  });
  await ctx.scheduler.runAfter(0, internal.line_news.send, { deliveryId });
  return deliveryId;
}
