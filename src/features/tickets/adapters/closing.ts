import { useCallback } from "react";
import { useConvex, useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import type { Closing } from "../../../../shared/ticket-closing";

/** The lines saved with a resolved Ticket, or null. With `last`, what an open Ticket was resolved with the time before. */
export const useTicketClosing = (ticketId: Id<"tickets">, last = false): (Closing & { version?: string }) | null | undefined => useQuery(last ? api.closings.lastTime : api.closings.forTicket, { ticketId });

/** Asks once whether a LINE chat hears about this Ticket, at the moment somebody resolves it. */
export function useReadLineChat() {
  const convex = useConvex();
  return useCallback((ticketId: Id<"tickets">) => convex.query(api.line_news.forTicket, { ticketId }), [convex]);
}
