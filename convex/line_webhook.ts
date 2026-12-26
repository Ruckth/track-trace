import { v, type Infer } from "convex/values";
import { internal } from "./_generated/api";
import type { ActionCtx } from "./_generated/server";
import { internalJobMutation, internalJobQuery, lineWebhookRoute } from "./functions";
import { openLineSecret, verifyLineSignature } from "./line_crypto";
import { admittedLineProject } from "./domain/line";
import {
  acceptLineAiEvents,
  cleanupExpiredLineAiRecords,
  lineAiInboundEvent,
  trimLineAiEvents,
  type LineAiScheduleHook,
} from "./domain/line_ai_intake";
import { inbound } from "./line_schema";
import { acceptLineCaptureEvents, captureMediaEvent, captureProject, lineCaptureEvent, trimLineCaptureEvents } from "./domain/line_capture";
import { ingestCaptureMediaEvents } from "./domain/line_media_match";
import { acceptLineTalk, lineTalkEvent, trimLineTalk } from "./domain/line_talk";
import { hasLegacyAccess } from "./pilot_access";

const event = v.object(inbound);
/** How fresh the last webhook time in settings has to be. Writing it on every delivery made busy chats conflict. */
const WEBHOOK_SEEN_MS = 60_000;
const lookup = { slug: v.string() };

const scheduleLineAiIntake: LineAiScheduleHook = async (ctx, { intakeId, availableAt }) => {
  await ctx.scheduler.runAfter(Math.max(0, availableAt - Date.now()), internal.line_ai_processing.process, { intakeId });
};

export const cleanupExpiredAiIntake = internalJobMutation({
  name: "line_webhook:cleanupExpiredAiIntake",
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, { limit }) => cleanupExpiredLineAiRecords(ctx, { limit }),
});

export const findBot = internalJobQuery({
  name: "line_webhook:findBot", args: lookup,
  handler: async (ctx, { slug }) => {
    if (!await hasLegacyAccess(ctx)) return null;
    return ctx.db.query("lineBots").withIndex("by_slug", q => q.eq("webhookSlug", slug)).unique();
  },
});

export const signatureFailure = internalJobMutation({
  name: "line_webhook:signatureFailure", args: { botId: v.id("lineBots"), ...lookup },
  handler: async (ctx, { botId, slug }) => {
    const bot = await ctx.db.get(botId);
    if (bot && bot.webhookSlug === slug && await admittedLineProject(ctx, bot.projectId)) await ctx.db.patch(botId, { signatureFailures: bot.signatureFailures + 1 });
  },
});

export const accept = internalJobMutation({
  name: "line_webhook:accept",
  args: {
    botId: v.id("lineBots"),
    ...lookup,
    destination: v.string(),
    verifiedSecretCipher: v.string(),
    events: v.array(event),
    assistantEvents: v.optional(v.array(lineAiInboundEvent)),
    captureEvents: v.optional(v.array(lineCaptureEvent)),
    mediaEvents: v.optional(v.array(captureMediaEvent)),
    talkEvents: v.optional(v.array(lineTalkEvent)),
  },
  handler: async (ctx, { botId, slug, destination, verifiedSecretCipher, events, assistantEvents, captureEvents, mediaEvents, talkEvents }) => {
    const bot = await ctx.db.get(botId);
    if (!bot || bot.webhookSlug !== slug) return 404;
    if (bot.lineUserId !== destination) return 401;
    if (bot.state === "disabled" || !await admittedLineProject(ctx, bot.projectId)) return 200;
    if (bot.secretCipher !== verifiedSecretCipher) return 503;
    // LINE can deliver once the endpoint is saved, before setup settles. Ask it to retry rather than drop the events.
    if (bot.state === "setup") return (events.length || (assistantEvents?.length ?? 0) || (captureEvents?.length ?? 0) || (mediaEvents?.length ?? 0) || (talkEvents?.length ?? 0)) ? 503 : 200;
    const now = Date.now();
    if (now - (bot.lastWebhookAt ?? 0) >= WEBHOOK_SEEN_MS) await ctx.db.patch(botId, { lastWebhookAt: now });
    for (const fields of events) {
      if (await ctx.db.query("lineInboundEvents").withIndex("by_bot_event",
        q => q.eq("botId", botId).eq("webhookEventId", fields.webhookEventId)).unique()) continue;
      const eventId = await ctx.db.insert("lineInboundEvents", {
        ...fields, botId, state: "pending", attempt: 0, createdAt: now, updatedAt: now,
      });
      await ctx.scheduler.runAfter(0, internal.line_jobs.process, { eventId });
      // A scheduled action can be interrupted before it obtains a lease.
      await ctx.scheduler.runAfter(45_000, internal.line_jobs.process, { eventId });
    }
    // A Project switched to capture has one intake writer; legacy AI still records unsend fences.
    // Replies to the bot are its own, so this comes first: what it takes nobody else reads.
    const taken = talkEvents?.length ? await acceptLineTalk(ctx, botId, talkEvents) : undefined;
    const left = <T extends { eventType: string; messageId: string }>(rows: T[] | undefined) =>
      taken?.size ? rows?.filter(row => row.eventType === "unsend" || !taken.has(row.messageId)) : rows;
    const assistant = left(assistantEvents), captured = left(captureEvents);
    const aiEvents = assistant && await captureProject(ctx, bot.projectId)
      ? assistant.filter(row => row.eventType === "unsend") : assistant;
    if (aiEvents?.length) {
      await acceptLineAiEvents(ctx, { bot, events: aiEvents, now }, { onSchedule: scheduleLineAiIntake });
    }
    if (captured?.length) await acceptLineCaptureEvents(ctx, { bot, events: captured, now });
    if (mediaEvents?.length) await ingestCaptureMediaEvents(ctx, { botId, events: mediaEvents });
    return 200;
  },
});

function string(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 256;
}

function trimEvent(value: unknown): Infer<typeof event> | undefined {
  if (!value || typeof value !== "object") return;
  const { type, timestamp, source, webhookEventId, replyToken } = value as Record<string, unknown>;
  if (!string(webhookEventId) || typeof timestamp !== "number" || !Number.isSafeInteger(timestamp)
    || timestamp < 0 || !source || typeof source !== "object") return;
  const fields = source as Record<string, unknown>;
  const kind = fields.type;
  if (kind !== "group" && kind !== "room" && kind !== "user") return;
  const lineChatId = fields[kind === "group" ? "groupId" : kind === "room" ? "roomId" : "userId"];
  if (!string(lineChatId)) return;
  if (type === "follow" || type === "unfollow") {
    if (kind !== "user") return;
  } else if (type === "join" || type === "leave" || type === "memberJoined" || type === "memberLeft") {
    if (kind === "user") return;
  } else return;
  return {
    webhookEventId, timestamp, kind, lineChatId, type,
    payload: type === "join" && string(replyToken) ? { replyToken } : {},
  };
}

export async function receiveLineWebhook(ctx: ActionCtx, request: Request) {
  const slug = new URL(request.url).pathname.slice(lineWebhookRoute.pathPrefix.length);
  if (!/^[a-zA-Z0-9-]{1,100}$/.test(slug)) return new Response(null, { status: 404 });
  const bot = await ctx.runQuery(internal.line_webhook.findBot, { slug });
  if (!bot) return new Response(null, { status: 404 });
  const raw = await request.arrayBuffer();
  const signature = request.headers.get("x-line-signature");
  let verified = false;
  let verifiedPending = false;
  // Kept until an update settles, even past its lease, so an interrupted update still gets LINE to retry.
  // A pending secret never stores events: it only answers empty probes and asks LINE to redeliver.
  const pending = bot.pendingSecretCipher;
  if (signature) {
    try {
      verified = await verifyLineSignature(raw, await openLineSecret(bot.secretCipher), signature);
      verifiedPending = !!pending && await verifyLineSignature(raw, await openLineSecret(pending), signature);
    } catch { return new Response("LINE webhook credentials unavailable", { status: 503 }); }
  }
  if (!verified && !verifiedPending) {
    await ctx.runMutation(internal.line_webhook.signatureFailure, { botId: bot._id, slug });
    return new Response(null, { status: 401 });
  }
  let body: { destination?: unknown; events?: unknown };
  try {
    body = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return new Response(null, { status: 400 });
  }
  if (body?.destination !== bot.lineUserId) return new Response(null, { status: 401 });
  if (!Array.isArray(body.events)) return new Response(null, { status: 400 });
  // LINE tests send an empty event list. Live events continue using the saved secret; live events
  // signed with the pending secret arrive before the credential update settles, so LINE should retry.
  // A pending-only signature never reaches intake: it stores nothing and leaves webhook activity untouched.
  if (pending && verifiedPending && !verified) return new Response(null, { status: body.events.length ? 503 : 200 });
  if (!(pending && body.events.length === 0 ? verifiedPending : verified)) {
    await ctx.runMutation(internal.line_webhook.signatureFailure, { botId: bot._id, slug });
    return new Response(null, { status: 401 });
  }
  const events = body.events.flatMap(value => {
    const trimmed = trimEvent(value);
    return trimmed ? [trimmed] : [];
  });
  let assistantEvents;
  let capture;
  let talkEvents;
  try {
    talkEvents = await trimLineTalk(bot._id, body.events);
    // The bot answers these itself, so nobody has to read them. Whether a reply is one of them is settled with the database.
    const answered = new Set(talkEvents.flatMap(event => event.ifOurs ? [] : event.messageId ?? []));
    const rest = body.events.filter(event => !(event?.type === "message" && answered.has(event.message?.id)));
    assistantEvents = await trimLineAiEvents(bot._id, rest);
    capture = await trimLineCaptureEvents(bot._id, rest);
  } catch {
    return new Response("LINE webhook credentials unavailable", { status: 503 });
  }
  const status = await ctx.runMutation(internal.line_webhook.accept, {
    botId: bot._id, slug, destination: body.destination, verifiedSecretCipher: bot.secretCipher, events,
    ...(assistantEvents.length ? { assistantEvents } : {}),
    ...(capture.capture.length ? { captureEvents: capture.capture } : {}),
    ...(capture.media.length ? { mediaEvents: capture.media } : {}),
    ...(talkEvents.length ? { talkEvents } : {}),
  });
  return new Response(null, { status });
}
