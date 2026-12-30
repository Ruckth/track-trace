import { useEffect, useMemo } from "react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useConvex, useMutation, useQuery } from "convex/react";
import { usePaginatedQuery } from "./adapters/early-pages";
import { customerQueuePageArgs, type CustomerQueueGroup } from "./list-reads";
import { useLastSeen } from "@/lib/last-seen";

/** Browser mutation transport. Operations and rendering never construct clients. */
export function useTicketAdapter() {
  return {
    edit: useMutation(api.tickets.editTicket),
    undoEdit: useMutation(api.tickets.undoTicketEdit),
    status: useMutation(api.tickets.updateTicketStatus),
    undoStatus: useMutation(api.tickets.undoTicketStatus),
    urgency: useMutation(api.tickets.updateUrgencyScore),
    undoUrgency: useMutation(api.tickets.undoUrgencyScore),
    planned: useMutation(api.tickets.updatePlannedFor),
    undoPlanned: useMutation(api.tickets.undoPlannedFor),
    archive: useMutation(api.tickets.archiveTicket),
    restore: useMutation(api.tickets.restoreTicket),
    addAnnotation: useMutation(api.annotations.addAnnotation),
    updateAnnotation: useMutation(api.annotations.updateAnnotation),
    undoAnnotation: useMutation(api.annotations.undoAnnotationUpdate),
    removeAnnotation: useMutation(api.annotations.removeAnnotation),
    restoreAnnotation: useMutation(api.annotations.restoreAnnotation),
  };
}

export function useTicketCapabilities() {
  return useQuery(api.pilot_release.ticketCapabilities, {});
}

export function useDraftAdapter() {
  return {
    createTicket: useMutation(api.tickets.createTicket),
    createUploadIntent: useMutation(api.uploads.createUploadIntent),
    cancelUploadIntent: useMutation(api.uploads.cancelUploadIntent),
  };
}

export function useWorkspaceTicket(ticket: string | null, projectId: Id<"projects"> | undefined) {
  return useQuery(api.tickets.getWorkspaceTicket, ticket && projectId ? { ticket, projectId } : "skip");
}

export function useCustomerArchiveAdapter() {
  const convex = useConvex();
  const archive = useMutation(api.tickets.archiveTicket);
  const restore = useMutation(api.tickets.restoreOwnTicket);
  return { archive, restore, read: (id: Id<"tickets">, projectId: Id<"projects">) =>
    convex.query(api.tickets.customerArchiveState, { id, projectId }) };
}

/** What this customer archived themselves and can bring back. */
export function useOwnArchivedTickets(projectId: Id<"projects"> | undefined) {
  return useQuery(api.tickets.ownArchivedTickets, projectId ? { projectId } : "skip");
}

export function useSelectedTicket(id: Id<"tickets"> | null) {
  return useQuery(api.tickets.getTicket, id ? { id } : "skip");
}

export function useTicketActivity(id: Id<"tickets"> | null) {
  const args = id ? { id } : "skip";
  const mediaEnabled = useTicketCapabilities()?.mediaEnabled === true;
  const annotationActivity = usePaginatedQuery(api.annotations.pageAnnotationActivity, mediaEnabled ? args : "skip", { initialNumItems: 30 });
  const ticketActivity = usePaginatedQuery(api.tickets.pageTicketActivity, args, { initialNumItems: 30 });
  return { ticketActivity, annotationActivity, mediaEnabled };
}

/** Enough for the screens a customer sees when coming back. */
const KEPT_ROWS = 20;
/** Everything that waits for the customer is loaded and kept, so it can be sorted by needed-by day. */
const WAITING_BOUND = 100;

export function useCustomerTickets(projectId: Id<"projects"> | undefined, group: CustomerQueueGroup, enabled = true) {
  const page = usePaginatedQuery(api.tickets.pageTickets, customerQueuePageArgs(projectId, group, enabled), { initialNumItems: 20 });
  // A loaded page keeps its end. When every issue on it moves to another group it is empty,
  // though more may follow, so load on until the first issue or the end.
  const scanning = page.results.length === 0
    && (page.status === "CanLoadMore" || page.status === "LoadingMore");
  const { loadMore, status, results } = page;
  const waiting = status === "LoadingFirstPage", more = status !== "Exhausted";
  const unsorted = group === "waiting" && more && results.length < WAITING_BOUND;
  useEffect(() => {
    if ((scanning || unsorted) && status === "CanLoadMore") loadMore(20);
  }, [scanning, unsorted, status, loadMore]);
  const answer = useMemo(() => waiting || scanning || unsorted ? undefined
    : { rows: group === "waiting" ? results : results.slice(0, KEPT_ROWS), more }, [waiting, scanning, unsorted, group, results, more]);
  const last = useLastSeen(projectId && enabled ? `tickets.${projectId}.${group}` : undefined, answer);
  // The rows from before this visit, with nothing more to load until the server has answered.
  // A part of what waits would put another issue first for a moment, so it does not replace the whole.
  if (last && (waiting || (unsorted && last.rows.length > results.length))) {
    return { ...page, results: last.rows, status: last.more ? "LoadingMore" as const : "Exhausted" as const, scanning: false, fromBefore: true };
  }
  return { ...page, scanning, fromBefore: false };
}

/** Every issue of the Project, whatever its state. */
export function useCustomerTicketSearch(projectId: Id<"projects"> | undefined, query: string) {
  return useQuery(api.tickets.searchTickets, projectId && query ? { projectId, lifecycle: "active", search: query } : "skip");
}

export function useTicketTags(enabled = true) {
  return useQuery(api.tickets.listTicketTags, enabled ? {} : "skip");
}

export function useTagAdapter() {
  return { create: useMutation(api.tickets.createTicketTag), assign: useMutation(api.tickets.setTicketTags) };
}
