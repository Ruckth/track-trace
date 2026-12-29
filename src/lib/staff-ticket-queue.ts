import type { TicketSummary } from "../../shared/ticket-contracts";
import type { TicketStatus } from "@/lib/types";

export const staffTicketActions = {
  new: { status: "acknowledged", label: "queueAcknowledge" },
  acknowledged: { status: "in_progress", label: "queueStart" },
  in_progress: { status: "done", label: "queueResolve" },
  waiting: { status: "in_progress", label: "queueResume" },
  done: { status: "in_progress", label: "queueReopen" },
} as const satisfies Record<TicketStatus, { status: TicketStatus; label: string }>;

/** An agent's plan that nobody approved yet. Its "Approve and start" is the one way to begin, so nothing else offers to. */
export const planWaits = ({ steps, status }: Pick<TicketSummary, "steps" | "status">) =>
  Boolean(steps?.total && !steps.approved) && status !== "done";

type QueueEntry = { _id: string };

/** Rows on the screen keep their positions while staff works, and new ones join at the end in the order the
 * server sent them, which is urgency and then waiting longest (shared/ticket-queue.ts). */
export function stableQueue<T extends QueueEntry>(rows: readonly T[], previous: readonly string[]): T[] {
  const positions = new Map(previous.map((id, index) => [id, index]));
  return [...rows].sort((a, b) => {
    const aPosition = positions.get(a._id) ?? Infinity, bPosition = positions.get(b._id) ?? Infinity;
    return aPosition === bPosition ? 0 : aPosition - bPosition;
  });
}

/** Rows that left keep their place, so Undo and Restore bring them back where they were. Returns the same list when nothing is new. */
export function rememberOrder(previous: readonly string[], shown: readonly string[]): readonly string[] {
  const known = new Set(previous);
  const added = shown.filter(id => !known.has(id));
  return added.length ? [...previous, ...added] : previous;
}

/** A move can take a Ticket out of a filtered view. Keep walking the original
 * order, skipping rows no longer available without changing the open detail. */
export function queueNeighbors<Id extends string>(id: Id | null, items: readonly Id[], snapshot: readonly Id[]) {
  if (!id) return {};
  const original = new Set(snapshot);
  const order = original.has(id) ? [...snapshot, ...items.filter(item => !original.has(item))] : items;
  const index = order.indexOf(id);
  if (index < 0) return {};
  const visible = new Set(items);
  return {
    previous: order.slice(0, index).reverse().find(value => visible.has(value)),
    next: order.slice(index + 1).find(value => visible.has(value)),
  };
}
