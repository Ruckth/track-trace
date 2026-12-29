import type { Id } from "@convex/_generated/dataModel";
import { workspaceStatuses, workspaceList } from "@/app/workspace-search";
import { defaultStaffView, isCustomerPath, isWorkspacePath, workspaceAddress } from "@/app/workspace-plan";
import { pickProject } from "@/lib/projects";
import type { TicketCondition } from "../../../shared/ticket-queue";
import type { TicketStatus } from "@/lib/types";

export type ListSort = { sort: "queue" | "number" | "updated"; reverse?: boolean };

/** The `person` of the address as the server reads it. */
export const personOf = (assignment: string | undefined) => assignment === "unassigned" ? "none" : assignment;

/**
 * What a staff list asks the server for: one list, or one for each column of the Board. Today asks for its own.
 * The server sorts and filters all Tickets of the Project.
 */
export function staffListReads(view: string, filter: string, query: string, { assignment, customer, rules, order = { sort: "queue" } }: {
  assignment?: string; customer?: string; rules?: TicketCondition; order?: ListSort;
} = {}) {
  const archived = filter === "archive";
  const status = workspaceStatuses.find(value => value === filter);
  const useLanes = !query && !archived && view === "board";
  const visibleStatuses = workspaceStatuses.filter(lane => status ? lane === status : filter !== "active" || lane !== "done");
  const lifecycle = archived ? "archived" as const : "active" as const;
  const person = archived ? undefined : personOf(assignment);
  const list = { lifecycle, customer, person, rules, ...order };
  return {
    status, useLanes, visibleStatuses, enabledLanes: useLanes ? visibleStatuses : [],
    lifecycle, person, list: { ...list, status, ...(filter === "active" ? { open: true } : {}) },
    lane: (status: TicketStatus) => ({ ...list, status }),
    showTotals: view === "board" && !query && !archived && !person && !customer && !rules,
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
    return { projectId, ticket, ask: ticket ? address.ask : undefined, showTotals: false, staffLists: [], lists: CUSTOMER_GROUPS.map(group => customerQueuePageArgs(projectId, group)).filter(args => args !== "skip") };
  }
  const { listView, filter } = workspaceList("staff", address, defaultStaffView(phone));
  const reads = staffListReads(listView, filter, address.q ?? "", { assignment: address.assignment, customer: address.customer,
    order: listView === "queue" ? { sort: "queue" } : { sort: "number" } });
  const lists = address.q || listView === "today" ? [] : reads.useLanes ? reads.enabledLanes.map(reads.lane) : [reads.list];
  return { projectId, ticket, ask: undefined, today: listView === "today" && !address.q && filter === "active", showTotals: reads.showTotals, staffLists: lists.map(list => ({ projectId, ...list })), lists: [] };
}
