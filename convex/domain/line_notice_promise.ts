/**
 * The promise a notice makes with "next news at", and what keeps it. The LINE
 * page marks an overdue one and the staff inbox reminds of it by the same rule.
 * It only reads, so the inbox can use it without the sender.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

type Reader = Pick<QueryCtx, "db">;
type Notice = Doc<"lineNotices">;
type Row = Doc<"lineNoticeChats">;

export const NOTICE_CHATS = 200;

export const rowsOf = (ctx: Reader, noticeId: Id<"lineNotices">) =>
  ctx.db.query("lineNoticeChats").withIndex("by_notice", q => q.eq("noticeId", noticeId)).take(NOTICE_CHATS);

/** This group got the news, or may have, or is about to. Only such a group hears the ending. */
export const heard = (row: Row) => row.state === "sent" || row.state === "unknown" || (row.state === "waiting" && row.deliveryId !== undefined);

/** The groups for which this notice is the news that an earlier one promised. */
export const coveredBy = (notice: Notice, rows: Row[]) => notice.kind === "problem" && (notice.sendAt === undefined || notice.ending === true)
  ? rows.filter(heard).map(row => row.chatId) : [];

/** A later notice about a problem went to one of the same groups. */
export async function followed(ctx: Reader, notice: Notice, rows: Row[]) {
  const groups = new Set(rows.map(row => row.chatId));
  const later = await ctx.db.query("lineNotices").withIndex("by_project", q => q.eq("projectId", notice.projectId).gte("createdAt", notice.createdAt)).take(30);
  for (const other of later) {
    if (other.kind !== "problem" || other._creationTime <= notice._creationTime) continue;
    if (coveredBy(other, await rowsOf(ctx, other._id)).some(chatId => groups.has(chatId))) return true;
  }
  return false;
}

/** The notice whose promise still stands: not ended, and nothing newer said to its groups. */
export async function openPromise(ctx: Reader, noticeId: Id<"lineNotices">, projectId: Id<"projects">) {
  const notice = await ctx.db.get(noticeId);
  if (!notice || notice.projectId !== projectId || notice.endedAt !== undefined) return null;
  return await followed(ctx, notice, await rowsOf(ctx, noticeId)) ? null : notice;
}
