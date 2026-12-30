import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalJobMutation } from "./functions";
import { queueKey, todayKeys } from "../shared/ticket-queue";
import { lastClose } from "./domain/closings";
import { recountLoad } from "./domain/staff_load";

/**
 * Gives Tickets from before the staff queue their place in it, a page at a time, and calls itself until the
 * last one. A resolved Ticket that still waits for the customer's check also gets the day it was resolved,
 * for Today. Safe to run again.
 */
export const backfill = internalJobMutation({
  name: "ticket_queue:backfill",
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  handler: async (ctx, args): Promise<{ filled: number; isDone: boolean }> => {
    const page = await ctx.db.query("tickets").paginate({ cursor: args.cursor ?? null, numItems: 100, maximumBytesRead: 2 * 1024 * 1024 });
    let filled = 0;
    // Each person of the page is counted once, after their Tickets have their places, in a transaction of
    // their own: several counts beside a page of Tickets are more than one may read.
    const holders = new Map<string, { projectId: Id<"projects">; staffId?: string }>();
    for (const row of page.page) {
      if (row.lifecycle === "active" && row.status !== "done") holders.set(`${row.projectId}/${row.assigneeStaffId ?? ""}`, { projectId: row.projectId, staffId: row.assigneeStaffId });
      const key = queueKey(row), today = todayKeys(row);
      // Read from its history, as `businesses:backfill` does, so it does not matter which of them gets there first.
      const doneAt = row.doneAt === undefined && row.status === "done" && row.customerCheck === "asked" ? (await lastClose(ctx, row._id))?.at ?? row.updatedAt : undefined;
      if (row.queueKey === key && row.todayLane === today.todayLane && row.quietSince === today.quietSince && doneAt === undefined) continue;
      await ctx.db.patch(row._id, { queueKey: key, ...today, ...(doneAt === undefined ? {} : { doneAt }) });
      filled++;
    }
    for (const holder of holders.values()) await ctx.scheduler.runAfter(0, internal.ticket_queue.recount, holder);
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.ticket_queue.backfill, { cursor: page.continueCursor });
    return { filled, isDone: page.isDone };
  },
});

export const recount = internalJobMutation({
  name: "ticket_queue:recount", args: { projectId: v.id("projects"), staffId: v.optional(v.string()) },
  handler: async (ctx, { projectId, staffId }) => await recountLoad(ctx, projectId, staffId),
});
