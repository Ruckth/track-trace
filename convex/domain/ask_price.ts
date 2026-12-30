/**
 * Questions about money. Everybody of a customer may answer the others; about a price only the Ticket's own person
 * decides, and its words stay out of LINE. The rule is in docs/identity.md.
 */
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { AskExample, AskQuestion } from "../../shared/customer-asks";
import { namesMoney } from "../../shared/line-messages";
import { asksToStart } from "../../shared/page-questions";
import { ownsTicket, type LiveActor } from "../authz";
import { isColleague } from "./businesses";

type Ask = Doc<"customerAsks">;
/** `theirs`: somebody else has to answer it, by name. */
export type OpenAsk = NonNullable<Doc<"tickets">["openAsks"]>[number] & { theirs?: string };

/** It belongs to a page with a price, which only the Ticket's customer may see. */
export const onPricedPage = async (ctx: Pick<QueryCtx, "db">, ask: Pick<Ask, "pageId">) =>
  ask.pageId !== undefined && (await ctx.db.get(ask.pageId))?.priced === true;

/** The words of an example, or those under a piece of code. The code itself is no price. */
const textOf = (example: AskExample | undefined) => example?.text ?? "";
/** Somebody wrote an amount in it: in its title, a question or a choice. The parts are read together, as "Which price?" and "4,500". */
export const namesAmount = (title: string, questions: readonly AskQuestion[]) => questions.some(question => namesMoney([
  title, textOf(question.case), question.prompt, ...question.options.flatMap(option => [option.label, option.hint ?? "", textOf(option.example)]),
].join("\n")));

/**
 * What needs the Ticket's own person. "start": only the yes that starts the work of a page with a price, and taking that
 * yes back. "all": any answer, because the question names an amount, or because such a page does not ask to start, and
 * then nobody can tell which of its answers agrees to the price.
 */
export async function priceRule(ctx: Pick<QueryCtx, "db">, ask: Pick<Ask, "pageId" | "title" | "price">, questions: readonly AskQuestion[]): Promise<"start" | "all" | undefined> {
  // A Request's price question: the amount stands beside its words, and a no is a decision as much as a yes.
  if (ask.price) return "all";
  if (await onPricedPage(ctx, ask)) return asksToStart(questions) ? "start" : "all";
  return namesAmount(ask.title, questions) ? "all" : undefined;
}

/** The name of the person who decides about its price. Empty when nobody of the reader's customer can: staff then choose somebody. */
export async function decidesAbout(ctx: Pick<QueryCtx, "db">, reader: LiveActor, ticket: Pick<Doc<"tickets">, "ownerCustomerId" | "projectId">) {
  const { ownerCustomerId, projectId } = ticket, person = ownerCustomerId && await ctx.db.get(ownerCustomerId);
  // Somebody who has moved away, is disabled or has left the Project cannot open it any more.
  return person?.status === "active" && isColleague(reader, person)
    && await ctx.db.query("projectMembers").withIndex("by_project", q => q.eq("projectId", projectId).eq("customerId", person._id)).unique() ? person.displayName : "";
}

/**
 * The open questions as one reader's list shows them. One that only the Ticket's own person answers says to a colleague
 * whom it waits for, so it is not their turn, and it has no buttons for them.
 */
export async function openAsksFor(ctx: Pick<QueryCtx, "db"> & { actor: LiveActor }, row: Doc<"tickets">): Promise<OpenAsk[] | undefined> {
  if (!row.openAsks?.some(ask => ask.amount) || ctx.actor.role === "staff" || ownsTicket(ctx.actor, row)) return row.openAsks;
  const theirs = await decidesAbout(ctx, ctx.actor, row);
  return row.openAsks.map(ask => ask.amount ? { ...ask, kind: "questions" as const, theirs } : ask);
}
