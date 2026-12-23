import { useConvex, useMutation, useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";

export function useStaffAskList(ticketId: Id<"tickets">) {
  return useQuery(api.asks.forTicket, { ticketId });
}
export type StaffAsk = NonNullable<ReturnType<typeof useStaffAskList>>[number];

export function useStaffAskActions() {
  const convex = useConvex();
  return {
    saveDraft: useMutation(api.asks.saveDraft),
    deleteDraft: useMutation(api.asks.deleteDraft),
    send: useMutation(api.asks.send),
    sendYesNo: useMutation(api.asks.sendYesNo),
    withdraw: useMutation(api.asks.withdraw),
    undoWithdraw: useMutation(api.asks.undoWithdraw),
    remind: useMutation(api.asks.remind),
    /** Read once: an ask that has gone must not break the screen that asked. */
    get: (id: Id<"customerAsks">) => convex.query(api.asks.get, { id }),
  };
}
