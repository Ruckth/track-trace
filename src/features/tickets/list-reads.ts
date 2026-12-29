import type { Id } from "@convex/_generated/dataModel";
import { workspaceStatuses, workspaceList } from "@/app/workspace-search";
import { defaultStaffView, isCustomerPath, isWorkspacePath, workspaceAddress } from "@/app/workspace-plan";
import { pickProject } from "@/lib/projects";
import type { TicketAssignmentFilter } from "../../../shared/ticket-routing";

/** What a staff list asks the server for. */
export function staffListReads(view: string, filter: string, query: string, assignmentFilter?: TicketAssignmentFilter, customer?: string) {
  const archived = filter === "archive";
  const status = workspaceStatuses.find(value => value === filter);
  // Active work spans four workflow states. Separate indexed lanes avoid
  // scanning page after page of resolved Tickets to find actionable work.
  const useLanes = !query && !archived && (view === "board" || filter === "active");
  const visibleStatuses = workspaceStatuses.filter(lane => status ? lane === status : filter !== "active" || lane !== "done");
  return {
    status, useLanes, visibleStatuses, enabledLanes: useLanes ? visibleStatuses : [],
    lifecycle: archived ? "archived" as const : "active" as const,
    showTotals: view === "board" && !query && !archived && !assignmentFilter && !customer,
  };
}

export type CustomerQueueGroup = "active" | "waiting" | "done";

export function customerQueuePageArgs(
  projectId: Id<"projects"> | undefined,
  group: CustomerQueueGroup,
  enabled = true,
) {
  if (!projectId || !enabled) return "skip" as const;
  return { projectId, lifecycle: "active" as const, customerGroup: group };
}

const CUSTOMER_GROUPS = ["waiting", "active", "done"] as const;

/**
 * What a workspace asks for first at an address, in the order it is needed. The
 * first script asks before the workspace has arrived, so this follows the same
 * rules as the workspace: a difference would only waste the early answer.
 */
export function firstReads(pathname: string, search: string, phone: boolean, projects: { _id: Id<"projects">; key: string }[]) {
  if (!isWorkspacePath(pathname)) return null;
  const address = workspaceAddress(pathname, search);
  const requested = new URLSearchParams(search).get("project")?.trim().toUpperCase();
  const project = pickProject(projects, requested ?? null);
  if (!project) return null;
  const projectId = project._id;
  // A Ticket belongs to the Project its link names. The workspace drops it when it has to open another one.
  const ticket = address.ticket && (!requested || requested === project.key) ? { projectId, ticket: address.ticket } : null;
  if (isCustomerPath(pathname)) {
    return { projectId, ticket, ask: ticket ? address.ask : undefined, showTotals: false, lists: CUSTOMER_GROUPS.map(group => customerQueuePageArgs(projectId, group)).filter(args => args !== "skip") };
  }
  const { listView, filter } = workspaceList("staff", address, defaultStaffView(phone));
  const { lifecycle, status, useLanes, enabledLanes, showTotals } = staffListReads(listView, filter, address.q ?? "", address.assignment, address.customer);
  const assignmentFilter = lifecycle === "archived" ? undefined : address.assignment;
  const statuses = address.q ? [] : useLanes ? enabledLanes : [status];
  return { projectId, ticket, ask: undefined, showTotals, lists: statuses.map(status => ({ projectId, lifecycle, status, assignmentFilter, customer: address.customer })) };
}
