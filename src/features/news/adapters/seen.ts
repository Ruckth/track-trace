// Apart from the other news calls: the staff workspace loads those, and only a customer closes news.
import { useMemo } from "react";
import { useMutation } from "convex/react";
import type { OptimisticLocalStore } from "convex/browser";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";

/** The line at the top leaves at the press. Convex puts it back if the server refuses. */
export function showSeen(store: OptimisticLocalStore, { noticeId }: { noticeId: Id<"lineNotices"> }) {
  for (const { args, value } of store.getAllQueries(api.news.mine)) {
    if (value) store.setQuery(api.news.mine, args, value.map(item => item.noticeId === noticeId ? { ...item, fresh: false } : item));
  }
}

export function useSeeNews() {
  const see = useMutation(api.news.seen);
  return useMemo(() => see.withOptimisticUpdate(showSeen), [see]);
}
