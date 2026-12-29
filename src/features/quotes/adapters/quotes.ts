import { useMutation, useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";

export const useQuote = (ticketId: Id<"tickets">, today: number) => useQuery(api.quotes.forTicket, { ticketId, today });
export type QuoteView = NonNullable<ReturnType<typeof useQuote>>;
export const useWaitingPrices = (on: boolean) => useQuery(api.quotes.waiting, on ? {} : "skip");
export const useIsOwner = () => useQuery(api.identity.viewer, {})?.role === "owner";

export function useQuoteActions() {
  return {
    setKind: useMutation(api.quotes.setKind),
    write: useMutation(api.quotes.write),
    ok: useMutation(api.quotes.ok),
    send: useMutation(api.quotes.send),
    change: useMutation(api.quotes.change),
    goOn: useMutation(api.quotes.goOn),
    undo: useMutation(api.quotes.undo),
  };
}
