import { useEffect, useMemo } from "react";
import { usePaginatedQuery } from "./adapters/early-pages";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { staffListReads, type ListSort } from "./list-reads";
import type { TicketStatus } from "@/lib/types";
import { isTicketSearchWithinLimits } from "../../../shared/ticket-contracts";
import type { TicketCondition } from "../../../shared/ticket-queue";

const PAGE = 20;

/**
 * One list from the server. A filtered page may hold few rows, or none, while there are more further down,
 * so it reads on until a screen is filled or the list ends.
 */
function useList(args: ReturnType<ReturnType<typeof staffListReads>["lane"]> | ReturnType<typeof staffListReads>["list"] | undefined, projectId: Id<"projects"> | undefined) {
  const page = usePaginatedQuery(api.tickets.pageStaffTickets, projectId && args ? { projectId, ...args } : "skip", { initialNumItems: PAGE });
  const { status, loadMore } = page;
  const short = page.results.length < PAGE;
  useEffect(() => { if (short && status === "CanLoadMore") loadMore(PAGE); }, [short, status, loadMore]);
  // Nothing to show yet, and not yet certain that there is nothing.
  const looking = status === "LoadingFirstPage" || page.results.length === 0 && (status === "CanLoadMore" || status === "LoadingMore");
  return { ...page, looking };
}

/** Hooks stay in a fixed order. Only the lanes included in the current view subscribe. */
function useStaffLanes(projectId: Id<"projects"> | undefined, reads: ReturnType<typeof staffListReads>) {
  const lane = (status: TicketStatus) => reads.enabledLanes.includes(status) ? reads.lane(status) : undefined;
  return {
    new: useList(lane("new"), projectId),
    acknowledged: useList(lane("acknowledged"), projectId),
    in_progress: useList(lane("in_progress"), projectId),
    waiting: useList(lane("waiting"), projectId),
    done: useList(lane("done"), projectId),
  };
}

/** The staff lists and Board. It lives here, so that customers never download it. */
export function useStaffTickets(projectId: Id<"projects"> | undefined, view: string, filter: string, query: string, options: {
  assignment?: string; customer?: string; rules?: TicketCondition; order?: ListSort;
}) {
  const { assignment, customer, rules } = options, { sort = "queue", reverse } = options.order ?? {};
  const invalidSearch = !isTicketSearchWithinLimits(query);
  const reads = useMemo(() => staffListReads(view, filter, query, { assignment, customer, rules, order: { sort, ...(reverse ? { reverse } : {}) } }),
    [view, filter, query, assignment, customer, rules, sort, reverse]);
  const { status, lifecycle, person, useLanes, visibleStatuses, enabledLanes, showTotals } = reads;
  const listed = view !== "today" || Boolean(query) || filter === "archive";
  const lanes = useStaffLanes(projectId, reads);
  const page = useList(listed && !query && !useLanes ? reads.list : undefined, projectId);
  const matches = useQuery(api.tickets.searchTickets, projectId && query && !invalidSearch ? {
    projectId, lifecycle, search: query, status, person, customer, rules, activeOnly: filter === "active" || undefined,
  } : "skip");
  const pages = !listed || query ? [] : useLanes ? enabledLanes.map(lane => lanes[lane]) : [page];
  const { new: { results: newRows }, acknowledged: { results: acknowledged },
    in_progress: { results: inProgress }, waiting: { results: waiting }, done: { results: done } } = lanes;
  // Pagination returns fresh wrappers even when their results are identical.
  // Keep the merged array stable so opening detail does not re-sort the list.
  const laneRows = useMemo(() => {
    const rows = { new: newRows, acknowledged, in_progress: inProgress, waiting, done };
    return useLanes ? visibleStatuses.flatMap(lane => rows[lane]) : [];
  }, [useLanes, visibleStatuses, newRows, acknowledged, inProgress, waiting, done]);
  const rows = query ? matches?.matches ?? laneRows : useLanes ? laneRows : page.results;
  const loading = listed && (query ? matches === undefined : pages.some(page => page.status === "LoadingFirstPage") || !rows.length && pages.some(page => page.looking));
  // An empty list with nothing narrowing it is either a finished queue or a Project without any Ticket. Only the totals can tell.
  const bare = listed && !loading && !rows.length && !query && !person && !customer && !rules && (filter === "active" || filter === "all");
  const totals = useQuery(api.tickets.laneTotals, projectId && (showTotals || bare || !listed) ? { projectId } : "skip");
  return {
    lanes, enabledLanes, visibleStatuses, totals: showTotals || !listed ? totals : undefined, invalidSearch, items: rows,
    loading: loading || bare && totals === undefined,
    noTickets: (bare || !listed) && totals !== undefined && !Object.values(totals).some(count => count > 0),
    hasMore: pages.some(page => page.status === "CanLoadMore" || page.status === "LoadingMore"),
    loadingMore: pages.some(page => page.status === "LoadingMore"),
    loadMore: () => pages.forEach(page => { if (page.status === "CanLoadMore") page.loadMore(PAGE); }),
    searchHasMore: matches?.hasMore,
  };
}
