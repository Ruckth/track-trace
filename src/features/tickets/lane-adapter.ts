import type { TicketAssignmentFilter } from "../../../shared/ticket-routing";
import { useMemo } from "react";
import { mergeQueueLanes } from "@/lib/queue-lanes";
import { usePaginatedQuery } from "./adapters/early-pages";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useQuery } from "convex/react";
import { useKindFilter } from "@/features/quotes/kind-filter";
import type { TicketKind } from "../../../shared/request";
import { staffListReads } from "./list-reads";
import type { TicketStatus } from "@/lib/types";
import { isTicketSearchWithinLimits } from "../../../shared/ticket-contracts";

function useLane(projectId: Id<"projects"> | undefined, status: TicketStatus, enabled: boolean, assignmentFilter?: TicketAssignmentFilter, customer?: string, kind?: TicketKind) {
  return usePaginatedQuery(api.tickets.pageTickets, projectId && enabled ? {
    projectId, lifecycle: "active", status, assignmentFilter, customer, kind,
  } : "skip", { initialNumItems: 20 });
}

/** Hooks stay in a fixed order. Only the lanes included in the current view subscribe. */
function useStaffLanes(projectId: Id<"projects"> | undefined, enabled: readonly TicketStatus[], assignmentFilter?: TicketAssignmentFilter, customer?: string, kind?: TicketKind) {
  return {
    new: useLane(projectId, "new", enabled.includes("new"), assignmentFilter, customer, kind),
    acknowledged: useLane(projectId, "acknowledged", enabled.includes("acknowledged"), assignmentFilter, customer, kind),
    in_progress: useLane(projectId, "in_progress", enabled.includes("in_progress"), assignmentFilter, customer, kind),
    waiting: useLane(projectId, "waiting", enabled.includes("waiting"), assignmentFilter, customer, kind),
    done: useLane(projectId, "done", enabled.includes("done"), assignmentFilter, customer, kind),
  };
}

/** The staff list and Board. It lives here, so that customers never download it. */
export function useStaffTickets(projectId: Id<"projects"> | undefined, view: string, filter: string, query: string, assignmentFilter?: TicketAssignmentFilter, customer?: string) {
  const kind = useKindFilter();
  const invalidSearch = !isTicketSearchWithinLimits(query);
  const { status, lifecycle, useLanes, visibleStatuses, enabledLanes, showTotals } = useMemo(
    () => staffListReads(view, filter, query, assignmentFilter, customer), [view, filter, query, assignmentFilter, customer]);
  const lanes = useStaffLanes(projectId, enabledLanes, assignmentFilter, customer, kind);
  const page = usePaginatedQuery(api.tickets.pageTickets, projectId && !query && !useLanes ? {
    projectId, lifecycle, status, assignmentFilter, customer, kind,
  } : "skip", { initialNumItems: 20 });
  const matches = useQuery(api.tickets.searchTickets, projectId && query && !invalidSearch ? {
    projectId, lifecycle, search: query, status, assignmentFilter, customer, kind, activeOnly: filter === "active" || undefined,
  } : "skip");
  const pages = useLanes ? enabledLanes.map(lane => lanes[lane]) : query ? [] : [page];
  const { new: { results: newRows }, acknowledged: { results: acknowledged },
    in_progress: { results: inProgress }, waiting: { results: waiting }, done: { results: done } } = lanes;
  // Pagination returns fresh wrappers even when their results are identical.
  // Keep the merged array stable so opening detail does not re-sort the list.
  const laneRows = useMemo(() => {
    const rows = { new: newRows, acknowledged, in_progress: inProgress, waiting, done };
    return useLanes ? mergeQueueLanes(visibleStatuses.flatMap(lane => rows[lane])) : [];
  }, [useLanes, visibleStatuses, newRows, acknowledged, inProgress, waiting, done]);
  const rows = query ? matches?.matches ?? laneRows : useLanes ? laneRows : page.results;
  const loading = query ? matches === undefined : pages.some(page => page.status === "LoadingFirstPage");
  // An empty list with nothing narrowing it is either a finished queue or a Project without any Ticket. Only the totals can tell.
  const bare = !loading && !rows.length && !query && !assignmentFilter && !customer && !kind && (filter === "active" || filter === "all");
  const totals = useQuery(api.tickets.laneTotals, projectId && (showTotals && !kind || bare) ? { projectId } : "skip");
  return {
    lanes, enabledLanes, visibleStatuses, totals: showTotals && !kind ? totals : undefined, invalidSearch, items: rows,
    loading: loading || bare && totals === undefined,
    noTickets: bare && totals !== undefined && !Object.values(totals).some(count => count > 0),
    hasMore: pages.some(page => page.status === "CanLoadMore" || page.status === "LoadingMore"),
    loadingMore: pages.some(page => page.status === "LoadingMore"),
    loadMore: () => pages.forEach(page => { if (page.status === "CanLoadMore") page.loadMore(20); }),
    searchHasMore: matches?.hasMore,
  };
}
