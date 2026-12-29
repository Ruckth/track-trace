import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalJobMutation } from "./functions";
import { refreshSearch } from "./domain/ticket_search";

/**
 * Gives Tickets from before the pieces index their search fields, a page at a time,
 * and calls itself until the last one. Safe to run again.
 */
export const backfill = internalJobMutation({
  name: "ticket_search:backfill",
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args): Promise<{ filled: number; isDone: boolean }> => {
    const page = await ctx.db.query("tickets").paginate({ cursor: args.cursor ?? null, numItems: 20, maximumBytesRead: 2 * 1024 * 1024 });
    const missing = page.page.filter(row => row.searchPieces === undefined);
    for (const row of missing) await refreshSearch(ctx, row._id);
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.ticket_search.backfill, { cursor: page.continueCursor });
    return { filled: missing.length, isDone: page.isDone };
  },
});
