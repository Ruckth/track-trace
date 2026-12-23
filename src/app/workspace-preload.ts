import { APP_PATHS, normalizePathname } from "@/lib/app-routes";

export const loadStaffEntry = () => import("./staff-entry");
export const loadCustomerEntry = () => import("./customer-entry");

/** Code a workspace opens with only at some addresses. */
export type WorkspacePart = "board" | "ticket" | "answer";
type Plan = { workspace: "staff" | "customer"; parts: WorkspacePart[]; when: "now" | "idle" };

const within = (path: string, home: string) => path === home || path.startsWith(`${home}/`);
const SIGN_IN_PATHS = new Set<string>([
  APP_PATHS.staffLogin, APP_PATHS.staffInvite, APP_PATHS.customerLogin, APP_PATHS.customerJoin, APP_PATHS.customerRecover,
]);

/** The address belongs to a workspace, so it is about to need a session and its Projects. */
export function isWorkspacePath(pathname: string) {
  const path = normalizePathname(pathname);
  return (within(path, APP_PATHS.staffHome) || within(path, APP_PATHS.customerHome)) && !SIGN_IN_PATHS.has(path);
}

/**
 * The code an address will need. The address alone says which workspace opens, so
 * its code can download while the session is checked. This only fetches files:
 * the route guards still decide what renders.
 */
export function preloadPlan(pathname: string, search: string, phone: boolean): Plan | null {
  const path = normalizePathname(pathname);
  const customer = within(path, APP_PATHS.customerHome);
  if (!customer && !within(path, APP_PATHS.staffHome)) return null;
  const params = new URLSearchParams(isWorkspacePath(path) ? search : "");
  const parts: WorkspacePart[] = [];
  // The same defaults as StaffWorkspace: phones open the queue, wider screens the board.
  const view = params.get("view") ?? (phone ? "queue" : "board");
  if (!customer && view === "board" && params.get("filter") !== "archive" && !params.has("archived")) parts.push("board");
  if (params.has("ticket")) parts.push(customer && params.has("ask") ? "answer" : "ticket");
  return { workspace: customer ? "customer" : "staff", parts, when: isWorkspacePath(path) ? "now" : "idle" };
}

const isPhone = () => window.matchMedia("(max-width: 639px)").matches;

/**
 * Each workspace fetches its own parts: importing them here would make the bundler
 * split everything they share with the workspace into many tiny files.
 */
function fetchPlan(plan: Plan) {
  const load = plan.workspace === "customer" ? loadCustomerEntry : loadStaffEntry;
  // Best effort: the route loads the same files again and reports a real failure.
  void load().then(entry => entry.preloadParts(plan.parts)).catch(() => undefined);
}

/** Runs before the first render, so a workspace address downloads its code during the session check. */
export function preloadWorkspace({ pathname, search }: Location) {
  const plan = preloadPlan(pathname, search, isPhone());
  if (plan?.when === "now") fetchPlan(plan);
}

/** Runs once a sign-in form is on screen, so on a slow line the form never competes with the workspace. */
export function preloadAfterSignInForm(pathname: string) {
  const plan = preloadPlan(pathname, "", isPhone());
  if (plan?.when !== "idle") return;
  if ("requestIdleCallback" in window) window.requestIdleCallback(() => fetchPlan(plan), { timeout: 5000 });
  else setTimeout(() => fetchPlan(plan), 1500);
}
