import { unnamedChat } from "../../shared/line-chat-name";
import type { MutationCtx } from "../_generated/server";

const hour = 60 * 60_000;
// LINE's data policy: friend and group information is kept for at most 24 hours. The job runs hourly.
const NAME_AGE = 23 * hour;
const BATCH = 100;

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
    // Where LINE had not answered, such a row says "LINE group", which is no name.
    await ctx.db.patch(chat._id, chat.name !== undefined && chat.name !== unnamedChat[chat.kind] && chat.joinedAt > now - NAME_AGE
      ? { lineReadAt: chat.joinedAt } : fromLine(undefined, undefined));
  }
  for (const chat of old) await ctx.db.patch(chat._id, fromLine(undefined, undefined));
  return before.length === BATCH || old.length === BATCH;
}
