import { APP_PATHS, normalizePathname } from "@/lib/app-routes";
import { customerWorkspaceSearch, parseWorkspaceSearch, staffWorkspaceSearch } from "./workspace-search";

/** Code a workspace opens with only at some addresses. */
export type WorkspacePart = "board" | "ticket" | "answer";
export type WorkspacePlan = { workspace: "staff" | "customer"; parts: WorkspacePart[]; when: "now" | "idle" };

const within = (path: string, home: string) => path === home || path.startsWith(`${home}/`);
const SIGN_IN_PATHS = new Set<string>([
  APP_PATHS.staffLogin, APP_PATHS.staffInvite, APP_PATHS.customerLogin, APP_PATHS.customerJoin, APP_PATHS.customerRecover,
]);

export const isCustomerPath = (pathname: string) => within(normalizePathname(pathname), APP_PATHS.customerHome);

/** The address belongs to a workspace, so it is about to need a session and its Projects. */
export function isWorkspacePath(pathname: string) {
  const path = normalizePathname(pathname);
  return (within(path, APP_PATHS.staffHome) || isCustomerPath(path)) && !SIGN_IN_PATHS.has(path);
}

/**
 * The code an address will need. The address alone says which workspace opens, so
 * its code can download while the session is checked. This only fetches files:
 * the route guards still decide what renders.
 */
export function preloadPlan(pathname: string, search: string, phone: boolean): WorkspacePlan | null {
  const path = normalizePathname(pathname);
  const customer = isCustomerPath(path);
  if (!customer && !within(path, APP_PATHS.staffHome)) return null;
  const params = new URLSearchParams(isWorkspacePath(path) ? search : "");
  const parts: WorkspacePart[] = [];
  // The same defaults as StaffWorkspace: phones open the queue, wider screens the board.
  const view = params.get("view") ?? (phone ? "queue" : "board");
  if (!customer && view === "board" && params.get("filter") !== "archive" && !params.has("archived")) parts.push("board");
  if (params.has("ticket")) parts.push(customer && params.has("ask") ? "answer" : "ticket");
  return { workspace: customer ? "customer" : "staff", parts, when: isWorkspacePath(path) ? "now" : "idle" };
}

/** The Ticket an address opens, read with the workspace's own rules. Without a Project key the workspace chooses one first. */
export function linkedTicket(pathname: string, search: string): { project: string; ticket: string } | null {
  if (!isWorkspacePath(pathname)) return null;
  const read = isCustomerPath(pathname) ? customerWorkspaceSearch : staffWorkspaceSearch;
  const { project, ticket } = read(parseWorkspaceSearch(search));
  return project && ticket ? { project, ticket } : null;
}

export const isPhone = () => window.matchMedia("(max-width: 639px)").matches;
