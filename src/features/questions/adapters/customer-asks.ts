import { useEffect } from "react";
import { useMutation, useQueries, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useLastSeen } from "@/lib/last-seen";

export function useAsk(id: string) {
  return useQuery(api.asks.get, { id });
}

/** The questions of an open page. When they cannot be read any more, the page stays as it is. */
export function usePageAsk(id: string | undefined) {
  const { ask } = useQueries(id === undefined ? {} : { ask: { query: api.asks.get, args: { id } } }) as { ask?: FunctionReturnType<typeof api.asks.get> | Error };
  return ask instanceof Error ? undefined : ask;
}

export function useCustomerAskActions() {
  return {
    markSeen: useMutation(api.asks.markSeen),
    answer: useMutation(api.asks.answer),
    confirmFixed: useMutation(api.asks.confirmFixed),
    undoConfirmFixed: useMutation(api.asks.undoConfirmFixed),
  };
}

/** The newest unread item of each issue in this Project. */
export function useUnread(projectId: Id<"projects"> | undefined) {
  return useLastSeen(projectId && `unread.${projectId}`, useQuery(api.inbox.unread, projectId ? { projectId } : "skip"));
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
