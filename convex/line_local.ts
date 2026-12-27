import { v } from "convex/values";
import { internal } from "./_generated/api";
import { localLineFixtureToken } from "./adapters/line";
import { recordAgreement } from "./domain/agreements";
import { fromLine } from "./domain/line_chat_name";
import { linkToChat } from "./domain/line_news";
import { seePerson } from "./domain/line_people";
import { addFromLine, chatOwner } from "./domain/line_talk";
import { notifyStaffNudge } from "./domain/staff_inbox";
import { internalJobAction, internalJobMutation } from "./functions";
import { openLineSecret, sealLineSecret } from "./line_crypto";
import { nudgeKind } from "./schema";
import { requireLocalFixtures } from "./local_fixtures";

function localSite(sitePort: number) {
  requireLocalFixtures();
  const origin = new URL(process.env.CONVEX_SITE_URL ?? "");
  if (origin.origin !== `http://127.0.0.1:${sitePort}` && origin.origin !== `http://localhost:${sitePort}`) {
    throw new Error("LINE_REPLAY_LOCAL_SITE_REQUIRED");
  }
  return origin.origin;
}

export const seed = internalJobMutation({
  name: "line_local:seed", args: { projectKey: v.string() },
  handler: async (ctx, { projectKey }) => {
    requireLocalFixtures();
    const project = await ctx.db.query("projects").withIndex("by_key", q => q.eq("key", projectKey)).unique();
    if (!project || project.archivedAt !== undefined) throw new Error("PROJECT_NOT_FOUND");
    const lineUserId = `Ufixture-${projectKey}`;
    const existing = await ctx.db.query("lineBots").withIndex("by_line_user", q => q.eq("lineUserId", lineUserId)).unique();
    if (existing) return { name: existing.name, slug: existing.webhookSlug };
    const webhookSlug = crypto.randomUUID();
    const secret = crypto.randomUUID();
    const now = Date.now();
    const name = `Replay bot ${projectKey}`;
    await ctx.db.insert("lineBots", {
      projectId: project._id, lineUserId, name, locale: "th", webhookSlug,
      basicId: `@fixture-${projectKey}`, displayName: name,
      secretCipher: await sealLineSecret(secret), secretHint: secret.slice(-4),
      tokenCipher: await sealLineSecret(localLineFixtureToken), tokenHint: localLineFixtureToken.slice(-4),
      state: "active", allowDirectChats: false, createdAt: now, updatedAt: now, signatureFailures: 0,
    });
    return { name, slug: webhookSlug };
  },
});

export const fixtureBot = internalJobMutation({
  name: "line_local:fixtureBot", args: { botSelector: v.string() },
  handler: async (ctx, { botSelector }) => {
    requireLocalFixtures();
    const matches = await ctx.db.query("lineBots").filter(q => q.or(
      q.eq(q.field("name"), botSelector), q.eq(q.field("webhookSlug"), botSelector),
    )).take(2);
    if (matches.length !== 1 || !matches[0].lineUserId.startsWith("Ufixture-")) throw new Error("LINE_REPLAY_FIXTURE_BOT_REQUIRED");
    return matches[0];
  },
});

export const replay = internalJobAction({
  name: "line_local:replay", args: { sitePort: v.number(), botSelector: v.string(), fixture: v.string() },
  handler: async (ctx, { sitePort, botSelector, fixture }): Promise<{ status: number }> => {
    const origin = localSite(sitePort);
    const bot = await ctx.runMutation(internal.line_local.fixtureBot, { botSelector });
    const events: unknown = JSON.parse(fixture);
    if (!Array.isArray(events)) throw new Error("LINE_REPLAY_EXPECTED_EVENTS");
    const body = JSON.stringify({ destination: bot.lineUserId, events });
    const encode = new TextEncoder();
    const key = await crypto.subtle.importKey("raw", encode.encode(await openLineSecret(bot.secretCipher)),
      { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, encode.encode(body)));
    const response = await fetch(`${origin}/line/webhook/${bot.webhookSlug}`, {
      method: "POST", redirect: "error", headers: {
        "Content-Type": "application/json", "x-line-signature": btoa(String.fromCharCode(...mac)),
      }, body,
    });
    if (!response.ok) throw new Error("LINE_REPLAY_WEBHOOK_REJECTED");
    return { status: response.status };
  },
});

/** One reminder in the staff inbox now, to look at it without waiting days. */
export const nudge = internalJobMutation({
  name: "line_local:nudge", args: { ticketId: v.id("tickets"), kind: nudgeKind, day: v.optional(v.number()) },
  handler: async (ctx, { ticketId, kind, day }) => {
    requireLocalFixtures();
    const ticket = await ctx.db.get(ticketId);
    return !!ticket && await notifyStaffNudge(ctx, ticket, kind, day);
  },
});

/** As if a day had passed since LINE named the fixture bot's chats. */
export const forgetNames = internalJobMutation({
  name: "line_local:forgetNames", args: { projectKey: v.string() },
  handler: async (ctx, { projectKey }) => {
    requireLocalFixtures();
    const bot = await ctx.db.query("lineBots").withIndex("by_line_user", q => q.eq("lineUserId", `Ufixture-${projectKey}`)).unique();
    const chats = bot ? await ctx.db.query("lineChats").withIndex("by_bot_chat", q => q.eq("botId", bot._id)).take(20) : [];
    for (const chat of chats) await ctx.db.patch(chat._id, fromLine(undefined, undefined));
  },
});

/** As if the Ticket had come from the fixture bot's group. */
export const link = internalJobMutation({
  name: "line_local:link", args: { ticketId: v.id("tickets") },
  handler: async (ctx, { ticketId }) => {
    requireLocalFixtures();
    const ticket = await ctx.db.get(ticketId);
    const bot = ticket && await ctx.db.query("lineBots").withIndex("by_line_user", q => q.eq("lineUserId", `Ufixture-${ticket.projectKey}`)).unique();
    const chat = bot && await ctx.db.query("lineChats").withIndex("by_bot_chat", q => q.eq("botId", bot._id)).first();
    if (!ticket || !chat) throw new Error("LINE_FIXTURE_CHAT_UNAVAILABLE");
    await linkToChat(ctx, ticket, chat);
    return chat.name ?? null;
  },
});

/** What somebody in the fixture group confirmed, as their tap on "Right" records it. Needs `link` first. */
export const agree = internalJobMutation({
  name: "line_local:agree", args: { ticketId: v.id("tickets"), points: v.array(v.string()), name: v.string() },
  handler: async (ctx, { ticketId, points, name }) => {
    requireLocalFixtures();
    const ticket = await ctx.db.get(ticketId);
    const linked = ticket && await ctx.db.query("lineAiTicketLinks").withIndex("by_ticket", q => q.eq("ticketId", ticket._id)).first();
    const chat = linked && await ctx.db.get(linked.chatId);
    if (!ticket || !chat) throw new Error("LINE_FIXTURE_CHAT_UNAVAILABLE");
    const personId = await ctx.db.insert("linePeople", { chatId: chat._id, joinedAt: chat.joinedAt, digest: `fixture-${name}`, name, updatedAt: Date.now() });
    await recordAgreement(ctx, ticket, { chatId: chat._id, points, personId, askedAt: Date.now() });
  },
});

/** Words somebody in the fixture group added to an issue, as a reply to the bot saves them. Needs `link` and a Ticket owner. */
export const wrote = internalJobMutation({
  name: "line_local:wrote", args: { ticketId: v.id("tickets"), name: v.string(), words: v.string() },
  handler: async (ctx, { ticketId, name, words }) => {
    requireLocalFixtures();
    const linked = await ctx.db.query("lineAiTicketLinks").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).first();
    const chat = linked && await ctx.db.get(linked.chatId), owner = chat && await chatOwner(ctx, chat);
    if (!chat || !owner) throw new Error("LINE_FIXTURE_CHAT_UNAVAILABLE");
    const digest = `fixture-${name}`;
    await seePerson(ctx, chat, digest, `fixture-person-${name}`);
    const { personId } = await addFromLine(ctx, ticketId, { chat, owner, digest, body: words, requestId: crypto.randomUUID() });
    await ctx.db.patch(personId, { name });
  },
});
