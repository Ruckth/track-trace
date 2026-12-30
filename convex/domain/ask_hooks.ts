/**
 * What a Ticket status change does to its customer questions. `tickets.ts`
 * calls this inside the same mutation, so this module must not import it.
 */

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { ASK_LIMITS, type AskExample } from "../../shared/customer-asks";
import { declined } from "../../shared/request";
import { hasCustomer } from "../authz";
import { priceRule } from "./ask_price";
import { dropUnreadAskAlerts } from "./inbox";
import { currentReply } from "./turn";

type Reader = Pick<QueryCtx, "db">;
export const ASK_EXAMPLE_LIMIT = 120;

export function ticketAsks(ctx: Reader, ticketId: Id<"tickets">) {
  return ctx.db.query("customerAsks").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).take(ASK_LIMITS.asksPerTicket);
}

export async function askQuestions(ctx: Reader, askId: Id<"customerAsks">) {
  return (await ctx.db.query("questionSets").withIndex("by_ask", q => q.eq("askId", askId)).unique())?.questions ?? [];
}

/** The start of an example. Steps ("A → B") are pictured by where they end, so a long row keeps its end. */
function examplePreview(example: AskExample) {
  const characters = Array.from(example.kind === "text" ? example.text : example.body);
  if (characters.length <= ASK_EXAMPLE_LIMIT) return characters.join("");
  const end = example.kind === "text" ? example.text.lastIndexOf("→") : -1;
  return end < 0 ? characters.slice(0, ASK_EXAMPLE_LIMIT).join("")
    : `… → ${Array.from(example.text!.slice(end + 1).trim()).slice(0, ASK_EXAMPLE_LIMIT - 4).join("")}`;
}

/** The Ticket's copy of its open asks, oldest first; undefined when there are none. */
export async function openAskSummaries(ctx: Reader, ticketId: Id<"tickets">): Promise<Doc<"tickets">["openAsks"]> {
  const open = await ctx.db.query("customerAsks").withIndex("by_ticket", q => q.eq("ticketId", ticketId).eq("state", "open"))
    .take(ASK_LIMITS.openPerTicket);
  if (!open.length) return undefined;
  open.sort((a, b) => a.sentAt! - b.sentAt!);
  return await Promise.all(open.map(async ask => {
    const questions = await askQuestions(ctx, ask._id);
    // The case shows the problem, which says more on a card than one of the ways out.
    const example = questions.find(question => question.case)?.case ?? questions.flatMap(question => question.options).find(option => option.example)?.example;
    return {
      id: ask._id, kind: ask.kind, title: ask.title, questionCount: ask.questionCount, sentAt: ask.sentAt!,
      ...(ask.neededBy === undefined ? {} : { neededBy: ask.neededBy }),
      ...(ask.remindedAt === undefined ? {} : { remindedAt: ask.remindedAt }),
      ...(example ? { example: { kind: example.kind, text: examplePreview(example) } } : {}),
      ...(await priceRule(ctx, ask, questions) === "all" ? { amount: true as const } : {}),
    };
  }));
}

type Status = Doc<"tickets">["status"];

/**
 * Locks, withdraws and (on undo) restores asks, and returns the Ticket fields
 * that change with them. `now` is the event's `createdAt`, which is how an undo
 * finds exactly what its source event did.
 */
export async function askStatusHooks(ctx: MutationCtx, input: {
  doc: Doc<"tickets">; before: Status; after: Status; undoneEventId?: Id<"ticketEvents">; now: number;
}): Promise<Partial<Pick<Doc<"tickets">, "openAsks" | "customerCheck" | "latestReply">>> {
  const { doc, before, after, now } = input;
  if (before === after) return {};
  const source = input.undoneEventId ? await ctx.db.get(input.undoneEventId) : null;
  const locks = before === "waiting" || after === "in_progress" || after === "done";
  let asks = await ticketAsks(ctx, doc._id);
  let open = asks.filter(ask => ask.state === "open").length;
  const withdrawn: Id<"customerAsks">[] = [];
  let moved = false;
  for (const ask of asks) {
    let patch: Partial<Doc<"customerAsks">> | undefined;
    if (ask.state === "answered") {
      if (source && ask.lockedAt === source.createdAt) patch = { lockedAt: undefined };
      else if (locks && ask.lockedAt === undefined) patch = { lockedAt: now };
    } else if (ask.state === "open" && after === "done") {
      patch = { state: "withdrawn", withdrawnReason: "resolved", withdrawnAt: now };
      withdrawn.push(ask._id);
    } else if (ask.state === "withdrawn" && source && ask.withdrawnReason === "resolved" && ask.withdrawnAt === source.createdAt
      && open < ASK_LIMITS.openPerTicket) {
      patch = { state: "open", withdrawnReason: undefined, withdrawnAt: undefined };
      open++;
    }
    if (!patch) continue;
    await ctx.db.patch(ask._id, { ...patch, updatedAt: now });
    moved ||= patch.state !== undefined;
  }
  if (moved) asks = await ticketAsks(ctx, doc._id);
  await dropUnreadAskAlerts(ctx, doc._id, withdrawn);
  return {
    ...(moved ? { openAsks: await openAskSummaries(ctx, doc._id) } : {}),
    // An undo puts the check back as it was; any other way into Resolved asks again.
    ...(after === "done" ? { customerCheck: source ? source.before?.customerCheck : hasCustomer(doc) && !declined(doc) ? "asked" as const : undefined }
      : before === "done" ? { customerCheck: undefined } : {}),
    // Undo gives back whose turn it was, and a withdrawn question's wording leaves the preview.
    ...(source || withdrawn.length ? { latestReply: await currentReply(ctx, { _id: doc._id, status: after }, asks, source?._id) } : {}),
  };
}
