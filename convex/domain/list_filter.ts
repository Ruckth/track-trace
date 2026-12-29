/**
 * The filters the staff lists and search share. A file of its own that imports no operation: both sides
 * spread these arguments while they load, and files that import each other would spread nothing.
 */
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { matchesCondition, type TicketCondition } from "../../shared/ticket-queue";
import { requireRoutingStaff } from "./routing_identity";

export const listFilterArgs = {
  /** "mine", "none" for nobody, or a member of staff. */
  person: v.optional(v.string()),
  /** A `TicketCondition`, which has no validator because it nests. */
  rules: v.optional(v.any()),
};

/** Who the `person` filter means. Null: anyone. An undefined id: nobody. */
export async function personFilter(ctx: QueryCtx & { session: Doc<"sessionAdmissions"> }, person: string | undefined) {
  if (person === undefined) return null;
  if (person === "none") return { id: undefined };
  return { id: person === "mine" ? (await requireRoutingStaff(ctx, ctx.session)).staffId : person };
}

/** What the filters ask of one row beyond its index. */
export function rowFilter(assigned: { id: string | undefined } | null, rules: TicketCondition | undefined) {
  return (row: Doc<"tickets">) => (!assigned || row.assigneeStaffId === assigned.id) && (!rules || matchesCondition(row, rules));
}
