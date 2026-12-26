import { useAction, useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";

/** The LINE chat that hears this Ticket's news, or null. */
export const useTicketLineChat = (ticketId: Id<"tickets">) => useQuery(api.line_news.forTicket, { ticketId });
/** The Ticket's photos that could go to that chat, and the upload of one copy. */
export const useChatPhotos = (ticketId: Id<"tickets">) => useQuery(api.chat_pictures.photos, { ticketId });
export const useAddChatPhoto = () => useAction(api.chat_pictures.addPhoto);
/** Whether the AI may draft this Ticket's closing lines, and the draft. */
export const useDraftOffered = (ticketId: Id<"tickets">) => useQuery(api.line_drafts.offered, { ticketId });
export const useDraftClosing = () => useAction(api.line_drafts.draft);
