/** The numbers a shared problem keeps. `applyTicketChange` asks for them again, so this module must not import it. */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { SAME_LIMIT } from "../../shared/same";

type Reader = Pick<QueryCtx, "db">;

export const membersOf = (ctx: Reader, sharedId: Id<"sharedProblems">) =>
  ctx.db.query("tickets").withIndex("by_shared", q => q.eq("sharedId", sharedId)).take(SAME_LIMIT * 2);

/** A customer is a business; a Ticket the backfill has not reached counts by its person. */
export const customerKey = (ticket: Pick<Doc<"tickets">, "businessId" | "ownerCustomerId">): string | undefined => ticket.businessId ?? ticket.ownerCustomerId;

export async function recountShared(ctx: MutationCtx, sharedId: Id<"sharedProblems">) {
  const shared = await ctx.db.get(sharedId);
  if (!shared) return;
  const rows = (await membersOf(ctx, sharedId)).filter(row => row.lifecycle === "active");
  const customers = new Set(rows.map(customerKey).filter(key => key !== undefined)).size;
  if (shared.tickets !== rows.length || shared.customers !== customers) await ctx.db.patch(sharedId, { tickets: rows.length, customers });
}

/** A purged Ticket was the last one: nothing is left to share. */
export async function dropEmptyShared(ctx: MutationCtx, sharedId: Id<"sharedProblems">) {
  if ((await membersOf(ctx, sharedId)).length) return;
  for (const send of await ctx.db.query("sharedSends").withIndex("by_shared", q => q.eq("sharedId", sharedId)).take(100)) await ctx.db.delete(send._id);
  if (await ctx.db.get(sharedId)) await ctx.db.delete(sharedId);
}
