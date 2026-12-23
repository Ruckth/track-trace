import { APP_PATHS, normalizePathname } from "@/lib/app-routes";
import { customerWorkspaceSearch, parseWorkspaceSearch, staffWorkspaceSearch, workspaceList, type ListView } from "./workspace-search";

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

/** A workspace address, read with the workspace's own rules. */
export function workspaceAddress(pathname: string, search: string) {
  return (isCustomerPath(pathname) ? customerWorkspaceSearch : staffWorkspaceSearch)(parseWorkspaceSearch(search));
}

/** Phones open the queue, wider screens the board. */
export const defaultStaffView = (phone: boolean): ListView => phone ? "queue" : "board";

/**
 * The code an address will need. The address alone says which workspace opens, so
 * its code can download while the session is checked. This only fetches files:
 * the route guards still decide what renders.
 */
export function preloadPlan(pathname: string, search: string, phone: boolean): WorkspacePlan | null {
  const path = normalizePathname(pathname);
  const customer = isCustomerPath(path);
  if (!customer && !within(path, APP_PATHS.staffHome)) return null;
  const address = workspaceAddress(path, isWorkspacePath(path) ? search : "");
  const parts: WorkspacePart[] = [];
  const { listView, filter } = workspaceList("staff", address, defaultStaffView(phone));
  if (!customer && listView === "board" && filter !== "archive") parts.push("board");
  if (address.ticket) parts.push(address.ask ? "answer" : "ticket");
  return { workspace: customer ? "customer" : "staff", parts, when: isWorkspacePath(path) ? "now" : "idle" };
}

export const isPhone = () => window.matchMedia("(max-width: 639px)").matches;
