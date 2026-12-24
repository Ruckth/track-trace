import { useConvex, useMutation, useQueries, useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";

export function useStaffAskList(ticketId: Id<"tickets">) {
  return useQuery(api.asks.forTicket, { ticketId });
}
export type StaffAsk = NonNullable<ReturnType<typeof useStaffAskList>>[number];

/** How many questions go to the customer when this page is shared; 0 when there are none, or they cannot be read. */
export function usePageQuestions(ticketId: Id<"tickets">, pageId: Id<"ticketPages">, enabled: boolean) {
  const { asks } = useQueries(enabled ? { asks: { query: api.asks.forTicket, args: { ticketId } } } : {}) as { asks?: StaffAsk[] | Error };
  const ask = Array.isArray(asks) ? asks.find(item => item.pageId === pageId) : undefined;
  return ask?.state === "draft" || ask?.state === "withdrawn" ? ask.questionCount : 0;
}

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
