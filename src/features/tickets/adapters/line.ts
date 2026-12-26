import { useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";

/** The LINE chat that hears this Ticket's news, or null. */
export const useTicketLineChat = (ticketId: Id<"tickets">) => useQuery(api.line_news.forTicket, { ticketId });
