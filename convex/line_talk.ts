/** Taps and requests from LINE chats, one at a time. */
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { createLine } from "./adapters/line";
import { askName } from "./domain/line_people";
import { actOnTalk } from "./domain/line_talk";
import { internalJobAction, internalJobMutation, internalJobQuery } from "./functions";
import { openLineSecret } from "./line_crypto";

/** A tap or a request, or a message the AI read: each may hold a sealed LINE id until the name is known. */
const from = v.union(v.id("lineTalkEvents"), v.id("lineAiIntakes"));

export const act = internalJobMutation({
  name: "line_talk:act", args: { eventId: v.id("lineTalkEvents") },
  handler: async (ctx, { eventId }) => {
    const event = await ctx.db.get(eventId);
    if (!event || event.doneAt !== undefined) return;
    const personId = await actOnTalk(ctx, event);
    const asked = await askName(ctx, eventId, personId, event.senderCipher);
    await ctx.db.patch(eventId, { doneAt: Date.now(), replyToken: undefined, words: undefined, ...(asked ? {} : { senderCipher: undefined }) });
  },
});

export const nameless = internalJobQuery({
  name: "line_talk:nameless", args: { eventId: from },
  handler: async (ctx, { eventId }) => {
    const event = await ctx.db.get(eventId), bot = event && await ctx.db.get(event.botId);
    const chat = !event ? null : "chatId" in event ? await ctx.db.get(event.chatId)
      : await ctx.db.query("lineChats").withIndex("by_bot_chat", q => q.eq("botId", event.botId).eq("lineChatId", event.lineChatId)).unique();
    return event?.senderCipher && bot?.state === "active" && chat?.state === "active"
      ? { senderCipher: event.senderCipher, tokenCipher: bot.tokenCipher, kind: chat.kind, lineChatId: chat.lineChatId } : null;
  },
});

export const nameLearned = internalJobMutation({
  name: "line_talk:nameLearned", args: { eventId: from, personId: v.id("linePeople"), name: v.optional(v.string()) },
  handler: async (ctx, { eventId, personId, name }) => {
    if (await ctx.db.get(eventId)) await ctx.db.patch(eventId, { senderCipher: undefined });
    if (name && await ctx.db.get(personId)) await ctx.db.patch(personId, { name: name.slice(0, 120), updatedAt: Date.now() });
  },
});

/** The answer is saved already; who gave it follows a moment later, or stays unknown. */
export const learnName = internalJobAction({
  name: "line_talk:learnName", args: { eventId: from, personId: v.id("linePeople") },
  handler: async (ctx, { eventId, personId }): Promise<void> => {
    const job = await ctx.runQuery(internal.line_talk.nameless, { eventId });
    let name: string | undefined;
    if (job) try {
      name = (await createLine(await openLineSecret(job.tokenCipher)).member(job.kind, job.lineChatId, await openLineSecret(job.senderCipher))).displayName;
    } catch { name = undefined; }
    await ctx.runMutation(internal.line_talk.nameLearned, { eventId, personId, name });
  },
});

/** Words and points that waited a day for a tap. */
export const forget = internalJobMutation({
  name: "line_talk:forget", args: { heldId: v.id("lineReopens") },
  handler: async (ctx, { heldId }) => {
    if (await ctx.db.get(heldId)) await ctx.db.patch(heldId, { words: undefined, title: undefined, points: undefined, files: undefined, turnedAway: undefined });
  },
});
