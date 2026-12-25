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

/** A workflow move can arrive in separate paginated lane subscriptions.
 * Use the latest version while the source and destination pages overlap. */
export function mergeQueueLanes<T extends { _id: string; version: number }>(rows: readonly T[]): T[] {
  const newest = new Map<string, T>();
  for (const row of rows) {
    const existing = newest.get(row._id);
    if (!existing || row.version > existing.version) newest.set(row._id, row);
  }
  return [...newest.values()];
}

type QueueEntry = { _id: string; urgencyScore?: number; updatedAt: number };

/** Existing rows keep their positions while staff works. On refresh, or when a
 * bounded page introduces new rows, urgency orders the newly ranked group. */
export function stableQueue<T extends QueueEntry>(rows: readonly T[], previous: readonly string[]): T[] {
  const positions = new Map(previous.map((id, index) => [id, index]));
  return [...rows].sort((a, b) => {
    const aPosition = positions.get(a._id);
    const bPosition = positions.get(b._id);
    if (aPosition !== undefined || bPosition !== undefined) {
      return (aPosition ?? Infinity) - (bPosition ?? Infinity);
    }
    return (b.urgencyScore ?? -1) - (a.urgencyScore ?? -1)
      || b.updatedAt - a.updatedAt
      || a._id.localeCompare(b._id);
  });
}

/** Rows that left keep their place, so Undo and Restore bring them back where they were. Returns the same list when nothing is new. */
export function rememberOrder(previous: readonly string[], shown: readonly string[]): readonly string[] {
  const known = new Set(previous);
  const added = shown.filter(id => !known.has(id));
  return added.length ? [...previous, ...added] : previous;
}

/** Tickets made after the queue was last sorted that nobody has taken up. They wait at the end until the order is
 * refreshed. An older page or a reopened Ticket is not an arrival: its number is lower, or it is no longer new. */
export function queueArrivals<T extends Pick<TicketSummary, "ticketNumber" | "status" | "urgencyScore">>(rows: readonly T[], highest: number) {
  const arrived = rows.filter(row => row.ticketNumber > highest && row.status === "new");
  return { count: arrived.length, urgency: arrived.reduce((most, row) => Math.max(most, row.urgencyScore ?? 0), 0) || undefined };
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
