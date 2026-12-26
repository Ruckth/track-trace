/**
 * What the AI may read to draft a Ticket's closing lines: what staff and the customer both already
 * see of it, the names of finished steps and the page about the result. No staff-only note or page,
 * no price, and nothing of a Restricted Ticket. See docs/line-bots.md.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { namesMoney } from "../../shared/line-messages";
import type { Closing } from "../../shared/ticket-closing";
import { asksAboutPrice } from "./line_compose";
import { groupLanguage } from "./line_news";

const MESSAGES = 30, MESSAGE_CHARS = 600, TEXT_CHARS = 2_000, STEPS = 40;
/** Drafts of a Ticket kept to recognise. More than staff ask for before they close it. */
const KEPT = 5;

export const draftable = (ticket: Doc<"tickets">) => ticket.lifecycle === "active" && ticket.routingClassification?.restricted !== true;

/** Lines that name a price stay out. */
export const plain = (text: string, limit = TEXT_CHARS) => Array.from(text.split(/\n+/).filter(line => !namesMoney(line)).join("\n").trim()).slice(0, limit).join("");

export async function draftFacts(ctx: MutationCtx, ticket: Doc<"tickets">) {
  const messages: { from: "customer" | "team"; text: string }[] = [];
  const latest = await ctx.db.query("ticketMessages").withIndex("by_ticket", q => q.eq("ticketId", ticket._id)).order("desc").take(MESSAGES);
  for (const message of latest.reverse()) {
    const ask = message.askId && await ctx.db.get(message.askId);
    if (ask && await asksAboutPrice(ctx, ask)) continue;
    const text = plain(message.body, MESSAGE_CHARS);
    if (text) messages.push({ from: message.role === "customer" ? "customer" : "team", text });
  }
  const parts = await ctx.db.query("ticketParts").withIndex("by_ticket", q => q.eq("ticketId", ticket._id)).take(STEPS);
  const plan = parts.length ? await ctx.db.query("ticketStepPlans").withIndex("by_ticket", q => q.eq("ticketId", ticket._id)).unique() : null;
  const named = new Map(plan?.kinds.flatMap(kind => kind.steps.map(step => [`${kind.key}.${step.key}`, step.name] as const)));
  const steps = parts.flatMap(part => part.steps.filter(step => step.state === "done")
    .map(step => plain(`${part.name}: ${named.get(`${part.kind}.${step.key}`) ?? step.key}`, 200))).filter(Boolean).slice(0, STEPS);
  const title = plain(ticket.title), description = plain(ticket.description);
  // What the group reads, else what the customer writes in.
  const theirs = [ticket.title, ticket.description, ...messages.filter(message => message.from === "customer").map(message => message.text)].join(" ");
  const language: "th" | "en" = await groupLanguage(ctx, ticket) ?? (/[\u0E00-\u0E7F]/.test(theirs) ? "th" : "en");
  return { language, title, description, messages, steps };
}

/** The page about the finished work that the customer can open. Never one with a price or one only staff see. */
export async function resultPage(ctx: QueryCtx | MutationCtx, ticket: Doc<"tickets">) {
  const found = await Promise.all((["customer", undefined] as const).map(audience => ctx.db.query("ticketPages")
    .withIndex("by_ticket_kind", q => q.eq("ticketId", ticket._id).eq("state", "published").eq("template", "result").eq("audience", audience))
    .order("desc").first()));
  const page = found.filter(page => page !== null).sort((a, b) => b.createdAt - a.createdAt)[0];
  return page && !page.priced ? page.folder : undefined;
}

export async function keepDraft(ctx: MutationCtx, ticketId: Id<"tickets">, lines: { problem: string; changed: string; todo: string }) {
  await ctx.db.insert("lineClosingDrafts", { ticketId, ...lines, createdAt: Date.now() });
  const kept = await ctx.db.query("lineClosingDrafts").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).order("desc").take(KEPT + 1);
  for (const old of kept.slice(KEPT)) await ctx.db.delete(old._id);
}

/** Whether these lines are a draft exactly as the AI wrote it. One changed word makes them staff's. */
export async function wasDrafted(ctx: QueryCtx | MutationCtx, ticketId: Id<"tickets">, lines: Closing) {
  const drafts = await ctx.db.query("lineClosingDrafts").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).order("desc").take(KEPT);
  return drafts.some(draft => draft.problem === lines.problem.trim() && draft.changed === lines.changed.trim() && draft.todo === (lines.todo ?? "").trim());
}
