/**
 * News for the LINE chat a Ticket came from. The change itself queues it, in the
 * same mutation. What the chat then hears is worked out when it is sent, from the
 * Ticket as it is by then, so anything undone or answered meanwhile is left out.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import { hasLegacyAccess } from "../pilot_access";
import { awakeAt, lineStatus } from "../../shared/line-messages";

type Reader = Pick<QueryCtx, "db">;

/** Changes that follow each other go out as one message: LINE counts every message once per person. Undo has this long, too. */
export const STATUS_WAIT_MS = 120_000;
/** Somebody on the team wrote this now, so it goes out now, also at night. */
export const WORDS_WAIT_MS = 20_000;

/** The bot talks only where this is switched on. Until then nothing is queued, sent or answered. */
export const lineTalkOn = () => process.env.LINE_TALK_ENABLED === "true";
export async function lineTalkEnabled(ctx: Reader) {
  return lineTalkOn() && await hasLegacyAccess(ctx);
}

export const chatLink = (ctx: Reader, ticketId: Id<"tickets">) =>
  ctx.db.query("lineAiTicketLinks").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).unique();

/** From now on this Ticket's news goes to the chat it came from. A Ticket has one such chat. */
export async function linkToChat(ctx: MutationCtx, ticket: Doc<"tickets">, chat: Doc<"lineChats">) {
  if (await chatLink(ctx, ticket._id)) return;
  await ctx.db.insert("lineAiTicketLinks", {
    projectId: ticket.projectId, chatId: chat._id, joinedAt: chat.joinedAt, ticketId: ticket._id, ticketNumber: ticket.ticketNumber, told: lineStatus(ticket.status),
  });
}

/** This Ticket is this chat's business: it came from here, and nobody else owns it. */
export function chatMaySee(chat: Doc<"lineChats">, link: Doc<"lineAiTicketLinks"> | null, ticket: Doc<"tickets"> | null): ticket is Doc<"tickets"> {
  return !!ticket && !!link && link.ticketId === ticket._id && link.chatId === chat._id && link.joinedAt === chat.joinedAt
    && ticket.projectId === chat.projectId && ticket.lifecycle === "active" && ticket.routingClassification?.restricted !== true
    && (ticket.ownerCustomerId === undefined || ticket.ownerCustomerId === chat.ownerCustomerId);
}

/** What the chat of this Ticket reads, so whoever writes for it can write in that language. */
export async function groupLanguage(ctx: Reader, ticket: Doc<"tickets">) {
  const link = await chatLink(ctx, ticket._id);
  const chat = link && await ctx.db.get(link.chatId);
  return chat && chat.state === "active" && chatMaySee(chat, link, ticket) ? (await ctx.db.get(chat.botId))?.locale : undefined;
}

/** The chat that hears this Ticket's news now, or null. */
export async function newsChat(ctx: Reader, ticket: Doc<"tickets">) {
  if (!await lineTalkEnabled(ctx)) return null;
  const link = await chatLink(ctx, ticket._id);
  const chat = link && await ctx.db.get(link.chatId);
  return chat && chat.state === "active" && chat.notify !== "off" && chatMaySee(chat, link, ticket) ? { chat, link: link! } : null;
}

type News =
  | { kind: "status" }
  | { kind: "reply"; messageId: Id<"ticketMessages"> }
  | { kind: "ask" | "reminder"; ask: Pick<Doc<"customerAsks">, "_id" | "sentAt" | "remindedAt"> };

export async function queueLineNews(ctx: MutationCtx, ticket: Doc<"tickets">, news: News) {
  const chat = (await newsChat(ctx, ticket))?.chat;
  if (!chat) return;
  const now = Date.now(), { kind } = news;
  const key = kind === "status" ? `status:${ticket._id}` : kind === "reply" ? `reply:${news.messageId}`
    : kind === "ask" ? `ask:${news.ask._id}:${news.ask.sentAt}` : `reminder:${news.ask._id}:${news.ask.remindedAt}`;
  const row = await ctx.db.query("lineNews").withIndex("by_chat_key", q => q.eq("chatId", chat._id).eq("joinedAt", chat.joinedAt).eq("key", key)).unique();
  // A question that is open again after an Undo is no news to a chat that has it.
  if (row && (row.state === "waiting" || (row.state === "sent" && kind !== "status"))) return;
  const dueAt = kind === "status" ? awakeAt(now + STATUS_WAIT_MS) : now + WORDS_WAIT_MS;
  const fresh = { state: "waiting" as const, dueAt, updatedAt: now };
  if (row) await ctx.db.patch(row._id, { ...fresh, deliveryId: undefined });
  else await ctx.db.insert("lineNews", {
    ...fresh, chatId: chat._id, joinedAt: chat.joinedAt, projectId: ticket.projectId, ticketId: ticket._id, kind, key,
    ...("messageId" in news ? { messageId: news.messageId } : "ask" in news ? { askId: news.ask._id } : {}),
  });
  await ctx.scheduler.runAfter(dueAt - now, internal.line_news.flush, { chatId: chat._id });
}

/**
 * `silent`: the chat made this change itself, or hears of it another way, so it counts as known.
 * `closed`: the change brings lines about what was fixed, which are news also to a chat that last heard "Fixed".
 */
export async function lineStatusChanged(ctx: MutationCtx, ticketId: Id<"tickets">, { silent, closed }: { silent: boolean; closed: boolean }) {
  if (!await lineTalkEnabled(ctx)) return;
  const ticket = (await ctx.db.get(ticketId))!;
  if (silent) {
    const link = await chatLink(ctx, ticketId);
    if (link) await ctx.db.patch(link._id, { told: lineStatus(ticket.status) });
    return;
  }
  // Reopened and resolved again within the waiting time. Forgetting "Fixed" also lets an Undo say that work goes on.
  // A chat that hears nothing now keeps what it last heard.
  const news = closed ? await newsChat(ctx, ticket) : null;
  if (news?.link.told === "done") await ctx.db.patch(news.link._id, { told: undefined });
  await queueLineNews(ctx, ticket, { kind: "status" });
}
