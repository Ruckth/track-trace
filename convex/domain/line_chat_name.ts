import { shownName } from "../../shared/line-chat-name";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

const hour = 60 * 60_000;
// LINE's data policy: friend and group information is kept for at most 24 hours. The job runs hourly.
const NAME_AGE = 23 * hour;
const BATCH = 100;

type Named = Pick<Doc<"lineChats">, "kind" | "name" | "displayNameOverride" | "joinedAt" | "memberCount">;
const day = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Bangkok", day: "numeric", month: "short" });

/**
 * What a chat is called: our name, else LINE's while it is kept. Without either, the day it was added and
 * its people tell one group from another, in a form that reads the same in both languages.
 */
export const chatName = (chat: Named) => chat.displayNameOverride ?? chat.name
  ?? [shownName(chat), day.format(chat.joinedAt), ...(chat.memberCount === undefined ? [] : [`👤 ${chat.memberCount}`])].join(" · ");

/** What LINE just said about a chat. No name: there is none to keep. */
export const fromLine = (name: string | undefined, pictureUrl: string | undefined) =>
  ({ name, pictureUrl, lineReadAt: name === undefined ? null : Date.now() });

/** Erases LINE's names and pictures before they are a day old. True: there are more. */
export async function forgetLineNames(ctx: MutationCtx, now: number) {
  const chats = () => ctx.db.query("lineChats");
  const [before, old] = await Promise.all([
    // Rows from before the time was kept.
    chats().withIndex("by_line_read", q => q.eq("lineReadAt", undefined)).take(BATCH),
    chats().withIndex("by_line_read", q => q.gte("lineReadAt", 0).lte("lineReadAt", now - NAME_AGE)).take(BATCH),
  ]);
  for (const chat of before) {
    // LINE was asked when the bot joined, so a join of less than a day ago dates the name well enough.
    await ctx.db.patch(chat._id, chat.name !== undefined && chat.joinedAt > now - NAME_AGE
      ? { lineReadAt: chat.joinedAt } : fromLine(undefined, undefined));
  }
  for (const chat of old) await ctx.db.patch(chat._id, fromLine(undefined, undefined));
  return before.length === BATCH || old.length === BATCH;
}
