/** Remembers which issues the bot's messages were about, so that a reply to one of them finds them. */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { LineSent } from "../adapters/line";
import { chatLink, chatMaySee } from "./line_news";

export const sentResult = (sent: LineSent) => typeof sent === "string" ? sent : "accepted" as const;
export const sentIds = (sent: LineSent) => typeof sent === "string" ? undefined : sent.ids;

/** `ids` are LINE's, in the order of the messages sent. `about` names the issues of each. */
export async function recordSent(ctx: MutationCtx, chat: { chatId: Id<"lineChats">; joinedAt: number }, ids: string[], about: (index: number) => Id<"tickets">[]) {
  const sentAt = Date.now(), { chatId, joinedAt } = chat;
  for (const [index, messageId] of ids.entries()) {
    for (const ticketId of about(index)) await ctx.db.insert("lineSent", { chatId, joinedAt, messageId, ticketId, sentAt });
  }
}

export const sentIn = (ctx: MutationCtx, chatId: Id<"lineChats">, messageId: string) =>
  ctx.db.query("lineSent").withIndex("by_message", q => q.eq("chatId", chatId).eq("messageId", messageId));

/**
 * A message of the bot in this chat since it joined this time. `rows` is empty when it is not one, or was
 * about no issue. `seen` leaves out the issues this chat may no longer hear about.
 */
export async function sentAbout(ctx: MutationCtx, chat: Doc<"lineChats">, messageId: string) {
  // A week names at most thirty issues.
  const rows = (await sentIn(ctx, chat._id, messageId).take(40)).filter(row => row.joinedAt === chat.joinedAt);
  const seen: Doc<"tickets">[] = [];
  for (const { ticketId } of rows) {
    const ticket = await ctx.db.get(ticketId);
    if (chatMaySee(chat, await chatLink(ctx, ticketId), ticket)) seen.push(ticket);
  }
  return { rows, seen };
}
export type SentAbout = Awaited<ReturnType<typeof sentAbout>>;
