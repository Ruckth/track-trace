import { v } from "convex/values";
import { ticketCustomerQueueGroup } from "../shared/ticket-state";
import { internalJobMutation, internalJobQuery } from "./functions";

const BATCH_SIZE = 25;
const MAX_BYTES = 1024 * 1024;

/**
 * Read-only audit before tightening `tickets.customerQueueGroup` in schema.ts.
 * Repeat with the returned cursor until `isDone`; require `missing === 0` and
 * `mismatched === 0` across all pages.
 */
export const audit = internalJobQuery({
  name: "customer_queue_migration:audit",
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, { cursor }) => {
    const { page, isDone, continueCursor } = await ctx.db.query("tickets")
      .paginate({ cursor: cursor ?? null, numItems: BATCH_SIZE, maximumRowsRead: BATCH_SIZE, maximumBytesRead: MAX_BYTES });
    let missing = 0;
    let mismatched = 0;
    for (const ticket of page) {
      const expected = ticketCustomerQueueGroup(ticket);
      if (ticket.customerQueueGroup === undefined) missing++;
      else if (ticket.customerQueueGroup !== expected) mismatched++;
    }
    return { isDone, continueCursor, scanned: page.length, missing, mismatched };
  },
});

/** Backfill missing or mismatched customerQueueGroup values. Repeat with the returned cursor until isDone. */
export const backfill = internalJobMutation({
  name: "customer_queue_migration:backfill",
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, { cursor }) => {
    const { page, isDone, continueCursor } = await ctx.db.query("tickets")
      .paginate({ cursor: cursor ?? null, numItems: BATCH_SIZE, maximumRowsRead: BATCH_SIZE, maximumBytesRead: MAX_BYTES });
    let missing = 0;
    let mismatched = 0;
    for (const ticket of page) {
      const expected = ticketCustomerQueueGroup(ticket);
      if (ticket.customerQueueGroup !== expected) {
        if (ticket.customerQueueGroup === undefined) missing++;
        else mismatched++;
        await ctx.db.patch(ticket._id, { customerQueueGroup: expected });
      }
    }
    return { isDone, continueCursor, scanned: page.length, patched: missing + mismatched, missing, mismatched };
  },
});
