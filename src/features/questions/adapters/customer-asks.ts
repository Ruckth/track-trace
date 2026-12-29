import { useEffect, useState } from "react";
import { useMutation, useQueries, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useLastSeen } from "@/lib/last-seen";
import { usePageVisible } from "@/lib/use-page-visible";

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

/** An issue passed on the way to another one stays unread. */
const READ_MS = 1_000;

/**
 * Reading an open issue. Returns since when its messages were unread when it opened, once the server has said so:
 * an answer from before this visit may be wrong. `seen` tells that the newest one is on the screen now, so what
 * the server knew until then is read. What arrives later, or while another tab is in front, stays unread.
 */
export function useReading({ _id: ticketId, projectId }: { _id: Id<"tickets">; projectId: Id<"projects"> }, seen: boolean) {
  const unread = useQuery(api.inbox.unread, { projectId });
  const markTicketRead = useMutation(api.inbox.markTicketRead);
  const visible = usePageVisible();
  const news = unread?.find(item => item.ticketId === ticketId);
  const [opened, setOpened] = useState<{ newFrom?: number }>();
  if (!opened && unread) setOpened({ newFrom: news?.newFrom });
  const upTo = seen && visible ? news?.date : undefined;
  useEffect(() => {
    // A lost mark only leaves the dot; the next opening tries again.
    if (upTo === undefined) return;
    const timer = setTimeout(() => void markTicketRead({ ticketId, upTo }).catch(() => {}), READ_MS);
    return () => clearTimeout(timer);
  }, [ticketId, upTo, markTicketRead]);
  return opened;
}

export function useStatusPreference(projectId: Id<"projects">) {
  return {
    enabled: useQuery(api.inbox.preference, { projectId }),
    setPreference: useMutation(api.inbox.setPreference),
  };
}
