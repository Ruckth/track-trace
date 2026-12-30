/**
 * How many Tickets each person has open, and since when the oldest, kept beside the Tickets so that the team's
 * numbers cost one row a person. A Ticket that opens, closes or changes hands moves the number in the row and
 * reads no other Ticket. The row is counted again from the Tickets only where it cannot tell the answer itself;
 * the backfill counts Tickets from before.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { OPEN_STATUSES } from "../../shared/ticket-status-words";

/** The most counted for one person; a row holding it reads as "99+". */
export const LOAD_COUNT = 100;

const loadRow = (ctx: MutationCtx, projectId: Id<"projects">, staffId: string | undefined) =>
  ctx.db.query("staffLoad").withIndex("by_project_staff", q => q.eq("projectId", projectId).eq("staffId", staffId)).unique();

/** When the oldest open Ticket of one person was made. */
async function oldestOpen(ctx: MutationCtx, projectId: Id<"projects">, staffId: string | undefined) {
  // Numbers rise with age, so the first of each status is the oldest one there.
  let oldest: number | undefined;
  for (const status of OPEN_STATUSES) {
    const first = await ctx.db.query("tickets").withIndex("by_project_assignee_lane", q =>
      q.eq("projectId", projectId).eq("lifecycle", "active").eq("assigneeStaffId", staffId).eq("status", status)).first();
    if (first) oldest = Math.min(oldest ?? first.createdAt, first.createdAt);
  }
  return oldest;
}

/** Counts one person's open Tickets of a Project again. An undefined `staffId` is nobody's. */
export async function recountLoad(ctx: MutationCtx, projectId: Id<"projects">, staffId: string | undefined) {
  const open = (await ctx.db.query("tickets").withIndex("by_project_assignee_queue", q =>
    q.eq("projectId", projectId).eq("lifecycle", "active").eq("assigneeStaffId", staffId).gt("queueKey", 0)).take(LOAD_COUNT)).length;
  const oldest = await oldestOpen(ctx, projectId, staffId);
  const row = await loadRow(ctx, projectId, staffId);
  if (!open) { if (row) await ctx.db.delete(row._id); return; }
  if (!row) await ctx.db.insert("staffLoad", { projectId, staffId, open, oldest });
  else if (row.open !== open || row.oldest !== oldest) await ctx.db.patch(row._id, { open, oldest });
}

/** What happened to one person's open Tickets: when those that came and went were made. */
type Moves = {
  ctx: MutationCtx; projectId: Id<"projects">; staffId: string | undefined;
  came: number[]; went: number[];
  /** A Ticket without its place in the queue was never counted, so the row cannot just be moved, also when its holder stays. */
  again: boolean;
};

/** Called after the last of the Tickets is written. */
async function moveLoad({ ctx, projectId, staffId, came, went, again }: Moves) {
  const row = await loadRow(ctx, projectId, staffId);
  // A number that stopped at the most counted does not say how many are left once one goes.
  if (again || row?.oldest === undefined || went.length && row.open >= LOAD_COUNT) return await recountLoad(ctx, projectId, staffId);
  const open = Math.min(row.open + came.length - went.length, LOAD_COUNT);
  if (open <= 0) return await recountLoad(ctx, projectId, staffId);
  let oldest = Math.min(row.oldest, ...came);
  if (went.some(createdAt => createdAt <= oldest)) oldest = (await oldestOpen(ctx, projectId, staffId)) ?? oldest;
  if (row.open !== open || row.oldest !== oldest) await ctx.db.patch(row._id, { open, oldest });
}

/** Whose open Ticket this is; false when it is nobody's to count. */
const holder = (row: Doc<"tickets">) => row.lifecycle === "active" && row.status !== "done" && { staffId: row.assigneeStaffId };

const later = new WeakMap<MutationCtx, Map<string, Moves>>();

/**
 * For a mutation that changes many Tickets: the row of each person is written once, after the last change, so
 * that whatever has to be counted again is counted once. A count reads up to a hundred whole Tickets, and one
 * transaction reads 16 MiB.
 */
export async function countLoadOnce<T>(ctx: MutationCtx, changes: () => Promise<T>) {
  const moves = new Map<string, Moves>();
  later.set(ctx, moves);
  try {
    const result = await changes();
    for (const person of moves.values()) await moveLoad(person);
    return result;
  } finally {
    later.delete(ctx);
  }
}

/** Called after the Ticket is written, with how it was and how it is. */
export async function countLoad(ctx: MutationCtx, before: Doc<"tickets"> | null, after: Doc<"tickets">) {
  const from = before ? holder(before) : false, to = holder(after);
  const again = !!from && !((before!.queueKey ?? 0) > 0);
  if (from && to && from.staffId === to.staffId && !again || !from && !to) return;
  const held = later.get(ctx), moves = held ?? new Map<string, Moves>();
  for (const [side, way] of [[from, "went"], [to, "came"]] as const) {
    if (!side) continue;
    const key = `${after.projectId}/${side.staffId ?? ""}`;
    const person = moves.get(key) ?? { ctx, projectId: after.projectId, staffId: side.staffId, came: [], went: [], again: false };
    person[way].push(after.createdAt);
    person.again ||= again;
    moves.set(key, person);
  }
  if (!held) for (const person of moves.values()) await moveLoad(person);
}
