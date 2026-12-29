/**
 * News for many groups: one piece of news that staff write for chats of one
 * Project, and later its ending. It waits a moment so it can be taken back, then
 * goes out one push per group through `lineDeliveries`.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import { morningAfter, newsPicture, noticeMessage, type LineLocale } from "../../shared/line-messages";
import { chatImages, copyNamed } from "./chat_pictures";
import { DELIVERY_FRESH_MS, queueDelivery, talkingChat } from "./line_compose";
import { lineTalkEnabled } from "./line_news";
import { followed, heard, NOTICE_CHATS, rowsOf } from "./line_notice_promise";
import { dropPicture, NEWS_DAYS, NEWS_TITLE } from "./news";
import { notifyProjectNudge } from "./staff_inbox";

export { heard, NOTICE_CHATS, rowsOf };

type Reader = Pick<QueryCtx, "db">;
type Notice = Doc<"lineNotices">;
type Row = Doc<"lineNoticeChats">;
type Outcome = Row["state"];

/** How long a press on Send can be taken back. */
export const NOTICE_UNDO_MS = 10_000;
export const NOTICE_LENGTH = 1_000;
/** A group that missed it can be tried again this long. After that the news is old. */
export const NOTICE_RETRY_MS = 24 * 60 * 60_000;
/** The waits before LINE is asked again how many messages are left. */
const againMs = [30_000, 5 * 60_000];
/** Reading many groups takes a while, so a round counts as left behind only after this. */
const LEFT_BEHIND_MS = 5 * 60_000;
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

/** A group's first news while it has not reached LINE, or not for certain. */
export async function newsOnItsWay(ctx: Reader, row: Row) {
  const delivery = row.state === "waiting" && row.deliveryId ? await ctx.db.get(row.deliveryId) : null;
  return delivery?.state === "pending" ? delivery : undefined;
}

export const newsIds = async (ctx: Reader, rows: Row[]) =>
  new Set((await Promise.all(rows.map(row => newsOnItsWay(ctx, row)))).flatMap(delivery => delivery ? [delivery._id] : []));

/** What is being checked, so that it is not counted against itself. */
export type Checked = { notice?: Notice; cancels?: Set<Id<"lineDeliveries">> };

/**
 * Messages for each bot of a Project that LINE will count and has not yet:
 * everything waiting to be pushed, and the notices that wait to go.
 */
export async function onTheWay(ctx: Reader, projectId: Id<"projects">, { notice, cancels }: Checked = {}) {
  const now = Date.now(), reserved = new Map<Id<"lineBots">, number>();
  const add = (botId: Id<"lineBots">, people: number) => reserved.set(botId, (reserved.get(botId) ?? 0) + people);
  const pending = await ctx.db.query("lineDeliveries").withIndex("by_state_next", q => q.eq("state", "pending")).take(500);
  for (const delivery of pending) {
    // An answer with a fresh reply token is free.
    if (delivery.projectId !== projectId || delivery.expiresAt <= now || cancels?.has(delivery._id)
      || (delivery.replyToken && (delivery.replyUntil ?? 0) > now)) continue;
    const row = delivery.noticeChatId && await ctx.db.get(delivery.noticeChatId);
    add(delivery.botId, row ? row.people : (await ctx.db.get(delivery.chatId))?.memberCount ?? 1);
  }
  const waiting = await ctx.db.query("lineNotices").withIndex("by_send", q => q.gt("sendAt", 0)).take(100);
  for (const other of waiting) {
    if (other.projectId !== projectId || other._id === notice?._id) continue;
    // A round that goes now keeps a place only for those ahead of it: the earlier time, then the earlier press.
    if (notice?.sendAt !== undefined && (other.sendAt! - notice.sendAt || other._creationTime - notice._creationTime) > 0) continue;
    for (const row of await rowsOf(ctx, other._id)) {
      const chat = (other.ending ? row.endState : row.state) === "waiting" ? await ctx.db.get(row.chatId) : null;
      if (chat) add(chat.botId, row.people);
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
export async function botsShort(ctx: Reader, projectId: Id<"projects">, going: { talking: Talking; people: number }[], quotas: Quota[],
  checked?: Checked) {
  const reserved = await onTheWay(ctx, projectId, checked), need = new Map<Id<"lineBots">, number>();
  for (const { talking, people } of going) need.set(talking.bot._id, (need.get(talking.bot._id) ?? 0) + people);
  return new Set([...need].filter(([botId, messages]) => {
    const quota = quotas.find(item => item.botId === botId);
    const left = quota && messagesLeft(quota, reserved);
    return !quota || (left !== undefined && messages > left);
  }).map(([botId]) => botId));
}

export type Words = { th?: string; en?: string };

/** The titles of one round. The app asks for both; a group goes without one that is missing. */
export function noticeTitles(titles: Words, required: boolean) {
  const kept: Words = {};
  for (const locale of ["th", "en"] as const) {
    const title = titles[locale]?.replace(/\s+/g, " ").trim();
    if (!title) {
      if (required) throw new Error("LINE_NOTICE_NEEDS_TITLE");
      continue;
    }
    if (title.length > NEWS_TITLE) throw new Error("LINE_NOTICE_TOO_LONG");
    kept[locale] = title;
  }
  return kept;
}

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
  const now = Date.now(), soon = now + NOTICE_UNDO_MS, sendAt = morning ? morningAfter(soon) : soon;
  await ctx.db.patch(noticeId, { sendAt, morning: sendAt > soon, attempt: 0 });
  await ctx.scheduler.runAfter(sendAt - now, internal.line_notices.start, { noticeId, sendAt });
  return sendAt;
}

async function push(ctx: MutationCtx, notice: Notice, row: Row, talking: Talking, end: boolean) {
  const { locale } = talking.bot, text = (end ? { th: notice.endTextTh, en: notice.endTextEn } : { th: notice.textTh, en: notice.textEn })[locale];
  if (!text) return false;
  const title = locale === "th" ? notice.titleTh : notice.titleEn;
  const copy = !end && notice.picture ? await copyNamed(ctx, notice.picture) : null;
  const [picture] = copy ? chatImages([copy]) : [];
  const deliveryId = await queueDelivery(ctx, talking, { ticketIds: [], noticeChatId: row._id,
    messages: [noticeMessage(locale, text, end ? undefined : notice.nextAt, Date.now(), end ? {} : { title, startsOn: notice.startsOn }),
      ...(picture ? [newsPicture(title ?? text, picture)] : [])] });
  await ctx.db.patch(row._id, end ? { endDeliveryId: deliveryId, endState: "waiting" } : { deliveryId, state: "waiting" });
  return true;
}

/** `undefined` takes a group out of an ending: it never had the news, so it is told nothing about its end. */
const unsent = (ctx: MutationCtx, row: Row, end: boolean, state: Outcome | undefined) =>
  ctx.db.patch(row._id, end ? { endState: state } : { state: state! });

/** A group may have had the news when LINE may have taken it. */
const mayHave = (delivery: Doc<"lineDeliveries">) => delivery.uncertain === true || delivery.leaseId !== undefined;

/** A group that hears the ending must not get the news after it. */
async function stopNews(ctx: MutationCtx, row: Row, delivery: Doc<"lineDeliveries">) {
  const uncertain = mayHave(delivery);
  await ctx.db.patch(delivery._id, { messages: undefined, leaseId: undefined, leaseExpiresAt: undefined,
    state: uncertain ? "unknown" : "suppressed", updatedAt: Date.now() });
  await ctx.db.patch(row._id, { state: uncertain ? "unknown" : "failed" });
}

/** The news of a notice whose ending has gone. It is not sent any more. */
export async function newsOver(ctx: Reader, delivery: Doc<"lineDeliveries">) {
  const row = delivery.noticeChatId && await ctx.db.get(delivery.noticeChatId);
  return !!row && row.deliveryId === delivery._id && (await ctx.db.get(row.noticeId))?.endedAt !== undefined;
}

/** Moves the round that waits to another time. */
async function putBack(ctx: MutationCtx, noticeId: Id<"lineNotices">, sendAt: number, attempt: number) {
  await ctx.db.patch(noticeId, { sendAt, attempt, morning: false });
  await ctx.scheduler.runAfter(sendAt - Date.now(), internal.line_notices.start, { noticeId, sendAt });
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
  const end = notice.ending === true;
  const round = (await rowsOf(ctx, noticeId)).filter(row => (end ? row.endState : row.state) === "waiting");
  const lines = await Promise.all(round.map(async row => {
    const chat = await ctx.db.get(row.chatId);
    const talking = chat?.joinedAt === row.joinedAt && chat.projectId === notice.projectId ? await noticeChat(ctx, chat) : null;
    const news = end ? await newsOnItsWay(ctx, row) : undefined;
    // A group whose size LINE did not give this time keeps the number read when Send was pressed.
    const size = people.find(item => item.chatId === row.chatId)?.people ?? row.people;
    return { row, talking, news, had: !end || (news ? mayHave(news) : heard(row)), people: size };
  }));
  // The news is on its way to LINE this moment. An ending sent now could stand above it in the chat.
  const leased = Math.max(0, ...lines.map(line => line.news?.leaseExpiresAt ?? 0));
  if (leased > now) return await putBack(ctx, noticeId, leased + 1_000, notice.attempt ?? 0);

  const going = lines.flatMap(({ talking, had, people }) => talking && had ? [{ talking, people }] : []);
  const blind = !quotas || going.some(({ talking }) => !quotas.some(month => month.botId === talking.bot._id));
  const stopped = blind || now > sendAt + DELIVERY_FRESH_MS;
  const short = stopped ? new Set<Id<"lineBots">>() : await botsShort(ctx, notice.projectId, going, quotas!,
    { notice, cancels: new Set(lines.flatMap(line => line.talking && line.news ? [line.news._id] : [])) });
  const goes = !stopped && !short.size;
  let queued = 0, cancelled = 0;
  for (const { row, talking, news, had, people } of lines) {
    await ctx.db.patch(row._id, { people });
    // Nothing is cancelled for an ending that does not go: for that group the news still stands.
    if (!goes || !talking) await unsent(ctx, row, end, !had ? undefined : talking && short.has(talking.bot._id) ? "limit" : "failed");
    else {
      if (news) { await stopNews(ctx, row, news); cancelled++; }
      if (!had) await unsent(ctx, row, end, undefined);
      else if (await push(ctx, notice, row, talking, end)) queued++;
      else await unsent(ctx, row, end, "failed");
    }
  }
  // The app does not depend on what LINE can take: it shows the news when its time has come.
  await ctx.db.patch(noticeId, { sendAt: undefined, ending: undefined, morning: undefined, attempt: undefined, wordsAt: now,
    ...(!end && notice.app && notice.appAt === undefined ? { appAt: now, eraseAt: now + NEWS_DAYS * day } : {}),
    ...(end && notice.app ? { appEnd: { th: notice.endTextTh, en: notice.endTextEn, at: now } } : {}),
    // For the groups it has ended when one hears so. News that no group has to hear of has ended in the app.
    ...(end && (queued || cancelled || (notice.app && !lines.length)) ? { endedAt: now } : {}) });
}

/** LINE did not say how many messages are left. Asked twice more, then nothing goes. */
export async function postponeNotice(ctx: MutationCtx, noticeId: Id<"lineNotices">, sendAt: number) {
  const notice = await ctx.db.get(noticeId);
  if (!notice || notice.sendAt !== sendAt) return;
  const attempt = notice.attempt ?? 0, wait = againMs[attempt];
  if (wait === undefined) return await launchNotice(ctx, noticeId, sendAt, [], undefined);
  await putBack(ctx, noticeId, Date.now() + wait, attempt + 1);
}

/** Sends one group's line again. Only for a group where the first try surely posted nothing. */
export function retryable(notice: Notice, row: Row, now: number): { end: boolean } | undefined {
  const end = row.endState !== undefined, state = end ? row.endState : row.state;
  const words = end ? notice.endTextTh ?? notice.endTextEn : notice.textTh ?? notice.textEn;
  if ((state !== "failed" && state !== "limit") || notice.sendAt !== undefined || notice.takenBackAt !== undefined || !words) return undefined;
  // The news is not sent after its end, or once an ending was tried.
  if (!end && (notice.endedAt !== undefined || notice.endTextTh !== undefined || notice.endTextEn !== undefined)) return undefined;
  return now - (notice.wordsAt ?? notice.createdAt) < NOTICE_RETRY_MS ? { end } : undefined;
}

export async function resendNotice(ctx: MutationCtx, notice: Notice, row: Row, talking: Talking, people: number, end: boolean) {
  await ctx.db.patch(row._id, { people });
  const news = end ? await newsOnItsWay(ctx, row) : undefined;
  if (news) await stopNews(ctx, row, news);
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

/** Looks at the promise at `dueAt`. The job carries the time, so only one job settles it. */
export async function watchPromise(ctx: MutationCtx, noticeId: Id<"lineNotices">, dueAt: number) {
  await ctx.scheduler.runAfter(Math.max(0, dueAt - Date.now()), internal.line_notices.late, { noticeId, dueAt });
}

/**
 * The time of the next news came. Whoever wrote the notice is reminded once, at
 * any hour, if the promise still stands and reached at least one group.
 */
export async function remindLate(ctx: MutationCtx, noticeId: Id<"lineNotices">, dueAt: number) {
  const notice = await ctx.db.get(noticeId), now = Date.now();
  if (!notice || notice.dueAt !== dueAt || !await lineTalkEnabled(ctx)) return;
  const rows = await rowsOf(ctx, noticeId);
  if (notice.endedAt === undefined && !await followed(ctx, notice, rows)) {
    const reached = rows.some(row => row.state === "sent"), waiting = notice.sendAt !== undefined;
    // Something still waits to go: the news itself, or the ending. News that reached nobody may still do so.
    if (waiting || (!reached && now - notice.nextAt! < NOTICE_RETRY_MS)) {
      const later = now + LEFT_BEHIND_MS;
      await ctx.db.patch(noticeId, { dueAt: later });
      return await watchPromise(ctx, noticeId, later);
    }
    if (reached) await notifyProjectNudge(ctx, notice.projectId, { kind: "news_late", noticeId }, notice.staffId);
  }
  await ctx.db.patch(noticeId, { dueAt: undefined });
}

/** Picks up a round, or a promise, that a restart left waiting. */
export async function recoverNotices(ctx: MutationCtx, now: number) {
  const late = await ctx.db.query("lineNotices").withIndex("by_send", q => q.gt("sendAt", 0).lte("sendAt", now - LEFT_BEHIND_MS)).take(20);
  for (const notice of late) await ctx.scheduler.runAfter(0, internal.line_notices.start, { noticeId: notice._id, sendAt: notice.sendAt! });
  const due = await ctx.db.query("lineNotices").withIndex("by_due", q => q.gt("dueAt", 0).lte("dueAt", now - LEFT_BEHIND_MS)).take(20);
  for (const notice of due) await watchPromise(ctx, notice._id, notice.dueAt!);
}

/** The words go 30 days after they were last sent, or once the app has shown them long enough. The counts go after a year. */
export async function expireNotices(ctx: MutationCtx, now: number) {
  const stale = now - 30 * day, notices = ctx.db.query("lineNotices");
  const worded = [
    ...await notices.withIndex("by_erase", q => q.eq("eraseAt", undefined).gt("wordsAt", 0).lte("wordsAt", stale)).take(100),
    ...await ctx.db.query("lineNotices").withIndex("by_erase", q => q.gt("eraseAt", 0).lte("eraseAt", now)).take(100),
  ];
  for (const notice of worded) {
    if (notice.sendAt !== undefined) continue;
    // Something went out for it lately, such as a late ending: those words get their own 30 days.
    if (notice.eraseAt !== undefined && (notice.wordsAt ?? 0) > stale) {
      await ctx.db.patch(notice._id, { eraseAt: notice.wordsAt! + 30 * day });
      continue;
    }
    await dropPicture(ctx, notice);
    await ctx.db.patch(notice._id, { textTh: undefined, textEn: undefined, endTextTh: undefined, endTextEn: undefined,
      titleTh: undefined, titleEn: undefined, picture: undefined, appEnd: undefined, wordsAt: undefined, eraseAt: undefined });
  }
  const old = await ctx.db.query("lineNotices").withIndex("by_created", q => q.lte("createdAt", now - 365 * day)).take(20);
  for (const notice of old) {
    const seen = await ctx.db.query("newsSeen").withIndex("by_notice", q => q.eq("noticeId", notice._id)).take(500);
    for (const row of seen) await ctx.db.delete(row._id);
    // The rest of a long list goes next time, and the notice after it.
    if (seen.length === 500) continue;
    await dropPicture(ctx, notice);
    for (const row of await rowsOf(ctx, notice._id)) await ctx.db.delete(row._id);
    for (const item of await ctx.db.query("staffInbox").withIndex("by_notice", q => q.eq("noticeId", notice._id)).take(50)) await ctx.db.delete(item._id);
    await ctx.db.delete(notice._id);
  }
}
