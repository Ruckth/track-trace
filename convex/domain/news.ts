/**
 * News in the customer's app: the same notice that may go to LINE groups
 * (domain/line_notices.ts), shown to the customers it is meant for.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { copyNamed, takeBack } from "./chat_pictures";

type Notice = Doc<"lineNotices">;

/** How far back the app shows news. */
export const NEWS_DAYS = 90;
export const NEWS_TITLE = 100;
/** A choice of customers this long is no choice. */
export const NEWS_AUDIENCE = 200;

/**
 * Whether this signed-in person is one the news is meant for. The one place that decides it. Chosen customers are asked
 * for the reader's customer as it is now. News saved before that names the people themselves, and stays theirs.
 */
export const newsIsFor = (news: Pick<Notice, "audience" | "audienceBusinesses">, reader: { customerId: Id<"customers">; businessId: Id<"businesses"> | undefined }) =>
  news.audienceBusinesses ? reader.businessId !== undefined && news.audienceBusinesses.includes(reader.businessId)
    : !news.audience || news.audience.includes(reader.customerId);
export const inApp = (notice: Notice, now: number) => notice.appAt !== undefined && notice.takenBackAt === undefined
  && notice.appAt > now - NEWS_DAYS * 24 * 60 * 60_000;

export const seenBy = (ctx: Pick<QueryCtx, "db">, noticeId: Id<"lineNotices">, customerId: Id<"customers">) =>
  ctx.db.query("newsSeen").withIndex("by_person", q => q.eq("customerId", customerId).eq("noticeId", noticeId)).first();

export async function dropPicture(ctx: MutationCtx, notice: Notice) {
  const copy = notice.picture ? await copyNamed(ctx, notice.picture) : null;
  if (copy) await takeBack(ctx, [copy]);
}
