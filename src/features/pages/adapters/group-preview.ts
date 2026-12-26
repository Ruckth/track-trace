import { useMutation, useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";

/** What a LINE chat would read of a shared page, and a way to get its pictures ready. */
export function useGroupPreview(ticketId: Id<"tickets">, pageId: Id<"ticketPages">) {
  return { preview: useQuery(api.chat_pictures.forPage, { ticketId, pageId }), prepare: useMutation(api.chat_pictures.preparePage) };
}
