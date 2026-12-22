import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import { stepTotal } from "../../shared/ticket-steps";

/**
 * What a staff list and the open Ticket show about its steps. Costs one read, and only
 * for a Ticket that has steps. Customers never learn that a Ticket has any.
 */
export async function stepSummary(ctx: QueryCtx | MutationCtx, row: Doc<"tickets">, role: "staff" | "customer") {
  if (role !== "staff" || !row.hasSteps) return undefined;
  const plan = await ctx.db.query("ticketStepPlans").withIndex("by_ticket", q => q.eq("ticketId", row._id)).unique();
  if (!plan) return undefined;
  const approved = plan.approvedAt !== undefined;
  return { done: plan.counts.done, total: stepTotal(plan.counts), needs: approved ? plan.counts.check + plan.counts.stuck : 0, approved };
}
export type StepSummary = NonNullable<Awaited<ReturnType<typeof stepSummary>>>;
