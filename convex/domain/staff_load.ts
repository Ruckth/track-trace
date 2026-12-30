/**
 * How many Tickets each person has open, and since when the oldest, kept beside the Tickets so that the team's
 * numbers cost one row a person. A row is counted again from the Tickets whenever one of them opens, closes or
 * changes hands, so it cannot drift; the backfill does the same for Tickets from before.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { OPEN_STATUSES } from "../../shared/ticket-status-words";

/** The most counted for one person; a row holding it reads as "99+". */
export const LOAD_COUNT = 100;

/** Counts one person's open Tickets of a Project again. An undefined `staffId` is nobody's. */
export async function recountLoad(ctx: MutationCtx, projectId: Id<"projects">, staffId: string | undefined) {
  const open = (await ctx.db.query("tickets").withIndex("by_project_assignee_queue", q =>
    q.eq("projectId", projectId).eq("lifecycle", "active").eq("assigneeStaffId", staffId).gt("queueKey", 0)).take(LOAD_COUNT)).length;
  // Numbers rise with age, so the first of each status is the oldest one there.
  let oldest: number | undefined;
  for (const status of OPEN_STATUSES) {
    const first = await ctx.db.query("tickets").withIndex("by_project_assignee_lane", q =>
      q.eq("projectId", projectId).eq("lifecycle", "active").eq("assigneeStaffId", staffId).eq("status", status)).first();
    if (first) oldest = Math.min(oldest ?? first.createdAt, first.createdAt);
  }
  const row = await ctx.db.query("staffLoad").withIndex("by_project_staff", q => q.eq("projectId", projectId).eq("staffId", staffId)).unique();
  if (!open) { if (row) await ctx.db.delete(row._id); return; }
  if (!row) await ctx.db.insert("staffLoad", { projectId, staffId, open, oldest });
  else if (row.open !== open || row.oldest !== oldest) await ctx.db.patch(row._id, { open, oldest });
}

/** Whose open Ticket this is; false when it is nobody's to count. */
const holder = (row: Doc<"tickets">) => row.lifecycle === "active" && row.status !== "done" && { staffId: row.assigneeStaffId };

type Later = Map<string, Parameters<typeof recountLoad>>;
const later = new WeakMap<MutationCtx, Later>();

/**
 * For a mutation that changes many Tickets: each person is counted once, after the last change, not once a
 * Ticket. A count reads up to a hundred whole Tickets, and one transaction reads 16 MiB.
 */
export async function countLoadOnce<T>(ctx: MutationCtx, changes: () => Promise<T>) {
  const holders: Later = new Map();
  later.set(ctx, holders);
  try {
    const result = await changes();
    for (const holder of holders.values()) await recountLoad(...holder);
    return result;
  } finally {
    later.delete(ctx);
  }
}

/** Called after the Ticket is written, with how it was and how it is. */
export async function countLoad(ctx: MutationCtx, before: Doc<"tickets"> | null, after: Doc<"tickets">) {
  const from = before ? holder(before) : false, to = holder(after);
  if (from && to && from.staffId === to.staffId || !from && !to) return;
  const holders = later.get(ctx);
  for (const side of [from, to]) {
    if (!side) continue;
    if (holders) holders.set(`${after.projectId}/${side.staffId ?? ""}`, [ctx, after.projectId, side.staffId]);
    else await recountLoad(ctx, after.projectId, side.staffId);
  }
}
