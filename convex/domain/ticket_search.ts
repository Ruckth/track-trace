/** Ticket search: what a row keeps for it and how ranked candidates are read. */
import { getDocumentSize } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { ticketSearchFields } from "../../shared/search-pieces";
import { currentClosing } from "./closings";

/** The Ticket a reference such as POS-0007 names, or null. Whether the caller may read it is theirs to check. */
export function ticketByNumber(ctx: Pick<QueryCtx, "db">, { projectKey, ticketNumber }: { projectKey: string; ticketNumber: number }) {
  return ctx.db.query("tickets").withIndex("by_project_ticket", q => q.eq("projectKey", projectKey).eq("ticketNumber", ticketNumber)).unique();
}

/** After a change to the text, or to whether the last closing's lines stand. */
export async function refreshSearch(ctx: MutationCtx, ticketId: Id<"tickets">) {
  const row = (await ctx.db.get(ticketId))!;
  await ctx.db.patch(ticketId, ticketSearchFields(row, await currentClosing(ctx, row)));
}

/** The database returns at most this many rows of one search, and fails when asked for more. */
export const SEARCH_SCAN_ROWS = 1024;
/** A query may read 16 MiB; this leaves room for the rest of the answer. */
export const SEARCH_SCAN_BYTES = 8 * 1024 * 1024;

/** Ranked candidates, best first. `scan.cut` says that rows may be left unread. */
export async function* scanRanked(ranked: AsyncIterable<Doc<"tickets">>, scan: { cut: boolean }, maxBytes = SEARCH_SCAN_BYTES) {
  let rows = 0;
  let bytes = 0;
  for await (const row of ranked) {
    yield row;
    bytes += getDocumentSize(row);
    if (++rows >= SEARCH_SCAN_ROWS || bytes >= maxBytes) {
      scan.cut = true;
      return;
    }
  }
}
