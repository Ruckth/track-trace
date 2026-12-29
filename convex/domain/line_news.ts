/**
 * News for the LINE chat a Ticket came from. The change itself queues it, in the
 * same mutation. What the chat then hears is worked out when it is sent, from the
 * Ticket as it is by then, so anything undone or answered meanwhile is left out.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import { belongsTo, hasCustomer } from "../authz";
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
    heardAt: Date.now(), ...(teamHasIt(ticket) ? {} : { resting: true }),
  });
}

/** Whether something with a customer on it is of the chat's own customer. */
export const chatBelongs = (chat: Pick<Doc<"lineChats">, "businessId" | "ownerCustomerId">, doc: Pick<Doc<"tickets">, "businessId" | "ownerCustomerId">) =>
  belongsTo({ businessId: chat.businessId, customerId: chat.ownerCustomerId }, doc);

/** The chat may hear of this Ticket: it came from here, and it is no other customer's and not Restricted. */
export function chatMaySee(chat: Doc<"lineChats">, link: Doc<"lineAiTicketLinks"> | null, ticket: Doc<"tickets"> | null): ticket is Doc<"tickets"> {
  return !!ticket && !!link && link.ticketId === ticket._id && link.chatId === chat._id && link.joinedAt === chat.joinedAt
    && ticket.projectId === chat.projectId && ticket.lifecycle === "active" && ticket.routingClassification?.restricted !== true
    && (!hasCustomer(ticket) || chatBelongs(chat, ticket));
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

/**
 * Whether the last news about this Ticket that went out since `since` got to LINE. Reads the newest `rows` news rows
 * and one delivery.
 */
export async function lineMissed(ctx: Reader, ticketId: Id<"tickets">, rows: number, since = 0) {
  const news = await ctx.db.query("lineNews").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).order("desc").take(rows);
  const last = news.filter(row => row.deliveryId && row.updatedAt >= since).sort((a, b) => b.updatedAt - a.updatedAt)[0];
  const state = last?.deliveryId && (await ctx.db.get(last.deliveryId))?.state;
  return state === "limited" ? "limit" as const : state === "rejected" || state === "unknown" ? "failed" as const : null;
}

type News =
  | { kind: "status" }
  | { kind: "planned" }
  | { kind: "reply"; messageId: Id<"ticketMessages"> }
  | { kind: "unagreed"; agreementId: Id<"ticketAgreements"> }
  | { kind: "ask" | "reminder"; ask: Pick<Doc<"customerAsks">, "_id" | "sentAt" | "remindedAt"> }
  // The owner said OK to a price in the app.
  | { kind: "accepted"; ask: Pick<Doc<"customerAsks">, "_id" | "sentAt"> };

export async function queueLineNews(ctx: MutationCtx, ticket: Doc<"tickets">, news: News) {
  const chat = (await newsChat(ctx, ticket))?.chat;
  if (!chat) return;
  const now = Date.now(), { kind } = news;
  // These say how the Ticket is when they are sent, so one row each is enough and each can be news again.
  const current = kind === "status" || kind === "planned";
  const key = news.kind === "status" || news.kind === "planned" ? `${kind}:${ticket._id}` : news.kind === "reply" ? `reply:${news.messageId}`
    : news.kind === "unagreed" ? `unagreed:${news.agreementId}`
    : news.kind === "reminder" ? `reminder:${news.ask._id}:${news.ask.remindedAt}` : `${kind}:${news.ask._id}:${news.ask.sentAt}`;
  const row = await ctx.db.query("lineNews").withIndex("by_chat_key", q => q.eq("chatId", chat._id).eq("joinedAt", chat.joinedAt).eq("key", key)).unique();
  // A question that is open again after an Undo is no news to a chat that has it. Taken back once more while
  // it still waits, an agreement gets the whole time for Undo again.
  if (row && ((row.state === "waiting" && kind !== "unagreed") || (row.state === "sent" && !current))) return;
  // Nobody on the team wrote an OK to a price, so it waits like a status, also for the morning. Taking an
  // agreement back waits the same way, so that Undo sends nothing.
  const dueAt = current || kind === "unagreed" || kind === "accepted" ? awakeAt(now + STATUS_WAIT_MS) : now + WORDS_WAIT_MS;
  const fresh = { state: "waiting" as const, dueAt, updatedAt: now };
  if (row) await ctx.db.patch(row._id, { ...fresh, deliveryId: undefined });
  else await ctx.db.insert("lineNews", {
    ...fresh, chatId: chat._id, joinedAt: chat.joinedAt, projectId: ticket.projectId, ticketId: ticket._id, kind, key,
    ...("messageId" in news ? { messageId: news.messageId } : "ask" in news ? { askId: news.ask._id }
      : "agreementId" in news ? { agreementId: news.agreementId } : {}),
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

export async function linePlannedChanged(ctx: MutationCtx, ticketId: Id<"tickets">) {
  if (!await lineTalkEnabled(ctx)) return;
  await queueLineNews(ctx, (await ctx.db.get(ticketId))!, { kind: "planned" });
}

/** A Ticket that is the team's to move: not closed, not waiting for the customer. */
export const teamHasIt = (ticket: Doc<"tickets">) => ticket.lifecycle === "active" && ticket.status !== "done" && ticket.status !== "waiting";

/** Keeps closed and waiting Tickets out of the search for quiet ones. Also while the bot is off, so it is right when it comes on. */
export async function restQuiet(ctx: MutationCtx, ticketId: Id<"tickets">) {
  const link = await chatLink(ctx, ticketId);
  if (!link) return;
  const resting = !teamHasIt((await ctx.db.get(ticketId))!) || (link.quietNudged !== undefined && link.quietNudged === link.heardAt);
  if (resting !== (link.resting === true)) await ctx.db.patch(link._id, { resting: resting || undefined });
}

/** The team's words about these Tickets reached their chat: the quiet clock starts again. */
export async function chatHeard(ctx: MutationCtx, chatId: Id<"lineChats">, ticketIds: Id<"tickets">[]) {
  const now = Date.now();
  for (const ticketId of ticketIds) {
    const link = await chatLink(ctx, ticketId), ticket = link?.chatId === chatId ? await ctx.db.get(ticketId) : null;
    if (link && ticket) await ctx.db.patch(link._id, { heardAt: now, resting: teamHasIt(ticket) ? undefined : true });
  }
}
