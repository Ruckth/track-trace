/** Sends news and answers to LINE chats. What they say is composed in domain/line_compose.ts. */
import { bangkokDay } from "../shared/planned-day";
import { v } from "convex/values";
import { chatName } from "../shared/line-chat-name";
import { forgetLineNames } from "./domain/line_chat_name";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { createLine, type LineSent } from "./adapters/line";
import { hasCustomer } from "./authz";
import { noteReport, notTheirs } from "./domain/customer_reports";
import { flushNews, talkingChat } from "./domain/line_compose";
import { chatHeard, chatLink, chatMaySee, lineTalkEnabled } from "./domain/line_news";
import { expireNotices, newsOver, noteNotice, recoverNotices } from "./domain/line_notices";
import { heldBack, readyDelivered } from "./domain/line_ready";
import { recordSent, sentIds, sentResult } from "./domain/line_sent";
import { readableTicket } from "./domain/operations";
import { internalJobAction, internalJobMutation, staffQuery } from "./functions";
import { lineAiReplyResult } from "./line_ai_review_schema";
import { openLineSecret } from "./line_crypto";
import type { LineMessage } from "../shared/line-messages";
import { retentionHeld } from "../shared/pilot-settings";

const delivery = { deliveryId: v.id("lineDeliveries") };
const leaseMs = 45_000;
/** Waits before the second and the third try. */
const againMs = [30_000, 5 * 60_000];
const quotaMs = 60 * 60_000;
const day = 24 * 60 * 60_000;

export const flush = internalJobMutation({
  name: "line_news:flush", args: { chatId: v.id("lineChats") },
  handler: async (ctx, { chatId }) => await flushNews(ctx, chatId),
});

const settled = { messages: undefined, replyToken: undefined, replyUntil: undefined, leaseId: undefined, leaseExpiresAt: undefined };

/** News that reached the chat, or may have. An answer to what the chat asked or tapped is no word from the team. */
async function delivered(ctx: MutationCtx, row: Doc<"lineDeliveries">, state: Doc<"lineDeliveries">["state"]) {
  if (row.questionId) await readyDelivered(ctx, row.questionId, state);
  if (state !== "accepted" && state !== "unknown") return;
  if (!row.answer) await chatHeard(ctx, row.chatId, row.ticketIds);
  if (!row.ownWords) return;
  // The chat knows that the bot now answers by itself. It acts on what is written from here on, and stays off if switched off meanwhile.
  const chat = await ctx.db.get(row.chatId);
  if (chat?.joinedAt === row.joinedAt && chat.itselfTold !== row.joinedAt) await ctx.db.patch(chat._id, { itselfTold: row.joinedAt, ...(chat.itselfAt === undefined ? {} : { itselfAt: Date.now() }) });
}

export const claim = internalJobMutation({
  name: "line_news:claim", args: delivery,
  handler: async (ctx, { deliveryId }) => {
    const row = await ctx.db.get(deliveryId), now = Date.now();
    if (!row || row.state !== "pending" || !row.messages || row.nextAt > now || (row.leaseExpiresAt ?? 0) > now) return null;
    // An earlier attempt that never reported back may have reached LINE.
    const uncertain = row.uncertain || row.leaseId !== undefined;
    const talking = await talkingChat(ctx, await ctx.db.get(row.chatId));
    const visible = talking?.chat.joinedAt === row.joinedAt && (await Promise.all(row.ticketIds.map(async id =>
      chatMaySee(talking.chat, await chatLink(ctx, id), await ctx.db.get(id))))).every(Boolean);
    // Only a push has a key that keeps LINE from posting it twice, so an answer is tried once.
    // News for many groups and a ready report are news: a chat that switched it off meanwhile gets none.
    // An answer staff tapped is not sent to a chat that was switched off or changed owner since.
    const question = row.questionId && await ctx.db.get(row.questionId);
    const off = (row.noticeChatId !== undefined || row.reportId !== undefined) && talking?.chat.notify === "off"
      || !!question && !!(await heldBack(ctx, question)).why;
    const over = await newsOver(ctx, row) || await notTheirs(ctx, row, talking?.chat);
    // Saying that people can write in their own words, after that was switched off again, would be untrue.
    const stale = row.ownWords && !(talking?.chat.assistantEnabled && talking.chat.itselfAt !== undefined);
    if (!talking || !visible || off || over || stale || row.expiresAt <= now || row.attempt > againMs.length || (row.replyToken && uncertain)) {
      const state = uncertain ? "unknown" as const : "suppressed" as const;
      await ctx.db.patch(deliveryId, { ...settled, state, updatedAt: now });
      await noteNotice(ctx, row, state);
      await delivered(ctx, row, state);
      return null;
    }
    const leaseId = crypto.randomUUID(), { quota } = talking.bot;
    await ctx.db.patch(deliveryId, { leaseId, leaseExpiresAt: now + leaseMs, attempt: row.attempt + 1, uncertain, updatedAt: now });
    return {
      leaseId, messages: row.messages, retryKey: row.retryKey, to: talking.chat.lineChatId, tokenCipher: talking.bot.tokenCipher, botId: talking.bot._id,
      replyToken: row.replyUntil && row.replyUntil > now ? row.replyToken : undefined,
      countQuota: !quota || quota.checkedAt < now - quotaMs,
    };
  },
});

export const finish = internalJobMutation({
  name: "line_news:finish", args: { ...delivery, leaseId: v.string(), result: lineAiReplyResult, pushed: v.boolean(), ids: v.optional(v.array(v.string())) },
  handler: async (ctx, { deliveryId, leaseId, result, pushed, ids }) => {
    const row = await ctx.db.get(deliveryId), now = Date.now();
    if (!row || row.state !== "pending" || row.leaseId !== leaseId) return;
    const uncertain = row.uncertain || result === "unknown", wait = againMs[row.attempt - 1];
    if (pushed && (result === "unknown" || result === "limited") && wait !== undefined && now + wait < row.expiresAt) {
      await ctx.db.patch(deliveryId, { leaseId: undefined, leaseExpiresAt: undefined, replyToken: undefined, replyUntil: undefined, uncertain, nextAt: now + wait, updatedAt: now });
      await ctx.scheduler.runAfter(wait, internal.line_news.send, { deliveryId });
      return;
    }
    // A later refusal cannot tell what became of an attempt that got no answer.
    const state = result === "accepted" ? result : uncertain ? "unknown" as const : result;
    await ctx.db.patch(deliveryId, { ...settled, uncertain, state, updatedAt: now });
    await noteNotice(ctx, row, state);
    await noteReport(ctx, row, state);
    await delivered(ctx, row, state);
    // A reply to one of these finds its issue.
    if (ids) await recordSent(ctx, row, ids, index => row.about?.[index] ?? row.ticketIds);
  },
});

export const noteQuota = internalJobMutation({
  name: "line_news:noteQuota", args: { botId: v.id("lineBots"), limit: v.optional(v.number()), used: v.number() },
  handler: async (ctx, { botId, limit, used }) => {
    if (await ctx.db.get(botId)) await ctx.db.patch(botId, { quota: { ...(limit === undefined ? {} : { limit }), used, checkedAt: Date.now() } });
  },
});

export const send = internalJobAction({
  name: "line_news:send", args: delivery,
  handler: async (ctx, { deliveryId }): Promise<void> => {
    const job = await ctx.runMutation(internal.line_news.claim, { deliveryId });
    if (!job) return;
    const messages = JSON.parse(job.messages) as LineMessage[];
    let sent: LineSent = "unknown", pushed = false;
    let line: ReturnType<typeof createLine> | undefined;
    try {
      line = createLine(await openLineSecret(job.tokenCipher));
      if (job.replyToken) sent = await line.replyMessages(job.replyToken, messages);
      // A push costs a message per person, so it follows only a clear refusal. After silence it could post twice.
      if (!job.replyToken || sent === "rejected" || sent === "limited") {
        pushed = true;
        sent = await line.pushMessages(job.to, messages, job.retryKey);
      }
    } catch { sent = "unknown"; }
    const result = sentResult(sent), ids = sentIds(sent);
    await ctx.runMutation(internal.line_news.finish, { deliveryId, leaseId: job.leaseId, result, pushed, ...(ids ? { ids } : {}) });
    if (!line || !pushed || (!job.countQuota && result !== "limited")) return;
    const quota = await line.quota().catch(() => undefined);
    if (quota) await ctx.runMutation(internal.line_news.noteQuota, { botId: job.botId, ...quota });
  },
});

/** Picks up what a restart interrupted. */
export const recover = internalJobMutation({
  name: "line_news:recover", args: {},
  handler: async ctx => {
    if (!await lineTalkEnabled(ctx)) return;
    const now = Date.now();
    const deliveries = await ctx.db.query("lineDeliveries").withIndex("by_state_next", q => q.eq("state", "pending").lte("nextAt", now - 30_000)).take(50);
    for (const row of deliveries) if ((row.leaseExpiresAt ?? 0) <= now) await ctx.scheduler.runAfter(0, internal.line_news.send, { deliveryId: row._id });
    const news = await ctx.db.query("lineNews").withIndex("by_state_due", q => q.eq("state", "waiting").lte("dueAt", now - 60_000)).take(100);
    for (const chatId of new Set(news.map(row => row.chatId))) await ctx.scheduler.runAfter(0, internal.line_news.flush, { chatId });
    await recoverNotices(ctx, now);
  },
});

export const expire = internalJobMutation({
  name: "line_news:expire", args: {},
  handler: async ctx => {
    const now = Date.now();
    // LINE's policy, not ours: a retention hold does not keep these.
    if (await forgetLineNames(ctx, now)) await ctx.scheduler.runAfter(0, internal.line_news.expire, {});
    if (retentionHeld(process.env)) return;
    const old = await Promise.all([
      ctx.db.query("lineNews").withIndex("by_updated", q => q.lte("updatedAt", now - 30 * day)).take(100),
      ctx.db.query("lineDeliveries").withIndex("by_created", q => q.lte("createdAt", now - 30 * day)).take(100),
      ctx.db.query("lineTalkEvents").withIndex("by_received", q => q.lte("receivedAt", now - 7 * day)).take(100),
      ctx.db.query("lineSent").withIndex("by_sent", q => q.lte("sentAt", now - 90 * day)).take(500),
      ctx.db.query("lineReopens").withIndex("by_created", q => q.lte("createdAt", now - 30 * day)).take(100),
      ctx.db.query("lineQuestions").withIndex("by_created", q => q.lte("createdAt", now - 30 * day)).take(100),
      ctx.db.query("lineAnswers").withIndex("by_removed", q => q.gte("removedAt", 0).lte("removedAt", now - 30 * day)).take(100),
      // Who opened an answer matters for that day only.
      ctx.db.query("guideOpens").withIndex("by_day", q => q.lt("day", bangkokDay(now))).take(500),
    ]);
    for (const row of old.flat()) await ctx.db.delete(row._id);
    await expireNotices(ctx, now);
  },
});

/** Whoever writes on a Ticket sees which LINE chat reads along, and whether the last message got there. */
export const forTicket = staffQuery({
  name: "line_news:forTicket", args: { ticketId: v.id("tickets") },
  handler: async (ctx, { ticketId }) => {
    if (!await lineTalkEnabled(ctx)) return null;
    const ticket = await readableTicket(ctx, ctx.actor, ticketId), link = ticket && await chatLink(ctx, ticketId);
    const talking = link && await talkingChat(ctx, await ctx.db.get(link.chatId));
    if (!talking || !chatMaySee(talking.chat, link, ticket) || talking.chat.notify === "off") return null;
    const news = await ctx.db.query("lineNews").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).order("desc").take(50);
    const last = news.filter(row => row.deliveryId).sort((a, b) => b.updatedAt - a.updatedAt)[0];
    const state = last?.deliveryId && (await ctx.db.get(last.deliveryId))?.state;
    return {
      chat: chatName(talking.chat),
      // One person reads there, not a group.
      ...(talking.chat.kind === "user" ? { person: true as const } : {}),
      // Replies and questions are for a customer. Without one only the status goes there.
      statusOnly: !hasCustomer(ticket),
      missed: state === "limited" ? "limit" as const : state === "rejected" || state === "unknown" ? "failed" as const : null,
    };
  },
});
