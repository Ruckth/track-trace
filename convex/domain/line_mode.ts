/**
 * Whether the bot answers a chat by itself, and not only suggests to staff. The switch sits on top of the
 * assistant's, and counts only once the chat has been told. See docs/line-bots.md.
 */
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { lineChoiceModel } from "../adapters/line_ai_provider";
import { lineTexts, textMessage } from "../../shared/line-messages";
import { currentAssistantOptIn } from "./line";
import { lineAiReleaseEnabled } from "./line_ai_settings";
import { queueDelivery, talkingChat } from "./line_compose";

type Scope = {
  project: Doc<"projects">; bot: Doc<"lineBots">; chat: Doc<"lineChats">; connection: Doc<"lineAiConnections"> | null;
};

/**
 * `at`: when the message was written. One from before the switch, or before the chat was told, is only
 * suggested to staff. Also while either flag is off, with a provider that has no approved model, or when
 * that model failed the connection test.
 */
export async function answersByItself(ctx: QueryCtx | MutationCtx, { project, bot, chat, connection }: Scope, at: number) {
  return chat.itselfAt !== undefined && at >= chat.itselfAt && chat.itselfTold === chat.joinedAt
    && currentAssistantOptIn(chat, bot.assistantRevision ?? 0, project.inboxVisibilityVersion ?? 0)
    && !!connection?.enabled && !!connection.keyCipher && !!lineChoiceModel(connection.provider) && !connection.answersError
    && await lineAiReleaseEnabled(ctx) && !!await talkingChat(ctx, chat);
}

/** Tells the chat once that people can now write in their own words. A message that did not arrive is sent again. */
export async function tellChat(ctx: MutationCtx, chat: Doc<"lineChats">) {
  if (chat.itselfTold === chat.joinedAt) return;
  const going = chat.itselfDelivery && await ctx.db.get(chat.itselfDelivery);
  if (going?.state === "pending" && going.joinedAt === chat.joinedAt) return;
  const talking = await talkingChat(ctx, chat);
  if (!talking) return;
  const texts = lineTexts[talking.bot.locale];
  const itselfDelivery = await queueDelivery(ctx, talking, {
    messages: [textMessage(chat.kind === "user" ? texts.ownWordsAlone : texts.ownWords)], ticketIds: [], ownWords: true,
  });
  await ctx.db.patch(chat._id, { itselfDelivery });
}
