import { isPhone, preloadPlan, type WorkspacePlan } from "./workspace-plan";

export const loadStaffEntry = () => import("./staff-entry");
export const loadCustomerEntry = () => import("./customer-entry");

/**
 * Each workspace fetches its own parts: importing them here would make the bundler
 * split everything they share with the workspace into many tiny files.
 */
function fetchPlan(plan: WorkspacePlan) {
  const load = plan.workspace === "customer" ? loadCustomerEntry : loadStaffEntry;
  // Best effort: the route loads the same files again and reports a real failure.
  void load().then(entry => entry.preloadParts(plan.parts)).catch(() => undefined);
}

/** Runs before the first render, so a workspace address has its code by the time the session is known. */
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
