/**
 * Ready answers as customers read them: under a new issue while they write it, and in Guides. Which
 * Projects a person may use and which pages they may see are the app's usual checks, asked here each time.
 */
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Actor } from "./authz";
import { answerPage } from "./domain/line_ready_page";
import { readableTicket } from "./domain/operations";
import { openPage as openTicketPage, openSharedPage, pageVisible } from "./domain/pages";
import { findUsableProject } from "./domain/projects";
import { customerMutation, customerQuery } from "./functions";
import { hasLegacyAccess } from "./pilot_access";
import { fittingAnswers, searchAnswers, SHOWN_ANSWERS, wordsToCount } from "../shared/answer-match";
import { ANSWER_LIMITS } from "../shared/line-answers";
import { bangkokDay } from "../shared/planned-day";
import { sha256Hex } from "../shared/ticket-pages";

type Reader = QueryCtx | MutationCtx;
type Customer = Actor<Id<"customers">>;
type Answer = Doc<"lineAnswers">;

/** What is typed past this says nothing more about which answer fits. */
const TYPED = 1000;
const SEARCHED = 100;
/** Words one search may add, and how many a Project keeps: the ones searched longest ago give way. */
const MISSED_WORDS = 5;
const MISSES_KEPT = 300;

const wordings = (answer: Answer) => ({ ...(answer.th ? { th: answer.th } : {}), ...(answer.en ? { en: answer.en } : {}) });

/** The answers of a Project that its customers read. None for a Project the person may not use. */
async function shown(ctx: Reader, actor: Customer, projectId: Id<"projects">) {
  if (!await findUsableProject(ctx, actor, projectId)) return [];
  const rows = await ctx.db.query("lineAnswers").withIndex("by_project", q => q.eq("projectId", projectId).eq("removedAt", undefined))
    .take(ANSWER_LIMITS.kept);
  return rows.filter(row => row.inApp).sort((a, b) => a.number - b.number);
}

async function shownOne(ctx: Reader, actor: Customer, id: string) {
  const answerId = ctx.db.normalizeId("lineAnswers", id), answer = answerId && await ctx.db.get(answerId);
  return answer && answer.inApp && answer.removedAt === undefined && await findUsableProject(ctx, actor, answer.projectId) ? answer : null;
}

/**
 * The page of an answer, when this customer may see it now: a page anyone with the link may open, or one of
 * a Ticket the customer can read. A taken back, priced, restricted or archived one is not shown.
 */
async function pageFor(ctx: Reader, actor: Customer, answer: Answer) {
  // No page opens in the app without legacy access.
  if (!answer.pageId || !await hasLegacyAccess(ctx) || (await answerPage(ctx, answer.projectId, answer.pageId)).why) return null;
  const page = (await ctx.db.get(answer.pageId))!;
  if (page.audience === undefined) return page;
  return pageVisible(page, "customer") && await readableTicket(ctx, actor, page.ticketId) ? page : null;
}

/** Everything Guides lists, whole, so that its search field needs no server. */
export const list = customerQuery({
  name: "guides:list", args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }) => (await shown(ctx, ctx.actor, projectId)).map(answer => ({ id: answer._id, ...wordings(answer) })),
});

/** The answers that fit a new issue so far. The words are only compared, and saved nowhere. */
export const fitting = customerQuery({
  name: "guides:fitting", args: { projectId: v.id("projects"), text: v.string() },
  handler: async (ctx, { projectId, text }) => fittingAnswers(text.slice(0, TYPED), await shown(ctx, ctx.actor, projectId))
    .slice(0, SHOWN_ANSWERS).map(answer => ({ id: answer._id, ...wordings(answer) })),
});

/** One answer that is open, as it is now. Null once it is no longer shown. */
export const read = customerQuery({
  name: "guides:read", args: { id: v.string() },
  handler: async (ctx, { id }) => {
    const answer = await shownOne(ctx, ctx.actor, id);
    if (!answer) return null;
    const page = await pageFor(ctx, ctx.actor, answer);
    return { id: answer._id, ...wordings(answer), ...(page ? { page: { id: page._id, version: page.publishedAt ?? page.createdAt } } : {}) };
  },
});

/** An address for the answer's page, to show inside the answer. */
export const openPage = customerMutation({
  name: "guides:openPage", args: { id: v.string() },
  handler: async (ctx, { id }) => {
    const answer = await shownOne(ctx, ctx.actor, id), page = answer && await pageFor(ctx, ctx.actor, answer);
    if (!page) return null;
    const url = page.audience === undefined ? await openSharedPage(ctx, page)
      : (await openTicketPage.handler(ctx, { id: page.ticketId, pageId: page._id }))?.url;
    return url ? { url, pageId: page._id } : null;
  },
});

const digestOf = (scope: string, actor: Customer) =>
  sha256Hex(new TextEncoder().encode(`${scope}:${actor.role === "customer" ? actor.customerId : ""}`));

/** True the first time today that this person opens this answer. */
async function firstToday(ctx: MutationCtx, actor: Customer, answerId: Answer["_id"]) {
  const who = await digestOf(answerId, actor), day = bangkokDay(Date.now());
  const row = await ctx.db.query("guideOpens").withIndex("by_answer_who", q => q.eq("answerId", answerId).eq("who", who)).unique();
  if (!row) await ctx.db.insert("guideOpens", { answerId, who, day });
  else if (row.day !== day) await ctx.db.patch(row._id, { day });
  else return false;
  return true;
}

/** How often an answer was opened, and how often somebody said it helped. Staff read only the numbers. */
export const count = customerMutation({
  name: "guides:count", args: { id: v.string(), what: v.union(v.literal("opened"), v.literal("helped")) },
  handler: async (ctx, { id, what }) => {
    const answer = await shownOne(ctx, ctx.actor, id);
    if (!answer || what === "opened" && !await firstToday(ctx, ctx.actor, answer._id)) return;
    const field = what === "opened" ? "appOpened" : "appHelped";
    await ctx.db.patch(answer._id, { [field]: (answer[field] ?? 0) + 1 });
  },
});

/** A search in Guides that found nothing. Its words are counted, without who asked. */
export const missed = customerMutation({
  name: "guides:missed", args: { projectId: v.id("projects"), text: v.string() },
  handler: async (ctx, { projectId, text }) => {
    if (!await findUsableProject(ctx, ctx.actor, projectId)) return;
    const typed = text.slice(0, SEARCHED);
    // An answer may have been added since the screen looked.
    if (searchAnswers(typed, await shown(ctx, ctx.actor, projectId)).length) return;
    const who = await digestOf(projectId, ctx.actor), now = Date.now();
    for (const { key: word, word: typedAs } of wordsToCount(typed).slice(0, MISSED_WORDS)) {
      const row = await ctx.db.query("guideMisses").withIndex("by_project_word", q => q.eq("projectId", projectId).eq("word", word)).unique();
      if (row) {
        const second = !row.shared && row.first !== who;
        await ctx.db.patch(row._id, { count: row.count + 1, lastAt: now, ...(second ? { shared: true, first: undefined } : {}) });
        continue;
      }
      const oldest = await ctx.db.query("guideMisses").withIndex("by_project_last", q => q.eq("projectId", projectId)).take(MISSES_KEPT);
      if (oldest.length === MISSES_KEPT) await ctx.db.delete(oldest[0]._id);
      await ctx.db.insert("guideMisses", { projectId, word, typed: typedAs, first: who, shared: false, count: 1, lastAt: now });
    }
  },
});
