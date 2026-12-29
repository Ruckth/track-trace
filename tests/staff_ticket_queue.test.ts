import assert from "node:assert/strict";
import test from "node:test";
import { planWaits, queueNeighbors, rememberOrder, stableQueue, staffTicketActions } from "../src/lib/staff-ticket-queue";

test("the server's order stays stable under somebody's hands until refreshed", () => {
  const row = (_id: string, urgencyScore?: number, updatedAt = 0) => ({ _id, urgencyScore, updatedAt });
  // The server sends them in the order of the queue; only what was on the screen keeps its place.
  const ordered = stableQueue([row("urgent", 90), row("recent", 40, 1), row("old", 40), row("unscored")], []);
  const original = ordered.map(item => item._id);
  assert.deepEqual(original, ["urgent", "recent", "old", "unscored"]);
  const changed = [row("unscored", 100), row("urgent", 20), row("extra", 65), row("other", 83)];
  assert.deepEqual(stableQueue(changed, original).map(item => item._id), ["urgent", "unscored", "extra", "other"]);
  assert.deepEqual(stableQueue(changed, []).map(item => item._id), ["unscored", "urgent", "extra", "other"]);
});

test("serial review retains neighboring Tickets when the current row leaves the filter", () => {
  assert.deepEqual(queueNeighbors("b", ["a", "d", "new"], ["a", "b", "c", "d"]), { previous: "a", next: "d" });
  assert.deepEqual(queueNeighbors("b", ["a", "b", "c"], []), { previous: "a", next: "c" });
  assert.deepEqual(queueNeighbors("d", ["a", "d", "new"], ["a", "b", "c", "d"]), { previous: "a", next: "new" });
  assert.deepEqual(queueNeighbors("external", ["a"], []), {});
});

test("common status actions resolve in-progress work directly and resume waiting work", () => {
  assert.equal(staffTicketActions.in_progress.status, "done");
  assert.equal(staffTicketActions.waiting.status, "in_progress");
});

test("a row that left keeps its place for Undo and Restore", () => {
  const row = (_id: string) => ({ _id, updatedAt: 0 });
  const first = rememberOrder([], ["a", "b", "c"]);
  assert.equal(rememberOrder(first, ["a", "c"]), first, "a row that leaves changes nothing");
  assert.deepEqual(stableQueue([row("c"), row("b"), row("a")], first).map(item => item._id), ["a", "b", "c"]);
  assert.deepEqual(rememberOrder(first, ["a", "c", "new"]), ["a", "b", "c", "new"]);
});

test("a plan waits until it is approved, unless the Ticket is resolved or the plan is empty", () => {
  const steps = (total: number, approved: boolean) => ({ total, approved }) as Parameters<typeof planWaits>[0]["steps"];
  assert.equal(planWaits({ status: "new", steps: steps(3, false) }), true);
  assert.equal(planWaits({ status: "new", steps: steps(3, true) }), false);
  assert.equal(planWaits({ status: "new", steps: steps(0, false) }), false);
  assert.equal(planWaits({ status: "done", steps: steps(3, false) }), false);
  assert.equal(planWaits({ status: "new", steps: undefined }), false);
});
