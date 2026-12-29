import { useMutation, useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";

export const useShared = (sharedId: Id<"sharedProblems">) => useQuery(api.same.get, { sharedId });
export type SharedView = NonNullable<ReturnType<typeof useShared>>;
export type SharedTicket = SharedView["tickets"][number];

export const useSameOffers = (ticketId: Id<"tickets">, search: string) => useQuery(api.same.suggest, { ticketId, ...(search ? { search } : {}) });
export type SameOffer = NonNullable<ReturnType<typeof useSameOffers>>[number];

export const useSameHint = (ticketId: Id<"tickets">, on: boolean) => useQuery(api.same.hint, on ? { ticketId } : "skip");

export function useSameActions() {
  return {
    join: useMutation(api.same.join),
    leave: useMutation(api.same.leave),
    rename: useMutation(api.same.rename),
    send: useMutation(api.same.send),
    undo: useMutation(api.same.undo),
    retry: useMutation(api.same.retry),
  };
}
