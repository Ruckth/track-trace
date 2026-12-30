/** Bounds for ticket text, shared by every writer so limits cannot drift. */
export const MAX_TITLE_LENGTH = 100;
export const MAX_DESCRIPTION_LENGTH = 10_000;
export const MIN_URGENCY_SCORE = 1;
export const MAX_URGENCY_SCORE = 100;

export function validateTicketText(titleInput: string, descriptionInput: string) {
  const title = titleInput.trim();
  const description = descriptionInput.trim();
  if (!title) throw new Error("REQUIRED_TICKET");
  if (title.length > MAX_TITLE_LENGTH) throw new Error("TITLE_TOO_LONG");
  if (description.length > MAX_DESCRIPTION_LENGTH) throw new Error("DESCRIPTION_TOO_LONG");
  return { title, description };
}

/**
 * Urgency is staff triage metadata. Missing means the Ticket has not been
 * scored yet; every stored score is a whole number on the shared 1-100 scale.
 */
export function validateUrgencyScore(score: number | undefined) {
  if (score === undefined) return undefined;
  if (!Number.isInteger(score) || score < MIN_URGENCY_SCORE || score > MAX_URGENCY_SCORE) {
    throw new Error("INVALID_URGENCY_SCORE");
  }
  return score;
}

export function requireCurrentVersion(doc: { version: number }, expectedVersion: number) {
  const currentVersion = doc.version;
  if (currentVersion !== expectedVersion) {
    throw new Error("VERSION_CONFLICT");
  }
  return currentVersion;
}

/** The parts of a Ticket that decide whose turn it is. Tickets, rows and details all fit. */
export type CustomerTurn = {
  status: "new" | "acknowledged" | "in_progress" | "waiting" | "done";
  /** `theirs`: only somebody else of the same customer can answer it. */
  openAsks?: readonly unknown[];
  customerCheck?: "asked" | "confirmed";
  latestReply?: { awaitingCustomer: boolean; answeredCustomerRequest?: boolean };
};

/** A written reply is owed: a staff request is waiting, or a Waiting Ticket has nothing else to answer. */
export function expectsPlainAnswer(ticket: CustomerTurn) {
  return ticket.status === "waiting" && (ticket.latestReply?.awaitingCustomer === true
    || (!ticket.latestReply?.answeredCustomerRequest && !ticket.openAsks?.length));
}

/** Whether this reader can answer it. A question about a price waits for the Ticket's own person. */
export const isMine = (ask: unknown) => (ask as { theirs?: string }).theirs === undefined;

export function customerTicketState(ticket: CustomerTurn): "your_turn" | "fixed" | "sent" | "working" {
  if (ticket.openAsks?.some(isMine) || expectsPlainAnswer(ticket) || (ticket.status === "done" && ticket.customerCheck === "asked")) return "your_turn";
  if (ticket.status === "done") return "fixed";
  return ticket.status === "new" ? "sent" : "working";
}

export function ticketCustomerQueueGroup(ticket: CustomerTurn) {
  const state = customerTicketState(ticket);
  return state === "your_turn" ? "waiting" as const : state === "fixed" ? "done" as const : "active" as const;
}
