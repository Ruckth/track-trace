import type { TicketStatus } from "@/lib/types";

/** The workflow, in order. A ticket only ever moves forward through it. */
export const STATUS_ORDER: TicketStatus[] = ["new", "acknowledged", "in_progress", "waiting", "done"];

/**
 * How far a ticket has travelled through the workflow, for the card's progress
 * bar: the step it is on (1-based) and the share of the way to `done`.
 *
 * The percentage counts the moves that have happened, not the steps reached, so
 * a brand new ticket reads 0% and only `done` reads 100%. An unrecognised status
 * is treated as the first step, matching `statusMeta`.
 */
export function ticketProgress(status: TicketStatus) {
  const total = STATUS_ORDER.length;
  const index = Math.max(STATUS_ORDER.indexOf(status), 0);
  return { step: index + 1, total, percent: Math.round((index / (total - 1)) * 100) };
}
