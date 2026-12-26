import type { Id } from "@convex/_generated/dataModel";
import type { TicketSummary } from "../../../shared/ticket-contracts";
import { homeSections, openAsksInOrder } from "./customer-queue";

/** The next issue that waits for this customer. A set of questions opens by itself; anything else is answered in the chat. */
export function nextTurn(rows: TicketSummary[], ticketId: Id<"tickets">) {
  const row = homeSections(rows).yourTurn.find(item => item._id !== ticketId);
  if (!row) return undefined;
  const ask = openAsksInOrder(row.openAsks).at(0);
  return { ticketId: row._id, askId: ask?.kind === "questions" ? ask.id : undefined, title: ask?.kind === "yesno" ? ask.title : row.title };
}
