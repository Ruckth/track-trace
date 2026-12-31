/**
 * Staff keep the ready answers of a Project, and send one to a chat that asked. What the bot does is in
 * domain/line_ready.ts, and what customers read in the app in guides.ts.
 */
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { LiveActor } from "./authz";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { answerWording, answerWords } from "./line_ready_schema";
import { chatName } from "../shared/line-chat-name";
import { issueOf } from "./domain/line_compose";
import { lineProject } from "./domain/line";
import { requireUsableProject } from "./domain/projects";
import { hasLegacyAccess } from "./pilot_access";
import { lineTalkEnabled } from "./domain/line_news";
import { readPageFile } from "./domain/page_files";
import { checkWords, heldBack, sendAnswer } from "./domain/line_ready";
import { answerPage } from "./domain/line_ready_page";
import { isTeam } from "./domain/line_people";
import { notifyProjectNudge } from "./domain/staff_inbox";
import { internalJobMutation, lineStaffAction, staffMutation, staffQuery } from "./functions";
import { ANSWER_LIMITS, answerFromPage, wordingIn, type AnswerLanguages, type AnswerWording } from "../shared/line-answers";
import { PAGE_SOURCE } from "../shared/ticket-pages";

const answerId = v.id("lineAnswers");
const questionId = v.id("lineQuestions");

type Reader = Pick<QueryCtx, "db">;

const answersOf = (ctx: Reader, projectId: Id<"projects">) => ctx.db.query("lineAnswers")
  .withIndex("by_project", q => q.eq("projectId", projectId).eq("removedAt", undefined));

async function full(ctx: Reader, projectId: Id<"projects">) {
  const on = await ctx.db.query("lineAnswers")
    .withIndex("by_project", q => q.eq("projectId", projectId).eq("removedAt", undefined).eq("on", true)).take(ANSWER_LIMITS.on);
  return on.length >= ANSWER_LIMITS.on;
}

async function answerFor(ctx: QueryCtx & { actor: LiveActor }, id: Id<"lineAnswers">) {
  const answer = await ctx.db.get(id);
  if (!answer) throw new Error("LINE_ANSWER_GONE");
  await requireUsableProject(ctx, ctx.actor, answer.projectId);
  return answer;
}

/** The linked page as it is now, and why a chat would not get it. */
async function pageOf(ctx: Reader, projectId: Id<"projects">, pageId: Id<"ticketPages">, chat?: Doc<"lineChats">) {
  const { title, why } = await answerPage(ctx, projectId, pageId, chat);
  return { id: pageId, ...(title === undefined ? {} : { title }), ...(why ? { why } : {}) };
}

const nameOf = (chat: Doc<"lineChats"> | null) => chat ? chatName(chat) : "LINE";

/** How many of the words searched in Guides without a result staff see. */
const MISSES = 10;

/** The list of a Project, what was searched in vain, and the LINE questions that wait for somebody. */
export const list = staffQuery({
  name: "line_ready:list", args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }) => {
    await requireUsableProject(ctx, ctx.actor, projectId);
    // Whether a LINE bot can offer them at all.
    const line = await lineTalkEnabled(ctx) && !!await ctx.db.query("lineBots").withIndex("by_project", q => q.eq("projectId", projectId)).first();
    const rows = await answersOf(ctx, projectId).take(ANSWER_LIMITS.kept);
    const answers = await Promise.all(rows.sort((a, b) => a.number - b.number).map(async row => ({
      id: row._id, th: row.th, en: row.en, on: row.on, sent: row.sent, helped: row.helped,
      inApp: row.inApp === true, appOpened: row.appOpened ?? 0, appHelped: row.appHelped ?? 0,
      ...(row.pageId ? { page: await pageOf(ctx, projectId, row.pageId) } : {}),
    })));
    const misses = (await ctx.db.query("guideMisses")
      .withIndex("by_project_shared", q => q.eq("projectId", projectId).eq("shared", true)).order("desc").take(MISSES))
      .map(row => ({ word: row.typed, count: row.count }));
    const waiting = !line ? [] : await ctx.db.query("lineQuestions")
      // eslint-disable-next-line local/no-clock-in-queries -- words are kept one day, also when the job that closes a question is late
      .withIndex("by_project_state", q => q.eq("projectId", projectId).eq("state", "waiting").gt("expiresAt", Date.now())).take(30);
    const questions = await Promise.all(waiting.map(async row => ({
      id: row._id, text: (row.text ?? "").slice(0, 120), chat: nameOf(await ctx.db.get(row.chatId)), at: row.createdAt,
      ...(row.again ? { again: true } : {}), ...(row.failed ? { failed: true } : {}),
    })));
    return { line, answers, questions, misses };
  },
});

/** One question, with everything a person needs before they tap: exactly what would go, and what would not. */
export const question = staffQuery({
  name: "line_ready:question", args: { id: v.string() },
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("lineQuestions", args.id), row = id && await ctx.db.get(id);
    if (!row || !await lineTalkEnabled(ctx)) return null;
    await lineProject(ctx, row.projectId);
    // eslint-disable-next-line local/no-clock-in-queries -- words are kept one day, also when the job that closes a question is late
    const state = row.state === "waiting" && row.expiresAt <= Date.now() ? "expired" as const : row.state;
    const chat = await ctx.db.get(row.chatId);
    const base = { id: row._id, projectId: row.projectId, state, chat: nameOf(chat), at: row.createdAt };
    if (state !== "waiting" || !chat) return base;
    const [bot, person, held] = await Promise.all([ctx.db.get(chat.botId), row.personId ? ctx.db.get(row.personId) : null, heldBack(ctx, row)]);
    // An issue that was made restricted or left the chat is not named to it, but staff still see which it was.
    const ticket = row.ticketId ? await ctx.db.get(row.ticketId) : null;
    const locale = bot?.locale ?? "th";
    const answer = row.answerId ? await ctx.db.get(row.answerId) : null;
    const ready = !row.answerId ? undefined
      : !answer || answer.removedAt !== undefined ? { gone: "removed" as const }
      : !answer.on ? { gone: "off" as const }
      : {
          id: answer._id, seen: answer.updatedAt, ...wordingIn(answer, locale),
          ...(answer.pageId ? { page: await pageOf(ctx, row.projectId, answer.pageId, chat) } : {}),
        };
    return {
      ...base, text: row.text ?? "", locale, ...(person?.name ? { asker: person.name } : {}),
      ...(await isTeam(ctx, chat.botId, person?.botDigest) ? { askerTeam: true as const } : {}),
      ...(chat.kind === "user" ? { person: true as const } : {}),
      ...(ticket ? { issue: { ticketId: ticket._id, ...issueOf(ticket) } } : {}),
      ...(ready ? { answer: ready } : {}), ...(held.why ? { held: held.why } : {}),
      ...(row.again ? { again: true } : {}), ...(row.failed ? { failed: true } : {}),
    };
  },
});

async function questionFor(ctx: Reader, id: Id<"lineQuestions">) {
  const row = await ctx.db.get(id);
  if (!row) throw new Error("LINE_QUESTION_GONE");
  await lineProject(ctx, row.projectId);
  return row;
}

/** The tap. Without `words` the ready answer goes as it was shown; `seen` says which version that was. */
export const send = staffMutation({
  name: "line_ready:send", args: { id: questionId, answerId: v.optional(answerId), seen: v.optional(v.number()), words: v.optional(answerWords) },
  handler: async (ctx, { id, ...input }) => {
    if (!await lineTalkEnabled(ctx)) throw new Error("LINE_QUESTION_CHAT");
    return await sendAnswer(ctx, await questionFor(ctx, id), input);
  },
});

/** One language is enough, and a language has both a question and an answer. */
function wording(input: AnswerWording | undefined): AnswerWording | undefined {
  if (!input) return undefined;
  const question = input.question.replace(/\s+/g, " ").trim();
  if (!question && !input.answer.trim() && !input.steps.some(step => step.trim())) return undefined;
  if (!question || question.length > ANSWER_LIMITS.question) throw new Error("INVALID_INPUT");
  return { question, ...checkWords(input) };
}

/** A sent answer that was written by hand joins the list, and what helps is counted on it from now. */
async function keptFrom(ctx: MutationCtx, projectId: Id<"projects">, from: Id<"lineQuestions">, id: Id<"lineAnswers">) {
  const row = await ctx.db.get(from);
  if (!row || row.projectId !== projectId || row.answerId || row.state !== "sending" && row.state !== "sent") return;
  await ctx.db.patch(row._id, { answerId: id });
  // One still on its way is counted when it arrives.
  if (row.state === "sent") await ctx.db.patch(id, { sent: 1, helped: row.helped ? 1 : 0 });
}

export const save = staffMutation({
  name: "line_ready:save",
  args: {
    projectId: v.id("projects"), id: v.optional(answerId), th: v.optional(answerWording), en: v.optional(answerWording),
    pageId: v.optional(v.id("ticketPages")), from: v.optional(questionId),
  },
  handler: async (ctx, { projectId, id, pageId, from, ...input }) => {
    await requireUsableProject(ctx, ctx.actor, projectId);
    const th = wording(input.th), en = wording(input.en), now = Date.now();
    if (!th && !en) throw new Error("INVALID_INPUT");
    const answer = id ? await answerFor(ctx, id) : undefined;
    if (answer && (answer.projectId !== projectId || answer.removedAt !== undefined)) throw new Error("LINE_ANSWER_GONE");
    // The page an answer has stays until staff choose another: one that cannot be linked now is left out when sent.
    if (pageId && pageId !== answer?.pageId && (await answerPage(ctx, projectId, pageId)).why) throw new Error("LINE_ANSWER_PAGE");
    const words = { th, en, pageId, updatedAt: now };
    if (answer) {
      // Two people who save at once still give a sender a new version to look at.
      await ctx.db.patch(answer._id, { ...words, updatedAt: Math.max(now, answer.updatedAt + 1) });
      return { id: answer._id, on: answer.on };
    }
    if ((await answersOf(ctx, projectId).take(ANSWER_LIMITS.kept)).length >= ANSWER_LIMITS.kept) throw new Error("LINE_ANSWER_LIST_FULL");
    const last = await ctx.db.query("lineAnswers").withIndex("by_project_number", q => q.eq("projectId", projectId)).order("desc").first();
    const on = !await full(ctx, projectId);
    const created = await ctx.db.insert("lineAnswers", { projectId, number: (last?.number ?? 0) + 1, ...words, on, sent: 0, helped: 0, createdAt: now });
    if (from) await keptFrom(ctx, projectId, from, created);
    return { id: created, on };
  },
});

export const setOn = staffMutation({
  name: "line_ready:setOn", args: { id: answerId, on: v.boolean() },
  handler: async (ctx, { id, on }) => {
    const answer = await answerFor(ctx, id);
    await lineProject(ctx, answer.projectId);
    if (answer.removedAt !== undefined) throw new Error("LINE_ANSWER_GONE");
    if (answer.on === on) return;
    if (on && await full(ctx, answer.projectId)) throw new Error("LINE_ANSWER_FULL");
    await ctx.db.patch(id, { on });
  },
});

export const setInApp = staffMutation({
  name: "line_ready:setInApp", args: { id: answerId, inApp: v.boolean() },
  handler: async (ctx, { id, inApp }) => {
    const answer = await answerFor(ctx, id);
    if (answer.removedAt !== undefined) throw new Error("LINE_ANSWER_GONE");
    await ctx.db.patch(id, { inApp: inApp || undefined });
  },
});

export const remove = staffMutation({
  name: "line_ready:remove", args: { id: answerId },
  handler: async (ctx, { id }) => {
    const answer = await answerFor(ctx, id);
    if (answer.removedAt === undefined) await ctx.db.patch(id, { removedAt: Date.now() });
  },
});

export const restore = staffMutation({
  name: "line_ready:restore", args: { id: answerId },
  handler: async (ctx, { id }) => {
    const answer = await answerFor(ctx, id);
    if (answer.removedAt === undefined) return;
    if ((await answersOf(ctx, answer.projectId).take(ANSWER_LIMITS.kept)).length >= ANSWER_LIMITS.kept) throw new Error("LINE_ANSWER_LIST_FULL");
    await ctx.db.patch(id, { removedAt: undefined, on: answer.on && !await full(ctx, answer.projectId) });
  },
});

/** The pages an answer can link to: shared template pages without a price. */
export const pages = staffQuery({
  name: "line_ready:pages", args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }) => {
    await requireUsableProject(ctx, ctx.actor, projectId);
    // No page opens in the app without legacy access.
    if (!await hasLegacyAccess(ctx)) return [];
    const found: { id: Id<"ticketPages">; title: NonNullable<Doc<"ticketPages">["title"]>; reference: string }[] = [];
    let scanned = 0;
    for await (const row of ctx.db.query("ticketPages").withIndex("by_project", q => q.eq("projectId", projectId).eq("state", "published")).order("desc")) {
      if (row.template && !row.priced && row.audience !== "staff" && !(await answerPage(ctx, projectId, row._id)).why) {
        const ticket = (await ctx.db.get(row.ticketId))!;
        found.push({ id: row._id, title: row.title ?? row.entryPath, reference: issueOf(ticket).reference });
      }
      if (found.length === 100 || ++scanned === 300) break;
    }
    return found;
  },
});

/** "Make an answer from this page": what its own words give. Nothing is saved until staff have checked it. */
export const fromPage = lineStaffAction({
  name: "line_ready:fromPage", args: { ticket: v.string(), pageId: v.string() },
  handler: async (ctx, args): Promise<AnswerLanguages> => {
    const page = await ctx.runMutation(internal.pages.source, args);
    const stored = await readPageFile(page.folder, PAGE_SOURCE);
    if (!stored) throw new Error("PAGE_UNAVAILABLE");
    // The content file is kept as the text that was sent.
    const { content } = JSON.parse(new TextDecoder().decode(stored)) as { content: string };
    return answerFromPage(JSON.parse(content));
  },
});

/** A question waits one day. Then it is closed, nothing is sent and its words are erased. */
export const expire = internalJobMutation({
  name: "line_ready:expire", args: { id: questionId },
  handler: async (ctx, { id }) => {
    const row = await ctx.db.get(id);
    if (row?.state !== "waiting" || row.expiresAt > Date.now()) return;
    await ctx.db.patch(id, { state: "expired", text: undefined });
    // The chat read that the team was asked, so the team hears how many ran out, without the words.
    await notifyProjectNudge(ctx, row.projectId, { kind: "line_question", ended: 1 });
  },
});

/** The words are no longer needed for "Still stuck". */
export const erase = internalJobMutation({
  name: "line_ready:erase", args: { id: questionId, sentAt: v.number() },
  handler: async (ctx, { id, sentAt }) => {
    const row = await ctx.db.get(id);
    if (row?.state === "sent" && row.sentAt === sentAt) await ctx.db.patch(id, { text: undefined });
  },
});
