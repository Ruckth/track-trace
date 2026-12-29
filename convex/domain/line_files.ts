/**
 * Photos and videos sent with a message go on the Ticket that message opened or added to, and on no other. The
 * Ticket is saved first and the photos follow, so a file that fails never holds it back. The message is
 * read again when each one arrives: withdrawn, nothing goes. See docs/line-bots.md.
 */
import type { Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import { legacyMediaEnabled } from "../pilot_access";
import type { lineAiFileRef } from "../line_schema";
import { lineTexts } from "../../shared/line-messages";
import { queueDelivery, talkingChat } from "./line_compose";
import { chatLink, chatMaySee } from "./line_news";
import { mayAct, note, saidEnough } from "./line_talk";

export type SentWith = { textMessageId: string; files: Infer<typeof lineAiFileRef>[]; turnedAway?: string[] };
/** The files of a message as it is kept: read by the AI, or waiting for a tap. */
export const sentWith = ({ messageId, files, turnedAway }: { messageId: string; files?: SentWith["files"]; turnedAway?: string[] }): SentWith =>
  ({ textMessageId: messageId, files: files ?? [], ...(turnedAway ? { turnedAway } : {}) });
/** A copy that has not finished by now never will. */
export const GIVE_UP_MS = 10 * 60_000;

/** The Ticket says so to everyone who reads it. */
export async function leaveOut(ctx: MutationCtx, ticketId: Id<"tickets">, count: number) {
  const ticket = count ? await ctx.db.get(ticketId) : null;
  if (ticket) await ctx.db.patch(ticket._id, { filesMissed: (ticket.filesMissed ?? 0) + count });
}

/**
 * Run in the mutation that saves the words. Everything is tried: a picture can also come as a file, and its
 * bytes say whether it is one. Returns whether any was left out right away.
 */
export async function planFiles(
  ctx: MutationCtx, { chat, bot, project }: { chat: Doc<"lineChats">; bot: Doc<"lineBots">; project: Doc<"projects"> },
  ticketId: Id<"tickets">, { textMessageId, files: sent, turnedAway }: SentWith, by: { sessionId: Id<"sessionAdmissions">; customerId: Id<"customers">; teamMessageId?: Id<"ticketMessages"> },
): Promise<boolean> {
  // Words can wait a day for a tap. What was taken back meanwhile is neither copied nor counted.
  const files = [];
  for (const file of sent) if (!await unsent(ctx, bot._id, chat.lineChatId, file.messageId)) files.push(file);
  let missed = 0;
  for (const messageId of turnedAway ?? []) if (!await unsent(ctx, bot._id, chat.lineChatId, messageId)) missed++;
  const wanted = legacyMediaEnabled() ? files : [];
  missed += files.length - wanted.length;
  await leaveOut(ctx, ticketId, missed);
  if (wanted.length) {
    const copyId = await ctx.db.insert("lineFileCopies", {
      chatId: chat._id, joinedAt: chat.joinedAt, botId: bot._id, projectId: project._id, ticketId, textMessageId, files: wanted,
      ...by, told: missed > 0, createdAt: Date.now(),
    });
    await ctx.scheduler.runAfter(0, internal.line_file_actions.copy, { copyId });
    await ctx.scheduler.runAfter(GIVE_UP_MS, internal.line_files.giveUp, { copyId });
  }
  return missed > 0;
}

/** Either webhook reader may be the one that saw a message withdrawn. */
async function unsent(ctx: MutationCtx, botId: Id<"lineBots">, lineChatId: string, messageId: string) {
  return !!(await ctx.db.query("lineAiUnsends").withIndex("by_bot_chat_message", q => q.eq("botId", botId).eq("lineChatId", lineChatId).eq("messageId", messageId)).first()
    ?? await ctx.db.query("lineTalkEvents").withIndex("by_bot_unsent", q => q.eq("botId", botId).eq("lineChatId", lineChatId).eq("unsent", messageId)).first());
}

/** The file, or the words it came with, have been taken back. */
export async function withdrawn(ctx: MutationCtx, copy: Doc<"lineFileCopies">, messageId: string) {
  const chat = await ctx.db.get(copy.chatId);
  return !chat || await unsent(ctx, copy.botId, chat.lineChatId, copy.textMessageId) || await unsent(ctx, copy.botId, chat.lineChatId, messageId);
}

/** The Ticket a file may still go on: the same chat, joined the same way, still talked in with the assistant on, which may still hear of it. */
export async function copyTarget(ctx: MutationCtx, copy: Doc<"lineFileCopies">) {
  const chat = await ctx.db.get(copy.chatId), ticket = await ctx.db.get(copy.ticketId);
  return legacyMediaEnabled() && chat && chat.joinedAt === copy.joinedAt && chat.assistantEnabled && await talkingChat(ctx, chat)
    && ticket && chatMaySee(chat, await chatLink(ctx, ticket._id), ticket)
    && mayAct(await ctx.db.get(copy.customerId) ?? undefined, ticket) ? ticket : undefined;
}

/** The chat hears once, in one line, that something was left out. */
async function tell(ctx: MutationCtx, copy: Doc<"lineFileCopies">) {
  if (copy.told || !await copyTarget(ctx, copy)) return;
  const talking = await talkingChat(ctx, await ctx.db.get(copy.chatId));
  if (!talking || await saidEnough(ctx, talking.chat)) return;
  const ticket = (await ctx.db.get(copy.ticketId))!;
  await queueDelivery(ctx, talking, { ...note(ticket, lineTexts[talking.bot.locale].fileLeftOut), spoken: true });
}

/** A file is dealt with: on the Ticket, left out, or withdrawn. The last one ends the copy. */
export async function doneWith(ctx: MutationCtx, copy: Doc<"lineFileCopies">, messageId: string, leftOut: boolean) {
  const files = copy.files.filter(file => file.messageId !== messageId);
  if (leftOut) {
    await leaveOut(ctx, copy.ticketId, 1);
    await tell(ctx, copy);
  }
  if (!files.length) return await ctx.db.delete(copy._id);
  await ctx.db.patch(copy._id, { files, ...(leftOut ? { told: true } : {}) });
}
