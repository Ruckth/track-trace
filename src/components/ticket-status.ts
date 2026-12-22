import type { Tone } from "@/components/ui/chip";
import type { TicketStatus } from "@/lib/types";

/**
 * Presentation for the five fixed workflow states, shared by the staff board,
 * the ticket dialog, and the customer portal. TicketStatusMark draws them.
 */
export const statuses: Array<{
  value: TicketStatus;
  labelKey: "new" | "acknowledged" | "inProgress" | "waiting" | "done";
  tone: Tone;
}> = [
  { value: "new", labelKey: "new", tone: "sky" },
  { value: "acknowledged", labelKey: "acknowledged", tone: "indigo" },
  { value: "in_progress", labelKey: "inProgress", tone: "amber" },
  { value: "waiting", labelKey: "waiting", tone: "violet" },
  { value: "done", labelKey: "done", tone: "emerald" },
];

export function statusMeta(status: TicketStatus) {
  return statuses.find((item) => item.value === status) ?? statuses[0];
}
