import { useEffect } from "react";
import { useMutation, useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";

export function useAsk(id: string) {
  return useQuery(api.asks.get, { id });
}

export function useCustomerAskActions() {
  return {
    markSeen: useMutation(api.asks.markSeen),
    answer: useMutation(api.asks.answer),
    retract: useMutation(api.asks.retract),
    confirmFixed: useMutation(api.asks.confirmFixed),
    undoConfirmFixed: useMutation(api.asks.undoConfirmFixed),
  };
}

/** The newest unread item of each issue in this Project. */
export function useUnread(projectId: Id<"projects"> | undefined) {
  return useQuery(api.inbox.unread, projectId ? { projectId } : "skip");
}

/** An open issue is read, including news that arrives while it stays open. */
export function useMarkRead(projectId: Id<"projects"> | undefined, ticketId: Id<"tickets"> | null) {
  const unread = useUnread(projectId);
  const markTicketRead = useMutation(api.inbox.markTicketRead);
  const newest = unread?.find(item => item.ticketId === ticketId)?.date;
  useEffect(() => {
    // A lost mark only leaves the dot; the next opening tries again.
    if (ticketId && newest !== undefined) void markTicketRead({ ticketId }).catch(() => {});
  }, [ticketId, newest, markTicketRead]);
}

export function useStatusPreference(projectId: Id<"projects">) {
  return {
    enabled: useQuery(api.inbox.preference, { projectId }),
    setPreference: useMutation(api.inbox.setPreference),
  };
}
