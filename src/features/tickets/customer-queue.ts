import type { Id } from "@convex/_generated/dataModel";
import type { TicketSummary } from "../../../shared/ticket-contracts";
import { customerTicketState } from "../../../shared/ticket-state";

export type CustomerQueueGroup = "active" | "waiting" | "done";

export function customerQueuePageArgs(
  projectId: Id<"projects"> | undefined,
  group: CustomerQueueGroup,
  enabled = true,
) {
  if (!projectId || !enabled) return "skip" as const;
  return { projectId, lifecycle: "active" as const, customerGroup: group };
}

type OpenAsk = NonNullable<TicketSummary["openAsks"]>[number];

/** Nearest needed-by day first, then the one that has waited longest. */
export function openAsksInOrder<T extends { neededBy?: number; sentAt: number }>(asks: T[] | undefined): T[] {
  return [...asks ?? []].sort((a, b) => (a.neededBy ?? Infinity) - (b.neededBy ?? Infinity) || a.sentAt - b.sentAt);
}

const activityAt = (row: TicketSummary) => Math.max(row.updatedAt, row.latestReply?.at ?? 0);
const neededBy = (row: TicketSummary) => Math.min(...(row.openAsks ?? []).map(ask => ask.neededBy ?? Infinity), Infinity);
const newestFirst = (a: TicketSummary, b: TicketSummary) => activityAt(b) - activityAt(a) || String(a._id).localeCompare(String(b._id));

/**
 * The home list: what waits for the customer, what waits for the team, and what
 * is fixed. Each issue appears once, whichever group delivered it.
 */
export function homeSections(rows: TicketSummary[]) {
  const unique = [...new Map(rows.map(row => [row._id, row])).values()];
  const inState = (...states: ReturnType<typeof customerTicketState>[]) => unique.filter(row => states.includes(customerTicketState(row)));
  return {
    yourTurn: inState("your_turn").sort((a, b) => {
      const first = neededBy(a), second = neededBy(b);
      return first === second ? newestFirst(a, b) : first - second;
    }),
    working: inState("sent", "working").sort(newestFirst),
    fixed: inState("fixed").sort(newestFirst),
  };
}

/** The next open ask in the Project once one has been answered. */
export function nextAsk(rows: TicketSummary[], currentAskId: string): { ticketId: Id<"tickets">; askId: OpenAsk["id"] } | undefined {
  for (const row of homeSections(rows).yourTurn) {
    const ask = openAsksInOrder(row.openAsks).find(item => item.id !== currentAskId);
    if (ask) return { ticketId: row._id, askId: ask.id };
  }
  return undefined;
}

/** A short list needs no search field. */
export function showSearch(total: number, query: string) { return total >= 10 || query !== ""; }

export type UnreadItem = { ticketId: Id<"tickets">; kind: "status" | "ask" | "reply" | "reminder"; status?: TicketSummary["status"]; date: number };
export type UnreadReason = "newReply" | "newQuestions" | "reminder" | "fixedNews" | "updated";

/** One reason in words per issue: that of its newest unread alert. */
export function unreadReasons(items: UnreadItem[]) {
  const reasons = new Map<Id<"tickets">, UnreadReason>();
  for (const item of [...items].sort((a, b) => b.date - a.date)) {
    if (reasons.has(item.ticketId)) continue;
    reasons.set(item.ticketId, item.kind === "reply" ? "newReply" : item.kind === "ask" ? "newQuestions"
      : item.kind === "reminder" ? "reminder" : item.status === "done" ? "fixedNews" : "updated");
  }
  return reasons;
}

/** Where focus goes when a row leaves a list: the one after it, else the one before. */
export function neighbor<T>(ids: T[], leaving: T): T | undefined {
  const index = ids.indexOf(leaving);
  return index < 0 ? undefined : ids[index + 1] ?? ids[index - 1];
}
