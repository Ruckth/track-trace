/**
 * News for many groups: one piece of news that staff write for chats of one
 * Project, and later its ending. It waits a moment so it can be taken back, then
 * goes out one push per group through `lineDeliveries`.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import { awakeAt, noticeMessage, type LineLocale } from "../../shared/line-messages";
import { DELIVERY_FRESH_MS, queueDelivery, talkingChat } from "./line_compose";

type Reader = Pick<QueryCtx, "db">;
type Notice = Doc<"lineNotices">;
type Row = Doc<"lineNoticeChats">;
type Outcome = Row["state"];

/** How long a press on Send can be taken back. */
export const NOTICE_UNDO_MS = 10_000;
export const NOTICE_LENGTH = 1_000;
export const NOTICE_CHATS = 200;
/** A group that missed it can be tried again this long. After that the news is old. */
export const NOTICE_RETRY_MS = 24 * 60 * 60_000;
/** The waits before LINE is asked again how many messages are left. */
const againMs = [30_000, 5 * 60_000];
const day = 24 * 60 * 60_000;

/** A chat that news may reach now: the bot may talk there and news is switched on. */
export async function noticeChat(ctx: Reader, chat: Doc<"lineChats"> | null) {
  const talking = await talkingChat(ctx, chat);
  return talking && talking.chat.notify !== "off" ? talking : null;
}
type Talking = NonNullable<Awaited<ReturnType<typeof noticeChat>>>;

export async function noticeChats(ctx: Reader, projectId: Id<"projects">) {
  const bots = await ctx.db.query("lineBots").withIndex("by_project", q => q.eq("projectId", projectId)).take(20);
  const chats = (await Promise.all(bots.filter(bot => bot.state === "active")
    .map(bot => ctx.db.query("lineChats").withIndex("by_bot_chat", q => q.eq("botId", bot._id)).take(500)))).flat();
  return (await Promise.all(chats.map(chat => noticeChat(ctx, chat)))).filter(talking => talking !== null);
}

export const rowsOf = (ctx: Reader, noticeId: Id<"lineNotices">) =>
  ctx.db.query("lineNoticeChats").withIndex("by_notice", q => q.eq("noticeId", noticeId)).take(NOTICE_CHATS);

/** This group got the news, or may have, or is about to. Only such a group hears the ending. */
export const heard = (row: Row) => row.state === "sent" || row.state === "unknown" || (row.state === "waiting" && row.deliveryId !== undefined);

/** Messages for each bot that are on their way, which LINE has not counted when it says how many are used. */
export async function onTheWay(ctx: Reader, projectId: Id<"projects">) {
  const notices = await ctx.db.query("lineNotices").withIndex("by_project", q => q.eq("projectId", projectId)).order("desc").take(20);
  const reserved = new Map<Id<"lineBots">, number>();
  for (const notice of notices) for (const row of await rowsOf(ctx, notice._id)) {
    for (const [id, state] of [[row.deliveryId, row.state], [row.endDeliveryId, row.endState]] as const) {
      const delivery = state === "waiting" && id ? await ctx.db.get(id) : null;
      if (delivery?.state === "pending") reserved.set(delivery.botId, (reserved.get(delivery.botId) ?? 0) + row.people);
    }
  }
  return reserved;
}

/** What LINE said of one bot's month just now. No limit: the plan has none. */
export type Quota = { botId: Id<"lineBots">; limit?: number; used: number };

/** The messages left this month, or nothing when the plan has no limit. */
export const messagesLeft = (quota: Quota, reserved: Map<Id<"lineBots">, number>) =>
  quota.limit === undefined ? undefined : Math.max(0, quota.limit - quota.used - (reserved.get(quota.botId) ?? 0));

/** The bots whose month cannot take everybody they have to reach. */
export async function botsShort(ctx: Reader, projectId: Id<"projects">, going: { talking: Talking; people: number }[], quotas: Quota[]) {
  const reserved = await onTheWay(ctx, projectId), need = new Map<Id<"lineBots">, number>();
  for (const { talking, people } of going) need.set(talking.bot._id, (need.get(talking.bot._id) ?? 0) + people);
  return new Set([...need].filter(([botId, messages]) => {
    const quota = quotas.find(item => item.botId === botId);
    const left = quota && messagesLeft(quota, reserved);
    return !quota || (left !== undefined && messages > left);
  }).map(([botId]) => botId));
}

export type Words = { th?: string; en?: string };
/** The words of one round, in the languages it needs. A missing one stops the whole send. */
export function noticeWords(words: Words, locales: LineLocale[]) {
  const kept: Words = {};
  for (const locale of new Set(locales)) {
    const text = words[locale]?.trim();
    if (!text) throw new Error(locale === "th" ? "LINE_NOTICE_NEEDS_THAI" : "LINE_NOTICE_NEEDS_ENGLISH");
    if (text.length > NOTICE_LENGTH) throw new Error("LINE_NOTICE_TOO_LONG");
    kept[locale] = text;
  }
  return kept;
}

/** Sets when the round goes. The job carries the time, so a round that was taken back or moved is not sent by an old job. */
export async function holdNotice(ctx: MutationCtx, noticeId: Id<"lineNotices">, morning: boolean) {
  const now = Date.now(), soon = now + NOTICE_UNDO_MS, sendAt = morning ? awakeAt(soon) : soon;
  await ctx.db.patch(noticeId, { sendAt, morning: sendAt > soon, attempt: 0 });
  await ctx.scheduler.runAfter(sendAt - now, internal.line_notices.start, { noticeId, sendAt });
  return sendAt;
}

async function push(ctx: MutationCtx, notice: Notice, row: Row, talking: Talking, end: boolean) {
  const { locale } = talking.bot, text = (end ? { th: notice.endTextTh, en: notice.endTextEn } : { th: notice.textTh, en: notice.textEn })[locale];
  if (!text) return false;
  const deliveryId = await queueDelivery(ctx, talking, { ticketIds: [], noticeChatId: row._id,
    messages: [noticeMessage(locale, text, end ? undefined : notice.nextAt, Date.now())] });
  await ctx.db.patch(row._id, end ? { endDeliveryId: deliveryId, endState: "waiting" } : { deliveryId, state: "waiting" });
  return true;
}

const unsent = (ctx: MutationCtx, row: Row, end: boolean, state: Outcome) => ctx.db.patch(row._id, end ? { endState: state } : { state });

/** A group that hears the ending must not get the news after it. Returns whether it may have had the news. */
async function stopNews(ctx: MutationCtx, row: Row) {
  if (row.state !== "waiting") return heard(row);
  const delivery = row.deliveryId && await ctx.db.get(row.deliveryId);
  if (delivery?.state !== "pending") return heard(row);
  const uncertain = delivery.uncertain === true || delivery.leaseId !== undefined;
  await ctx.db.patch(delivery._id, { messages: undefined, leaseId: undefined, leaseExpiresAt: undefined,
    state: uncertain ? "unknown" : "suppressed", updatedAt: Date.now() });
  await ctx.db.patch(row._id, { state: uncertain ? "unknown" : "failed" });
  return uncertain;
}

/**
 * Sends the round that waits, if it still does. `quotas` is what LINE said just
 * now; without it nothing can be checked and nothing goes. One month that is too
 * short stops every group: news that reaches only some of them helps nobody.
 */
export async function launchNotice(ctx: MutationCtx, noticeId: Id<"lineNotices">, sendAt: number,
  people: { chatId: Id<"lineChats">; people: number }[], quotas: Quota[] | undefined) {
  const notice = await ctx.db.get(noticeId), now = Date.now();
  if (!notice || notice.sendAt !== sendAt) return;
  const end = notice.ending === true, going: { row: Row; talking: Talking; people: number }[] = [];
  for (const row of await rowsOf(ctx, noticeId)) {
    if (end ? row.endState !== "waiting" || !await stopNews(ctx, row) : row.state !== "waiting") {
      // It never had the news, so it is told nothing about its end.
      if (end && row.endState === "waiting") await ctx.db.patch(row._id, { endState: undefined });
      continue;
    }
    const chat = await ctx.db.get(row.chatId);
    const talking = chat?.joinedAt === row.joinedAt && chat.projectId === notice.projectId ? await noticeChat(ctx, chat) : null;
    if (!talking || !quotas?.some(month => month.botId === talking.bot._id) || now > sendAt + DELIVERY_FRESH_MS) await unsent(ctx, row, end, "failed");
    else going.push({ row, talking, people: people.find(item => item.chatId === row.chatId)?.people ?? row.people });
  }
  const short = await botsShort(ctx, notice.projectId, going, quotas ?? []);
  let queued = 0;
  for (const { row, talking, people } of going) {
    await ctx.db.patch(row._id, { people });
    if (short.size) await unsent(ctx, row, end, short.has(talking.bot._id) ? "limit" : "failed");
    else if (await push(ctx, notice, row, talking, end)) queued++;
    else await unsent(ctx, row, end, "failed");
  }
  await ctx.db.patch(noticeId, { sendAt: undefined, ending: undefined, morning: undefined, attempt: undefined,
    wordsAt: now, ...(end && queued ? { endedAt: now } : {}) });
}

/** LINE did not say how many messages are left. Asked twice more, then nothing goes. */
export async function postponeNotice(ctx: MutationCtx, noticeId: Id<"lineNotices">, sendAt: number) {
  const notice = await ctx.db.get(noticeId);
  if (!notice || notice.sendAt !== sendAt) return;
  const attempt = notice.attempt ?? 0, wait = againMs[attempt];
  if (wait === undefined) return await launchNotice(ctx, noticeId, sendAt, [], undefined);
  const next = Date.now() + wait;
  await ctx.db.patch(noticeId, { sendAt: next, attempt: attempt + 1 });
  await ctx.scheduler.runAfter(wait, internal.line_notices.start, { noticeId, sendAt: next });
}

/** Sends one group's line again. Only for a group where the first try surely posted nothing. */
export function retryable(notice: Notice, row: Row, now: number): { end: boolean } | undefined {
  const end = row.endState !== undefined, state = end ? row.endState : row.state;
  const words = end ? notice.endTextTh ?? notice.endTextEn : notice.textTh ?? notice.textEn;
  if ((state !== "failed" && state !== "limit") || notice.sendAt !== undefined || !words) return undefined;
  // The news is not sent after its end, or once an ending was tried.
  if (!end && (notice.endedAt !== undefined || notice.endTextTh !== undefined || notice.endTextEn !== undefined)) return undefined;
  return now - (notice.wordsAt ?? notice.createdAt) < NOTICE_RETRY_MS ? { end } : undefined;
}

export async function resendNotice(ctx: MutationCtx, notice: Notice, row: Row, talking: Talking, people: number, end: boolean) {
  await ctx.db.patch(row._id, { people });
  if (!await push(ctx, notice, row, talking, end)) throw new Error("LINE_NOTICE_GONE");
  // The group hears the ending, so the notice has ended.
  if (end && notice.endedAt === undefined) await ctx.db.patch(notice._id, { endedAt: Date.now() });
}

const outcomes = { accepted: "sent", rejected: "failed", suppressed: "failed", limited: "limit", unknown: "unknown" } as const;

/** Keeps what became of a group's line on the notice, which outlives the delivery. */
export async function noteNotice(ctx: MutationCtx, delivery: Doc<"lineDeliveries">, state: keyof typeof outcomes) {
  const row = delivery.noticeChatId && await ctx.db.get(delivery.noticeChatId);
  if (!row) return;
  if (row.endDeliveryId === delivery._id) await ctx.db.patch(row._id, { endState: outcomes[state] });
  else if (row.deliveryId === delivery._id) await ctx.db.patch(row._id, { state: outcomes[state] });
}

/** Picks up a round that a restart left waiting. */
export async function recoverNotices(ctx: MutationCtx, now: number) {
  const late = await ctx.db.query("lineNotices").withIndex("by_send", q => q.gt("sendAt", 0).lte("sendAt", now - 60_000)).take(20);
  for (const notice of late) await ctx.scheduler.runAfter(0, internal.line_notices.start, { noticeId: notice._id, sendAt: notice.sendAt! });
}

/** The words go 30 days after they were last sent, the counts after a year. */
export async function expireNotices(ctx: MutationCtx, now: number) {
  const worded = await ctx.db.query("lineNotices").withIndex("by_words", q => q.gt("wordsAt", 0).lte("wordsAt", now - 30 * day)).take(100);
  for (const notice of worded) if (notice.sendAt === undefined) await ctx.db.patch(notice._id,
    { textTh: undefined, textEn: undefined, endTextTh: undefined, endTextEn: undefined, wordsAt: undefined });
  const old = await ctx.db.query("lineNotices").withIndex("by_created", q => q.lte("createdAt", now - 365 * day)).take(20);
  for (const notice of old) {
    for (const row of await rowsOf(ctx, notice._id)) await ctx.db.delete(row._id);
    await ctx.db.delete(notice._id);
  }
}
