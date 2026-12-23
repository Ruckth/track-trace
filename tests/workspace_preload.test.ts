import assert from "node:assert/strict";
import test from "node:test";
import { isWorkspacePath, linkedTicket, preloadPlan } from "../src/app/workspace-plan";
import { APP_PATHS } from "../src/lib/app-routes";

test("a workspace address fetches its own workspace at once, with only the parts it opens", () => {
  const now = (workspace: string, ...parts: string[]) => ({ workspace, parts, when: "now" });
  assert.deepEqual(preloadPlan("/staff", "?project=POS", false), now("staff", "board"));
  assert.deepEqual(preloadPlan("/staff/", "?view=table", false), now("staff"));
  assert.deepEqual(preloadPlan("/staff", "?archived=true", false), now("staff"));
  assert.deepEqual(preloadPlan("/staff", "?filter=archive", false), now("staff"));
  assert.deepEqual(preloadPlan("/staff/shop", "", false), now("staff", "board"));
  // Phones open the queue unless the link asks for the board.
  assert.deepEqual(preloadPlan("/staff", "", true), now("staff"));
  assert.deepEqual(preloadPlan("/staff", "?view=board&ticket=POS-0001", true), now("staff", "board", "ticket"));
  assert.deepEqual(preloadPlan("/customer", "?view=board", false), now("customer"));
  assert.deepEqual(preloadPlan("/customer", "?ticket=POS-0001", false), now("customer", "ticket"));
  assert.deepEqual(preloadPlan("/customer", "?ticket=POS-0001&ask=k57", true), now("customer", "answer"));
});

test("sign-in pages wait until they are idle and ask for no signed-in data", () => {
  for (const path of [APP_PATHS.staffLogin, APP_PATHS.staffInvite, APP_PATHS.customerLogin, APP_PATHS.customerJoin, APP_PATHS.customerRecover]) {
    const plan = preloadPlan(path, "?ticket=POS-0001", false);
    assert.equal(plan?.when, "idle", path);
    assert.equal(plan?.workspace, path.startsWith("/staff") ? "staff" : "customer");
    assert.equal(plan?.parts.includes("ticket"), false);
    assert.equal(isWorkspacePath(path), false, path);
  }
  assert.equal(isWorkspacePath("/customer/"), true);
  assert.equal(isWorkspacePath(APP_PATHS.staffT3Settings), true);
  for (const path of ["/", "/staffing", "/customers", "/unknown"]) {
    assert.equal(preloadPlan(path, "", false), null);
    assert.equal(isWorkspacePath(path), false);
  }
});

test("only a workspace address that names a Project and a Ticket asks for that Ticket early", () => {
  assert.deepEqual(linkedTicket("/staff", "?project=pos&ticket=POS-0001"), { project: "POS", ticket: "POS-0001" });
  assert.deepEqual(linkedTicket("/customer/", "?project=POS&ticket=v57abc&ask=k57"), { project: "POS", ticket: "v57abc" });
  // The workspace picks the Project first, or refuses the value.
  assert.equal(linkedTicket("/staff", "?ticket=POS-0001"), null);
  assert.equal(linkedTicket("/staff", "?project=POS&ticket=not%20an%20id"), null);
  assert.equal(linkedTicket("/staff/login", "?project=POS&ticket=POS-0001"), null);
  assert.equal(linkedTicket("/", "?project=POS&ticket=POS-0001"), null);
});
