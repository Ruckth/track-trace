/** Taps and requests from LINE chats, one at a time. */
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { createLine } from "./adapters/line";
import { actOnTalk } from "./domain/line_talk";
import { internalJobAction, internalJobMutation, internalJobQuery } from "./functions";
import { openLineSecret } from "./line_crypto";

const nameMs = 24 * 60 * 60_000;

export const act = internalJobMutation({
  name: "line_talk:act", args: { eventId: v.id("lineTalkEvents") },
  handler: async (ctx, { eventId }) => {
    const event = await ctx.db.get(eventId);
    if (!event || event.doneAt !== undefined) return;
    const personId = await actOnTalk(ctx, event), person = personId && await ctx.db.get(personId), now = Date.now();
    const unknown = !!person && !!event.senderCipher && (person.name === undefined || person.updatedAt < now - nameMs);
    await ctx.db.patch(eventId, { doneAt: now, replyToken: undefined, words: undefined, ...(unknown ? {} : { senderCipher: undefined }) });
    if (unknown) await ctx.scheduler.runAfter(0, internal.line_talk.learnName, { eventId, personId: person._id });
  },
});

export const nameless = internalJobQuery({
  name: "line_talk:nameless", args: { eventId: v.id("lineTalkEvents") },
  handler: async (ctx, { eventId }) => {
    const event = await ctx.db.get(eventId), bot = event && await ctx.db.get(event.botId);
    const chat = event && await ctx.db.query("lineChats").withIndex("by_bot_chat", q => q.eq("botId", event.botId).eq("lineChatId", event.lineChatId)).unique();
    return event?.senderCipher && bot?.state === "active" && chat?.state === "active"
      ? { senderCipher: event.senderCipher, tokenCipher: bot.tokenCipher, kind: chat.kind, lineChatId: chat.lineChatId } : null;
  },
});

export const nameLearned = internalJobMutation({
  name: "line_talk:nameLearned", args: { eventId: v.id("lineTalkEvents"), personId: v.id("linePeople"), name: v.optional(v.string()) },
  handler: async (ctx, { eventId, personId, name }) => {
    if (await ctx.db.get(eventId)) await ctx.db.patch(eventId, { senderCipher: undefined });
    if (name && await ctx.db.get(personId)) await ctx.db.patch(personId, { name: name.slice(0, 120), updatedAt: Date.now() });
  },
});

/** The answer is saved already; who gave it follows a moment later, or stays unknown. */
export const learnName = internalJobAction({
  name: "line_talk:learnName", args: { eventId: v.id("lineTalkEvents"), personId: v.id("linePeople") },
  handler: async (ctx, { eventId, personId }): Promise<void> => {
    const job = await ctx.runQuery(internal.line_talk.nameless, { eventId });
    let name: string | undefined;
    if (job) try {
      name = (await createLine(await openLineSecret(job.tokenCipher)).member(job.kind, job.lineChatId, await openLineSecret(job.senderCipher))).displayName;
    } catch { name = undefined; }
    await ctx.runMutation(internal.line_talk.nameLearned, { eventId, personId, name });
  },
});

/** Words that waited a day for "Open it again?". */
export const forget = internalJobMutation({
  name: "line_talk:forget", args: { heldId: v.id("lineReopens") },
  handler: async (ctx, { heldId }) => {
    if (await ctx.db.get(heldId)) await ctx.db.patch(heldId, { words: undefined });
  },
});
