import { v, type Infer } from "convex/values";
import { internal } from "./_generated/api";
import { createLine } from "./adapters/line";
import { validateLineAttachment } from "./adapters/line_attachment";
import { chooseForLine, lineAiLimits, lineAiModels, lineChoiceModel, scanLineRequest, type LineAiFile } from "./adapters/line_ai_provider";
import { actOnChoice, asReply, choiceInput, passOn, settle } from "./domain/line_act";
import { maskTags } from "./domain/line_ai_intake";
import { assistantEnrollment } from "./domain/line_ai_review";
import { lineAiReleaseEnabled, openLineAiKey, readLineAiConnection } from "./domain/line_ai_settings";
import { talkingChat } from "./domain/line_compose";
import { answersByItself } from "./domain/line_mode";
import { askName } from "./domain/line_people";
import { saveSuggestion } from "./domain/line_suggestions";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { internalJobAction, internalJobMutation, internalJobQuery } from "./functions";
import { openLineSecret } from "./line_crypto";
import { lineAiSuggestion } from "./line_ai_review_schema";
import { lineChoiceIntent } from "./line_schema";
import type { LineChoice, LineChoiceInput } from "../shared/line-choice";
import { parseTicketReference } from "../shared/ticket-numbers";

const intake = { intakeId: v.id("lineAiIntakes") };
const lease = { ...intake, leaseId: v.string(), connectionRevision: v.number() };
const leaseMs = 90_000;
const dayMs = 24 * 60 * 60_000;
const scansPerProjectPerDay = 60;
const maxAttempts = 2;
const scanWarnings = new Set([
  "LINE_AI_KEY_REJECTED", "LINE_AI_KEY_UNREADABLE", "LINE_AI_QUOTA_EXCEEDED", "LINE_AI_RATE_LIMITED",
  "LINE_AI_DAILY_LIMIT", "LINE_AI_REQUEST_REJECTED", "LINE_AI_RESPONSE_INVALID",
]);

const manualSuggestion = {
  intent: "clarify", title: null, description: null, ticketNumber: null, reply: null, evidence: [],
} satisfies Infer<typeof lineAiSuggestion>;

const orNull = v.union(v.string(), v.null());
const lineChoice = v.object({
  intent: lineChoiceIntent, ref: orNull, answerId: orNull, title: orNull, summary: orNull, points: v.array(v.string()), sure: v.boolean(),
  period: v.union(v.literal("today"), v.literal("this_week"), v.literal("last_week"), v.literal("this_month"), v.null()),
  other: v.optional(v.object({ intent: lineChoiceIntent, ref: orNull })),
});

/** The row, while this worker still holds it. */
async function leased(ctx: MutationCtx, intakeId: Id<"lineAiIntakes">, leaseId: string) {
  const row = await ctx.db.get(intakeId);
  return row?.state === "processing" && row.leaseId === leaseId && (row.leaseExpiresAt ?? 0) > Date.now() ? row : null;
}

/** One AI reading of the Project's day. */
async function reserve(ctx: MutationCtx, projectId: Id<"projects">) {
  const day = Math.floor(Date.now() / dayMs);
  const usage = await ctx.db.query("lineAiUsage").withIndex("by_project_day",
    q => q.eq("projectId", projectId).eq("day", day)).unique();
  if (usage && usage.scans >= scansPerProjectPerDay) return false;
  if (usage) await ctx.db.patch(usage._id, { scans: usage.scans + 1 });
  else await ctx.db.insert("lineAiUsage", { projectId, day, scans: 1 });
  return true;
}

/** What stopped a message for good, for the record kept without its words. */
async function whyDropped(ctx: MutationCtx, row: Doc<"lineAiIntakes">) {
  if (row.expiresAt <= Date.now()) return "expired" as const;
  const chat = await ctx.db.get(row.chatId);
  if (chat?.state !== "active" || chat.joinedAt !== row.joinedAt) return "chat" as const;
  const connection = await readLineAiConnection(ctx, row.projectId);
  return connection?.enabled && connection.keyCipher ? "off" as const : "connection" as const;
}

/**
 * Nothing more is read for this message under the settings it came in with. A reply is still saved on its
 * issue while the chat is the same one: the connection to the AI only decides who reads it first. Else it
 * waits for staff while the chat has the assistant on, without telling the chat, and is otherwise dropped.
 */
async function drop(ctx: MutationCtx, row: Doc<"lineAiIntakes">, read: Pick<Parameters<typeof passOn>[2], "choice" | "warning" | "suggestion"> = {}) {
  if (row.quoted !== undefined && row.outcome === undefined && row.expiresAt > Date.now()) {
    const talking = await talkingChat(ctx, await ctx.db.get(row.chatId));
    if (talking && talking.chat.joinedAt === row.joinedAt && (talking.chat.assistantRevision ?? 0) === row.chatRevision) {
      const done = await asReply(ctx, talking, row);
      if (done) {
        await settle(ctx, row, done);
        if (await askName(ctx, row._id, done.personId, row.senderCipher)) await ctx.db.patch(row._id, { senderCipher: row.senderCipher });
        return;
      }
    }
  }
  const still = row.expiresAt > Date.now()
    && await assistantEnrollment(ctx, { botId: row.botId, chatId: row.chatId, projectId: row.projectId, joinedAt: row.joinedAt });
  if (still) {
    const settings = {
      chatRevision: still.chat.assistantRevision ?? 0, botRevision: still.bot.assistantRevision ?? 0,
      projectVisibilityVersion: still.project.inboxVisibilityVersion ?? 0, connectionRevision: still.connection.revision,
    };
    await ctx.db.patch(row._id, settings);
    return await passOn(ctx, { ...row, ...settings }, { connection: still.connection, ...read });
  }
  await ctx.db.patch(row._id, {
    state: "ignored", text: "", files: [], replyToken: undefined, senderCipher: undefined,
    leaseId: undefined, leaseExpiresAt: undefined, outcome: { did: "dropped", why: await whyDropped(ctx, row) }, updatedAt: Date.now(),
  });
}

export const recover = internalJobMutation({
  name: "line_ai_processing:recover", args: {},
  handler: async (ctx) => {
    if (!await lineAiReleaseEnabled(ctx)) return;
    const now = Date.now();
    const [waiting, expired] = await Promise.all([
      ctx.db.query("lineAiIntakes").withIndex("by_state_available",
        q => q.eq("state", "pending").lte("availableAt", now - 30_000)).take(25),
      ctx.db.query("lineAiIntakes").withIndex("by_state_lease",
        q => q.eq("state", "processing").lte("leaseExpiresAt", now)).take(25),
    ]);
    for (const row of [...waiting, ...expired]) {
      if (row.expiresAt > now) await ctx.scheduler.runAfter(0, internal.line_ai_processing.process, { intakeId: row._id });
    }
  },
});

export const claim = internalJobMutation({
  name: "line_ai_processing:claim", args: intake,
  handler: async (ctx, { intakeId }) => {
    if (!await lineAiReleaseEnabled(ctx)) return null;
    const row = await ctx.db.get(intakeId);
    const now = Date.now();
    if (!row || (row.state !== "pending" && row.state !== "processing") || row.expiresAt <= now
      || row.availableAt > now || (row.leaseExpiresAt ?? 0) > now) return null;
    const enrollment = await assistantEnrollment(ctx, row);
    if (!enrollment) {
      await drop(ctx, row);
      return null;
    }
    // Read again after it was passed to the team, it stays with a person.
    const itself = row.outcome === undefined && await answersByItself(ctx, enrollment, row.messageTimestamp);
    const leaseId = crypto.randomUUID();
    const connectionRevision = enrollment.connection.revision;
    const attempt = row.attempt + 1;
    await ctx.db.patch(intakeId, { state: "processing", leaseId, leaseExpiresAt: now + leaseMs, attempt, updatedAt: now });
    await ctx.scheduler.runAfter(leaseMs, internal.line_ai_processing.process, { intakeId });
    const act = itself || row.quoted !== undefined || row.outcome !== undefined;
    return { row, ...enrollment, leaseId, connectionRevision, attempt, itself, act };
  },
});

/** Reserve spend and recheck authority immediately before the external request. */
export const beginScan = internalJobMutation({
  name: "line_ai_processing:beginScan", args: lease,
  handler: async (ctx, { intakeId, leaseId, connectionRevision }) => {
    const row = await ctx.db.get(intakeId);
    const now = Date.now();
    if (!row || row.state !== "processing" || row.leaseId !== leaseId
      || (row.leaseExpiresAt ?? 0) <= now || row.expiresAt <= now
      || !await assistantEnrollment(ctx, { ...row, connectionRevision })) return "denied" as const;
    return await reserve(ctx, row.projectId) ? "approved" as const : "quota" as const;
  },
});

/** The same, where the bot answers by itself: also gathers what the AI may know of the chat. */
export const beginChoice = internalJobMutation({
  name: "line_ai_processing:beginChoice", args: lease,
  handler: async (ctx, { intakeId, leaseId, connectionRevision }): Promise<LineChoiceInput | "denied" | "quota"> => {
    const row = await leased(ctx, intakeId, leaseId);
    const enrollment = row && row.expiresAt > Date.now() && await assistantEnrollment(ctx, { ...row, connectionRevision });
    if (!row || !enrollment || !await answersByItself(ctx, enrollment, row.messageTimestamp)) return "denied";
    if (!await reserve(ctx, row.projectId)) return "quota";
    await ctx.db.patch(intakeId, { askedAt: Date.now() });
    return await choiceInput(ctx, row, enrollment.chat);
  },
});

/** Does it, marks the message handled and queues the answer, all at once or not at all. */
export const act = internalJobMutation({
  name: "line_ai_processing:act", args: { ...lease, choice: v.optional(lineChoice), warning: v.optional(v.string()), failed: v.optional(v.boolean()), unread: v.optional(v.boolean()) },
  handler: async (ctx, { intakeId, leaseId, connectionRevision, choice, warning, failed, unread }) => {
    const row = await leased(ctx, intakeId, leaseId);
    if (!row || !await lineAiReleaseEnabled(ctx)) return;
    const enrollment = await assistantEnrollment(ctx, { ...row, connectionRevision });
    if (!enrollment || row.expiresAt <= Date.now()) return await drop(ctx, row, { choice, warning });
    const personId = await actOnChoice(ctx, row, {
      talking: await talkingChat(ctx, enrollment.chat),
      itself: row.outcome === undefined && await answersByItself(ctx, enrollment, row.messageTimestamp),
      connection: enrollment.connection, choice, warning, failed, unread,
    });
    if (await askName(ctx, row._id, personId, row.senderCipher)) await ctx.db.patch(row._id, { senderCipher: row.senderCipher });
  },
});

export const authorizeDownload = internalJobQuery({
  name: "line_ai_processing:authorizeDownload", args: { ...lease, tokenCipher: v.string() },
  handler: async (ctx, { intakeId, leaseId, connectionRevision, tokenCipher }) => {
    const row = await ctx.db.get(intakeId);
    const now = Date.now();
    if (!row || row.state !== "processing" || row.leaseId !== leaseId
      || (row.leaseExpiresAt ?? 0) <= now || row.expiresAt <= now) return false;
    const enrollment = await assistantEnrollment(ctx, { ...row, connectionRevision });
    return enrollment?.bot.tokenCipher === tokenCipher;
  },
});

function checkedSuggestion(suggestion: Infer<typeof lineAiSuggestion>, text: string) {
  if (suggestion.intent !== "close") return suggestion;
  const references = [...new Set((text.match(/\b[A-Z][A-Z0-9]{1,9}-\d{4,}\b/gi) ?? []).map(value => value.toUpperCase()))];
  if (references.length === 1 && suggestion.ticketNumber?.toUpperCase() === references[0]
    && parseTicketReference(references[0])) return suggestion;
  return manualSuggestion;
}

export const finish = internalJobMutation({
  name: "line_ai_processing:finish",
  args: { ...lease, suggestion: lineAiSuggestion, warning: v.optional(v.string()) },
  handler: async (ctx, { intakeId, leaseId, connectionRevision, suggestion, warning }) => {
    const row = await ctx.db.get(intakeId);
    const now = Date.now();
    if (!row || row.state !== "processing" || row.leaseId !== leaseId || (row.leaseExpiresAt ?? 0) <= now) return;
    if (!await lineAiReleaseEnabled(ctx)) return;
    const enrollment = await assistantEnrollment(ctx, { ...row, connectionRevision });
    const wanted = suggestion.intent !== "skip";
    if (wanted && (!enrollment || row.expiresAt <= now)) {
      return await drop(ctx, row, { suggestion: checkedSuggestion(suggestion, row.text), warning });
    }
    if (wanted) await saveSuggestion(ctx, {
      intakeId, projectId: row.projectId, state: "review", suggestion: checkedSuggestion(suggestion, row.text),
      warning, connectionRevision, authorizationRevision: enrollment!.connection.authorizationRevision,
      createdAt: now, expiresAt: row.expiresAt,
    });
    await ctx.db.patch(intakeId, {
      state: wanted ? "draft" : "ignored", replyToken: undefined, senderCipher: undefined, leaseId: undefined, leaseExpiresAt: undefined,
      updatedAt: now, ...(wanted ? {} : { text: "", files: [] }),
    });
  },
});

export const process = internalJobAction({
  name: "line_ai_processing:process", args: intake,
  handler: async (ctx, { intakeId }): Promise<void> => {
    const job = await ctx.runMutation(internal.line_ai_processing.claim, { intakeId });
    if (!job) return;
    const { row, bot, connection, leaseId, connectionRevision, attempt, itself, act } = job;
    const scope = { intakeId, leaseId, connectionRevision };
    let suggestion: Infer<typeof lineAiSuggestion> = manualSuggestion;
    let choice: LineChoice | undefined;
    let warning: string | undefined;
    let unread = false;
    // Nothing is sent to an AI for a reply the bot may no longer answer by itself, or a message read before.
    if (itself || !act) try {
      if (attempt > maxAttempts) throw new Error("LINE_AI_UNAVAILABLE");
      const files: LineAiFile[] = [];
      let fileBytes = 0;
      if (row.files.length) {
        const line = createLine(await openLineSecret(bot.tokenCipher));
        for (const file of row.files) {
          if (!await ctx.runQuery(internal.line_ai_processing.authorizeDownload, { ...scope, tokenCipher: bot.tokenCipher })) {
            throw new Error("LINE_AI_UNAVAILABLE");
          }
          try {
            if (file.type === "video") throw new Error("LINE_CONTENT_UNSUPPORTED");
            const content = await line.getContent(file.messageId);
            if (fileBytes + content.bytes.byteLength > lineAiLimits.totalBytes) throw new Error("LINE_CONTENT_TOO_LARGE");
            files.push(await validateLineAttachment(content.bytes, content.mimeType));
            fileBytes += content.bytes.byteLength;
          } catch {
            unread = true;
            // Where the bot acts by itself the words still count, and the Ticket says which file it could not take.
            if (itself) continue;
            warning = "LINE_AI_ATTACHMENT_UNAVAILABLE";
            break;
          }
        }
      }
      if (!warning) {
        const apiKey = await openLineAiKey(connection);
        const authorization = itself ? await ctx.runMutation(internal.line_ai_processing.beginChoice, scope)
          : await ctx.runMutation(internal.line_ai_processing.beginScan, scope);
        if (authorization === "quota") throw new Error("LINE_AI_DAILY_LIMIT");
        if (authorization === "denied") throw new Error("LINE_AI_UNAVAILABLE");
        if (authorization === "approved") {
          suggestion = await scanLineRequest({ provider: connection.provider, model: lineAiModels[connection.provider], apiKey },
            { text: maskTags(row.text, row.tags), files });
        } else {
          choice = await chooseForLine({ model: lineChoiceModel(connection.provider)!, apiKey }, authorization, files);
        }
      }
    } catch (error) {
      warning = error instanceof Error && scanWarnings.has(error.message) ? error.message : "LINE_AI_UNAVAILABLE";
    }
    if (!act) return void await ctx.runMutation(internal.line_ai_processing.finish, { ...scope, suggestion, warning });
    try {
      await ctx.runMutation(internal.line_ai_processing.act, { ...scope, choice, warning, unread });
    } catch {
      // What the answer asked for could not be done, and none of it was. A person looks instead.
      await ctx.runMutation(internal.line_ai_processing.act, { ...scope, choice, warning: "LINE_AI_UNAVAILABLE", failed: true });
    }
  },
});
