import type { TicketAssignmentFilter } from "../../../shared/ticket-routing";
import { usePaginatedQuery } from "./adapters/early-pages";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import type { TicketStatus } from "@/lib/types";

function useLane(projectId: Id<"projects"> | undefined, status: TicketStatus, enabled: boolean, assignmentFilter?: TicketAssignmentFilter, customer?: string) {
  return usePaginatedQuery(api.tickets.pageTickets, projectId && enabled ? {
    projectId, lifecycle: "active", status, assignmentFilter, customer,
  } : "skip", { initialNumItems: 20 });
}

/** Hooks stay in a fixed order. Only the lanes included in the current view subscribe. */
export function useStaffLanes(projectId: Id<"projects"> | undefined, enabled: readonly TicketStatus[], assignmentFilter?: TicketAssignmentFilter, customer?: string) {
  return {
    new: useLane(projectId, "new", enabled.includes("new"), assignmentFilter, customer),
    acknowledged: useLane(projectId, "acknowledged", enabled.includes("acknowledged"), assignmentFilter, customer),
    in_progress: useLane(projectId, "in_progress", enabled.includes("in_progress"), assignmentFilter, customer),
    waiting: useLane(projectId, "waiting", enabled.includes("waiting"), assignmentFilter, customer),
    done: useLane(projectId, "done", enabled.includes("done"), assignmentFilter, customer),
  };
}
