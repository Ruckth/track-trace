/** News for many groups, for staff. Rules live in domain/line_notices.ts. */
import { v, type Infer } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { ActionCtx, MutationCtx, QueryCtx } from "./_generated/server";
import { createLine } from "./adapters/line";
import { assertStaffActor, type LiveActor } from "./authz";
import { chatName } from "../shared/line-chat-name";
import { lineProject } from "./domain/line";
import { inProject } from "./domain/businesses";
import { hasLegacyAccess } from "./pilot_access";
import { requireUsableProject } from "./domain/projects";
import { lineTalkEnabled } from "./domain/line_news";
import {
  botsShort, heard, holdNotice, launchNotice, messagesLeft, newsIds, noticeChat, noticeChats, noticeTitles, noticeWords, onTheWay, postponeNotice,
  remindLate, resendNotice, retryable, rowsOf, watchPromise, NOTICE_CHATS, type Checked,
} from "./domain/line_notices";
import { coveredBy } from "./domain/line_notice_promise";
import { copyNamed, reserveCopy, UNUSED_COPY_MS } from "./domain/chat_pictures";
import { dropPicture, inApp, NEWS_AUDIENCE, NEWS_DAYS } from "./domain/news";
import { readOnce } from "./domain/read_once";
import { mediaFilesHost, storeChatFile } from "./domain/media_files";
import { CHAT_PICTURE_BYTES, CHAT_PICTURE_SIDE } from "../shared/chat-picture";
import { assertPreparedRaster } from "../shared/raster-structure";
import { internalActorMutation, internalJobAction, internalJobMutation, internalJobQuery, lineStaffAction, staffMutation, staffQuery } from "./functions";
import { openLineSecret } from "./line_crypto";
import { kind as chatKind, locale } from "./line_schema";

const project = { projectId: v.id("projects") };
const notice = { noticeId: v.id("lineNotices") };
const ticked = v.array(v.object({ chatId: v.id("lineChats"), joinedAt: v.number() }));
const words = { textTh: v.optional(v.string()), textEn: v.optional(v.string()) };
const noticeKind = v.union(v.literal("problem"), v.literal("planned"));
const quota = v.object({ botId: v.id("lineBots"), limit: v.optional(v.number()), used: v.number() });
const size = v.object({ chatId: v.id("lineChats"), people: v.number() });

/** A chat to ask LINE about, and what is needed to ask. */
const target = v.object({
  chatId: v.id("lineChats"), joinedAt: v.number(), botId: v.id("lineBots"), botName: v.string(), tokenCipher: v.string(),
  name: v.string(), kind: chatKind, lineChatId: v.string(), locale,
});
type Target = Infer<typeof target>;

/** Another Project's chat is nothing here: its bot's token is never touched. */
const targetOf = async (ctx: Pick<QueryCtx, "db">, projectId: Id<"projects">, chatId: Id<"lineChats">): Promise<Target | undefined> => {
  const found = await ctx.db.get(chatId);
  const talking = found?.projectId === projectId ? await noticeChat(ctx, found) : null;
  if (!talking) return undefined;
  const { chat, bot } = talking;
  return {
    chatId, joinedAt: chat.joinedAt, botId: bot._id, botName: bot.name, tokenCipher: bot.tokenCipher,
    name: chatName(chat), kind: chat.kind, lineChatId: chat.lineChatId, locale: bot.locale,
  };
};

/** News for the app alone needs no LINE, so it also works where the older tools are off. Groups ask `talkingProject`. */
async function onNotice(ctx: QueryCtx & { actor: LiveActor }, noticeId: Id<"lineNotices">) {
  const current = await ctx.db.get(noticeId);
  if (!current) throw new Error("LINE_NOTICE_GONE");
  await requireUsableProject(ctx, ctx.actor, current.projectId);
  return current;
}

async function talkingProject(ctx: Pick<MutationCtx, "db">, projectId: Id<"projects">) {
  await lineProject(ctx, projectId);
  if (!await lineTalkEnabled(ctx)) throw new Error("LINE_NOTICE_OFF");
}

/**
 * Which chats a round is for. A new notice: all that news may reach. An ending:
 * those that had the notice. One group's retry: that chat.
 */
export const targets = internalActorMutation({
  name: "line_notices:targets",
  args: { ...project, noticeId: v.optional(v.id("lineNotices")), rowId: v.optional(v.id("lineNoticeChats")),
    chatIds: v.optional(v.array(v.id("lineChats"))) },
  handler: async (ctx, { projectId, noticeId, rowId, chatIds }): Promise<Target[]> => {
    assertStaffActor(ctx.actor);
    await talkingProject(ctx, projectId);
    let ids = chatIds;
    if (noticeId) {
      const current = await onNotice(ctx, noticeId);
      if (current.projectId !== projectId) throw new Error("LINE_NOTICE_GONE");
      ids ??= (await rowsOf(ctx, noticeId)).filter(heard).map(row => row.chatId);
    }
    if (rowId) {
      const row = await ctx.db.get(rowId);
      if (!row || (await onNotice(ctx, row.noticeId)).projectId !== projectId) throw new Error("LINE_NOTICE_GONE");
      ids = [row.chatId];
    }
    ids ??= (await noticeChats(ctx, projectId)).map(({ chat }) => chat._id);
    const once = [...new Set(ids)];
    if (once.length > NOTICE_CHATS) throw new Error("LINE_NOTICE_TOO_MANY");
    return (await Promise.all(once.map(id => targetOf(ctx, projectId, id)))).filter(item => item !== undefined);
  },
});

/**
 * Asks LINE how many people each chat holds and how many messages each bot has
 * used. A chat it cannot read has no number, nor has any chat of a bot whose month it cannot read.
 */
async function readLine(targets: Target[]) {
  const lines = new Map<Id<"lineBots">, Promise<ReturnType<typeof createLine>>>();
  const lineOf = ({ botId, tokenCipher }: Target) => {
    if (!lines.has(botId)) lines.set(botId, openLineSecret(tokenCipher).then(token => createLine(token)));
    return lines.get(botId)!;
  };
  const sizes: (Infer<typeof size>)[] = [];
  for (let at = 0; at < targets.length; at += 10) await Promise.all(targets.slice(at, at + 10).map(async item => {
    try {
      const people = item.kind === "user" ? 1 : (await (await lineOf(item)).count(item.kind, item.lineChatId)).count;
      if (Number.isInteger(people) && people >= 0) sizes.push({ chatId: item.chatId, people });
    } catch { /* The bot may have been put out of the group. The others still count. */ }
  }));
  const bots = [...new Map(targets.map(item => [item.botId, item])).values()];
  const quotas: Infer<typeof quota>[] = [];
  await Promise.all(bots.map(async item => {
    try { quotas.push({ botId: item.botId, ...await (await lineOf(item)).quota() }); }
    catch { /* The other bots can still send. */ }
  }));
  const counted = new Set(targets.filter(item => quotas.some(month => month.botId === item.botId)).map(item => item.chatId));
  return { sizes: sizes.filter(item => counted.has(item.chatId)), quotas };
}

/** LINE did not say what is left for some bot of the round, so that bot's groups cannot be checked. */
const unsaid = (found: Target[], quotas: Infer<typeof quota>[]) => found.some(item => !quotas.some(month => month.botId === item.botId));

/** For a press on a button, which says at once that LINE did not answer. */
async function askLine(found: Target[]) {
  const read = await readLine(found);
  // One silent bot only greys out its own groups, so that staff can untick them.
  if (found.length && !read.quotas.length) throw new Error("LINE_API_REQUEST_FAILED");
  return read;
}

export const noteSizes = internalActorMutation({
  name: "line_notices:noteSizes", args: { ...project, noticeId: v.optional(v.id("lineNotices")), sizes: v.array(size), quotas: v.array(quota) },
  handler: async (ctx, { projectId, noticeId, sizes, quotas }): Promise<{ botId: Id<"lineBots">; left?: number }[]> => {
    assertStaffActor(ctx.actor);
    await lineProject(ctx, projectId);
    // For an ending, the news that it would cancel is not counted.
    const rows = noticeId ? (await rowsOf(ctx, noticeId)).filter(heard) : [];
    const now = Date.now(), reserved = await onTheWay(ctx, projectId, { cancels: await newsIds(ctx, rows) });
    for (const { chatId, people } of sizes) {
      const chat = await ctx.db.get(chatId);
      if (chat?.projectId === projectId && chat.memberCount !== people && chat.kind !== "user") await ctx.db.patch(chatId, { memberCount: people });
    }
    for (const { botId, limit, used } of quotas) {
      const bot = await ctx.db.get(botId);
      if (bot?.projectId === projectId) await ctx.db.patch(botId, { quota: { ...(limit === undefined ? {} : { limit }), used, checkedAt: now } });
    }
    return quotas.map(item => {
      const left = messagesLeft(item, reserved);
      return { botId: item.botId, ...(left === undefined ? {} : { left }) };
    });
  },
});

export type NoticeCount = {
  chats: { chatId: Id<"lineChats">; joinedAt: number; name: string; locale: "th" | "en"; botId: Id<"lineBots">; botName: string; people?: number }[];
  bots: { botId: Id<"lineBots">; left?: number }[];
};

/** What the sheet shows before anything is sent: the chats, their people and what is left this month. */
export const count = lineStaffAction({
  name: "line_notices:count", args: { ...project, noticeId: v.optional(v.id("lineNotices")) },
  handler: async (ctx, args): Promise<NoticeCount> => {
    const found = await ctx.runMutation(internal.line_notices.targets, args);
    const { sizes, quotas } = await askLine(found);
    const bots = await ctx.runMutation(internal.line_notices.noteSizes, { ...args, sizes, quotas });
    return {
      bots,
      chats: found.map(({ chatId, joinedAt, name, locale, botId, botName }) =>
        ({ chatId, joinedAt, name, locale, botId, botName, people: sizes.find(item => item.chatId === chatId)?.people })),
    };
  },
});

const checked = { sizes: v.array(size), quotas: v.array(quota) };

/** The ticked chats as they are now, each with its people. Anything that changed stops the send, so staff see it first. */
async function going(ctx: MutationCtx, projectId: Id<"projects">, chats: Infer<typeof ticked>, sizes: Infer<typeof size>[], quotas: Infer<typeof quota>[],
  checked?: Checked, anyway?: Doc<"lineNoticeChats">[]) {
  if (!chats.length) throw new Error("LINE_NOTICE_NO_GROUPS");
  if (chats.length > NOTICE_CHATS) throw new Error("LINE_NOTICE_TOO_MANY");
  const list = await Promise.all([...new Map(chats.map(chat => [chat.chatId, chat])).values()].map(async ({ chatId, joinedAt }) => {
    const chat = await ctx.db.get(chatId);
    const talking = chat?.projectId === projectId && chat.joinedAt === joinedAt ? await noticeChat(ctx, chat) : null;
    const people = sizes.find(item => item.chatId === chatId)?.people ?? anyway?.find(row => row.chatId === chatId)?.people;
    if (!talking) throw new Error("LINE_CHAT_STATE_CHANGED");
    if (people === undefined) throw new Error("LINE_NOTICE_GROUP_UNREADABLE");
    return { talking, people };
  }));
  if (!anyway && (await botsShort(ctx, projectId, list, quotas, checked)).size) throw new Error("LINE_NOTICE_LIMIT");
  return list;
}

const staffOf = (ctx: Pick<MutationCtx, "db">, actor: { staffId?: string }) => {
  const staffId = actor.staffId && ctx.db.normalizeId("staff", actor.staffId);
  if (!staffId) throw new Error("NAMED_STAFF_REQUIRED");
  return staffId;
};

/** The news around the words: its title and day, and whether and to whom the app shows it. */
const news = {
  titleTh: v.optional(v.string()), titleEn: v.optional(v.string()), startsOn: v.optional(v.number()),
  app: v.optional(v.boolean()), audience: v.optional(v.array(v.id("businesses"))),
};
const written = { ...project, ...words, ...news, kind: noticeKind, nextAt: v.optional(v.number()), chats: ticked, morning: v.boolean(), requestId: v.string() };
const fresh = { ...written, ...checked, picture: v.optional(v.string()) };

/** The chosen customers, all of them of this Project. Left out: everybody. */
async function chosen(ctx: Pick<QueryCtx, "db">, projectId: Id<"projects">, audience: Id<"businesses">[] | undefined) {
  if (!audience) return undefined;
  const once = [...new Set(audience)];
  if (!once.length) throw new Error("LINE_NOTICE_NO_CUSTOMERS");
  if (once.length > NEWS_AUDIENCE) throw new Error("LINE_NOTICE_TOO_MANY_CUSTOMERS");
  for (const businessId of once) {
    if (!await inProject(ctx, projectId, businessId)) throw new Error("LINE_NOTICE_CUSTOMERS_CHANGED");
  }
  return once;
}

export const create = internalActorMutation({
  name: "line_notices:create", args: fresh,
  handler: async (ctx, { projectId, kind, textTh, textEn, titleTh, titleEn, startsOn, app, audience, picture, chats, morning, requestId, sizes, quotas, ...input }): Promise<Id<"lineNotices">> => {
    assertStaffActor(ctx.actor);
    // The app needs no LINE.
    if (chats.length || !app) await talkingProject(ctx, projectId);
    else await requireUsableProject(ctx, ctx.actor, projectId);
    const staffId = staffOf(ctx, ctx.actor);
    const earlier = await ctx.db.query("lineNotices").withIndex("by_request", q => q.eq("projectId", projectId).eq("requestId", requestId)).first();
    if (earlier) return earlier._id;
    const list = chats.length || !app ? await going(ctx, projectId, chats, sizes, quotas) : [];
    // A customer picks a language in the app, so news there is written in both.
    const locales = list.map(({ talking }) => talking.bot.locale);
    const { th, en } = noticeWords({ th: textTh, en: textEn }, app ? ["th", "en", ...locales] : locales);
    const titles = noticeTitles({ th: titleTh, en: titleEn }, app === true);
    const audienceIds = app ? await chosen(ctx, projectId, audience) : undefined;
    const copy = picture ? await copyNamed(ctx, picture) : null;
    if (picture && (copy?.state !== "ready" || copy.ticketId || copy.noticeId)) throw new Error("LINE_NOTICE_PICTURE_FAILED");
    // Only a group is promised more news, and only a group has a night to wait out.
    const nextAt = list.length ? input.nextAt : undefined;
    const now = Date.now();
    const noticeId = await ctx.db.insert("lineNotices", {
      projectId, kind, textTh: th, textEn: en, staffId, createdAt: now, wordsAt: now, requestId,
      nextAt: kind === "problem" ? nextAt : undefined, dueAt: kind === "problem" ? nextAt : undefined,
      titleTh: titles.th, titleEn: titles.en, startsOn, picture, ...(app ? { app: true, audienceBusinesses: audienceIds } : {}),
    });
    if (copy) await ctx.db.patch(copy._id, { noticeId, expiresAt: undefined });
    for (const { talking: { chat }, people } of list) {
      await ctx.db.insert("lineNoticeChats", { noticeId, chatId: chat._id, joinedAt: chat.joinedAt, people, state: "waiting" });
    }
    const sendAt = await holdNotice(ctx, noticeId, morning && list.length > 0);
    if (kind === "problem" && nextAt !== undefined) {
      if (nextAt <= sendAt) throw new Error("LINE_NOTICE_NEXT_TOO_SOON");
      await watchPromise(ctx, noticeId, nextAt);
    }
    return noticeId;
  },
});

export const reservePicture = internalActorMutation({
  name: "line_notices:reservePicture", args: { ...project, width: v.number(), height: v.number() },
  handler: async (ctx, { projectId, ...size }): Promise<string> => {
    assertStaffActor(ctx.actor);
    await lineProject(ctx, projectId);
    return await reserveCopy(ctx, { order: 0, ...size, expiresAt: Date.now() + UNUSED_COPY_MS });
  },
});

/** The browser's copy of the picture: a JPEG, at most 1024 px and 1 MB, checked as a chosen photo is. */
async function storePicture(ctx: ActionCtx, projectId: Id<"projects">, bytes: ArrayBuffer): Promise<string> {
  let picture;
  try { picture = assertPreparedRaster(new Uint8Array(bytes)); } catch { throw new Error("INVALID_INPUT"); }
  const { type, width, height } = picture;
  if (type !== "image/jpeg" || bytes.byteLength > CHAT_PICTURE_BYTES || Math.max(width, height) > CHAT_PICTURE_SIDE) throw new Error("INVALID_INPUT");
  const name = await ctx.runMutation(internal.line_notices.reservePicture, { projectId, width, height });
  try { await storeChatFile(name, new Uint8Array(bytes)); } catch (error) {
    console.error({ code: "NEWS_PICTURE_NOT_STORED", errorClass: error instanceof Error ? error.constructor.name : typeof error });
    await ctx.runMutation(internal.chat_pictures.drop, { name });
    throw new Error("LINE_NOTICE_PICTURE_FAILED");
  }
  await ctx.runMutation(internal.chat_pictures.keep, { name });
  return name;
}

/** Sends new news to the ticked chats, the app or both, after the time in which it can be taken back. */
export const send = lineStaffAction({
  name: "line_notices:send",
  args: { ...written, image: v.optional(v.bytes()) },
  handler: async (ctx, { image, ...args }): Promise<Id<"lineNotices">> => {
    const read = args.chats.length
      ? await askLine(await ctx.runMutation(internal.line_notices.targets, { projectId: args.projectId, chatIds: args.chats.map(chat => chat.chatId) }))
      : { sizes: [], quotas: [] };
    const picture = image ? await storePicture(ctx, args.projectId, image) : undefined;
    try {
      return await ctx.runMutation(internal.line_notices.create, { ...args, ...read, ...(picture ? { picture } : {}) });
    } catch (error) {
      if (picture) await ctx.runMutation(internal.chat_pictures.drop, { name: picture });
      throw error;
    }
  },
});

export const createEnd = internalActorMutation({
  name: "line_notices:createEnd", args: { ...notice, ...words, ...checked, chats: ticked, morning: v.boolean() },
  handler: async (ctx, { noticeId, textTh, textEn, chats, morning, sizes, quotas }) => {
    assertStaffActor(ctx.actor);
    const current = await onNotice(ctx, noticeId);
    if (chats.length || !current.app) await talkingProject(ctx, current.projectId);
    staffOf(ctx, ctx.actor);
    if (current.kind !== "problem" || current.endedAt !== undefined || current.sendAt !== undefined) throw new Error("LINE_NOTICE_ENDED");
    const rows = await rowsOf(ctx, noticeId);
    // A group that had the news, or will, hears the end of it too, unless nothing can reach it any more.
    if (current.app && !chats.length && await lineTalkEnabled(ctx)) for (const row of rows.filter(heard)) {
      const chat = await ctx.db.get(row.chatId);
      if (chat?.joinedAt === row.joinedAt && await noticeChat(ctx, chat)) throw new Error("LINE_NOTICE_GROUPS_FIRST");
    }
    if (chats.some(chat => !rows.some(row => row.chatId === chat.chatId && row.joinedAt === chat.joinedAt && heard(row)))) {
      throw new Error("LINE_CHAT_STATE_CHANGED");
    }
    const cancels = await newsIds(ctx, rows.filter(row => chats.some(chat => chat.chatId === row.chatId)));
    // The app shows the ending whatever LINE can take, so for its news a month that is used up does not stop it.
    const list = chats.length || !current.app ? await going(ctx, current.projectId, chats, sizes, quotas, { cancels }, current.app ? rows : undefined) : [];
    const locales = list.map(({ talking }) => talking.bot.locale);
    const { th, en } = noticeWords({ th: textTh, en: textEn }, current.app ? ["th", "en", ...locales] : locales);
    // `wordsAt` stays: an ending that is taken back must not restart the time for Try again.
    await ctx.db.patch(noticeId, { endTextTh: th, endTextEn: en, ending: true, wordsAt: current.wordsAt ?? Date.now() });
    for (const row of rows) {
      const item = list.find(({ talking }) => talking.chat._id === row.chatId);
      await ctx.db.patch(row._id, { endDeliveryId: undefined, endState: item ? "waiting" : undefined, ...(item ? { people: item.people } : {}) });
    }
    // Only a group has a night to wait out. The app alone still gets the time to take it back.
    await holdNotice(ctx, noticeId, morning && list.length > 0);
  },
});

/** "It works again", to the chats that had the notice. */
export const end = lineStaffAction({
  name: "line_notices:end", args: { ...notice, ...project, ...words, chats: ticked, morning: v.boolean() },
  handler: async (ctx, { projectId, ...args }): Promise<void> => {
    const read = args.chats.length
      ? await askLine(await ctx.runMutation(internal.line_notices.targets, { projectId, noticeId: args.noticeId, chatIds: args.chats.map(chat => chat.chatId) }))
      : { sizes: [], quotas: [] };
    await ctx.runMutation(internal.line_notices.createEnd, { ...args, ...read });
  },
});

/** At the time of the next news. */
export const late = internalJobMutation({
  name: "line_notices:late", args: { noticeId: v.id("lineNotices"), dueAt: v.number() },
  handler: async (ctx, { noticeId, dueAt }) => await remindLate(ctx, noticeId, dueAt),
});

/** Takes back what still waits. A notice that never went out leaves nothing behind. */
export const undo = staffMutation({
  name: "line_notices:undo", args: notice,
  handler: async (ctx, { noticeId }) => {
    const current = await onNotice(ctx, noticeId);
    if (current.sendAt === undefined) throw new Error("LINE_NOTICE_SENT");
    const rows = await rowsOf(ctx, noticeId);
    if (current.ending) {
      await ctx.db.patch(noticeId, { sendAt: undefined, ending: undefined, morning: undefined, attempt: undefined, endTextTh: undefined, endTextEn: undefined });
      for (const row of rows) if (row.endState === "waiting") await ctx.db.patch(row._id, { endState: undefined });
    } else {
      await dropPicture(ctx, current);
      for (const row of rows) await ctx.db.delete(row._id);
      await ctx.db.delete(noticeId);
    }
  },
});

/** Takes news out of the app, at any time. What a group was sent stays in its chat. */
export const takeBack = staffMutation({
  name: "line_notices:takeBack", args: notice,
  handler: async (ctx, { noticeId }) => {
    const current = await onNotice(ctx, noticeId);
    if (current.appAt === undefined || current.takenBackAt !== undefined) return;
    // Out of the app, its words go when a group's would.
    await ctx.db.patch(noticeId, { takenBackAt: Date.now(), eraseAt: undefined });
    await dropPicture(ctx, current);
  },
});

/** One group's line, once more. */
export const resend = internalActorMutation({
  name: "line_notices:resend", args: { rowId: v.id("lineNoticeChats"), ...checked },
  handler: async (ctx, { rowId, sizes, quotas }) => {
    assertStaffActor(ctx.actor);
    const row = await ctx.db.get(rowId);
    if (!row) throw new Error("LINE_NOTICE_GONE");
    const current = await onNotice(ctx, row.noticeId), again = retryable(current, row, Date.now());
    if (!again) throw new Error("LINE_NOTICE_NO_RETRY");
    const cancels = again.end ? await newsIds(ctx, [row]) : undefined;
    const [{ talking, people }] = await going(ctx, current.projectId, [{ chatId: row.chatId, joinedAt: row.joinedAt }], sizes, quotas, { cancels });
    await resendNotice(ctx, current, row, talking, people, again.end);
  },
});

export const retry = lineStaffAction({
  name: "line_notices:retry", args: { ...project, rowId: v.id("lineNoticeChats") },
  handler: async (ctx, { projectId, rowId }): Promise<void> => {
    const found = await ctx.runMutation(internal.line_notices.targets, { projectId, rowId });
    await ctx.runMutation(internal.line_notices.resend, { rowId, ...await askLine(found) });
  },
});

export const waiting = internalJobQuery({
  name: "line_notices:waiting", args: { ...notice, sendAt: v.number() },
  handler: async (ctx, { noticeId, sendAt }): Promise<Target[] | null> => {
    const current = await ctx.db.get(noticeId);
    if (current?.sendAt !== sendAt) return null;
    const rows = (await rowsOf(ctx, noticeId)).filter(row => current.ending ? row.endState === "waiting" : row.state === "waiting");
    return (await Promise.all(rows.map(row => targetOf(ctx, current.projectId, row.chatId)))).filter(item => item !== undefined);
  },
});

export const launch = internalJobMutation({
  name: "line_notices:launch", args: { ...notice, sendAt: v.number(), ...checked },
  handler: async (ctx, { noticeId, sendAt, sizes, quotas }) => await launchNotice(ctx, noticeId, sendAt, sizes, quotas),
});

export const postpone = internalJobMutation({
  name: "line_notices:postpone", args: { ...notice, sendAt: v.number() },
  handler: async (ctx, { noticeId, sendAt }) => await postponeNotice(ctx, noticeId, sendAt),
});

/** The time to take it back has passed. LINE is asked again before anything goes. */
export const start = internalJobAction({
  name: "line_notices:start", args: { ...notice, sendAt: v.number() },
  handler: async (ctx, args): Promise<void> => {
    const found = await ctx.runQuery(internal.line_notices.waiting, args);
    if (!found) return;
    const read = await readLine(found);
    // Nobody presses anything now, so nothing goes to anybody until every bot has said.
    if (unsaid(found, read.quotas)) await ctx.runMutation(internal.line_notices.postpone, args);
    else await ctx.runMutation(internal.line_notices.launch, { ...args, ...read });
  },
});

/**
 * The latest eight and older news that the app still shows are listed, newest first. Up to fifty others between them
 * come along unlisted, because the news that an older one promised can be among them.
 */
async function latestAndInApp(ctx: QueryCtx, projectId: Id<"projects">) {
  const notices = () => ctx.db.query("lineNotices"), now = Date.now();
  const [latest, shown] = await Promise.all([
    notices().withIndex("by_project", q => q.eq("projectId", projectId)).order("desc").take(8),
    notices().withIndex("by_app", q => q.eq("projectId", projectId).gt("appAt", now - NEWS_DAYS * 24 * 60 * 60_000)).order("desc").take(50),
  ]);
  const listed = new Set(latest.map(row => row._id));
  const older = shown.filter(row => inApp(row, now) && !listed.has(row._id));
  for (const row of older) listed.add(row._id);
  const others = older.length ? (await notices().withIndex("by_project", q => q.eq("projectId", projectId)
    .gte("createdAt", Math.min(...older.map(row => row.createdAt))).lte("createdAt", latest[latest.length - 1].createdAt)).order("desc").take(50))
    .filter(row => row.kind === "problem" && !listed.has(row._id)) : [];
  return [...latest, ...[...older, ...others].sort((a, b) => b._creationTime - a._creationTime)].map(notice => ({ notice, listed: listed.has(notice._id) }));
}

/** The last notices of a Project, newest first, with what became of each group's line. */
export const list = staffQuery({
  name: "line_notices:list", args: project,
  handler: async (ctx, { projectId }) => {
    await requireUsableProject(ctx, ctx.actor, projectId);
    const [on, reachable, notices] = await Promise.all([
      lineTalkEnabled(ctx), noticeChats(ctx, projectId),
      latestAndInApp(ctx, projectId),
    ]);
    // eslint-disable-next-line local/no-clock-in-queries -- the server decides how long a line may go again; latestAndInApp reads the clock here too
    const now = Date.now(), newer = new Set<Id<"lineChats">>(), items = [];
    // Every notice names the same groups again.
    const chatOnce = readOnce((id: Id<"lineChats">) => ctx.db.get(id));
    for (const { notice: current, listed } of notices) {
      const rows = await rowsOf(ctx, current._id);
      const chats = !listed ? [] : await Promise.all(rows.map(async row => {
        const chat = await chatOnce(row.chatId);
        return { rowId: row._id, name: chat ? chatName(chat) : "", state: row.state, endState: row.endState,
          retry: retryable(current, row, now) !== undefined };
      }));
      if (listed) items.push({
        noticeId: current._id, kind: current.kind, createdAt: current.createdAt, sentAt: current.sendAt === undefined ? current.wordsAt : undefined,
        text: current.textTh ?? current.textEn, nextAt: current.nextAt, endedAt: current.endedAt,
        title: current.titleTh ?? current.titleEn, app: current.app === true,
        inApp: current.appAt !== undefined && current.takenBackAt === undefined, takenBack: current.takenBackAt !== undefined,
        sendAt: current.sendAt, ending: current.ending === true, morning: current.morning === true,
        canEnd: current.kind === "problem" && current.endedAt === undefined && current.sendAt === undefined
          && (rows.some(heard) || (current.appAt !== undefined && current.takenBackAt === undefined)),
        followed: rows.some(row => newer.has(row.chatId)), chats,
      });
      // The same rule the inbox reminder follows.
      for (const chatId of coveredBy(current, rows)) newer.add(chatId);
    }
    // A picture can be added only where the file store is set up.
    return { on, groups: reachable.length, pictures: !!mediaFilesHost() && await hasLegacyAccess(ctx), notices: items };
  },
});
