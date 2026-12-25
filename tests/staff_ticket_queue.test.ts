import assert from "node:assert/strict";
import test from "node:test";
import { mergeQueueLanes } from "../src/lib/queue-lanes";
import { planWaits, queueArrivals, queueNeighbors, rememberOrder, stableQueue, staffTicketActions } from "../src/lib/staff-ticket-queue";

test("urgency ranking applies to the loaded subset and stays stable until refreshed", () => {
  const row = (_id: string, urgencyScore?: number, updatedAt = 0) => ({ _id, urgencyScore, updatedAt });
  const ordered = stableQueue([row("unscored"), row("old", 40), row("urgent", 90), row("recent", 40, 1)], []);
  const original = ordered.map(item => item._id);
  assert.deepEqual(original, ["urgent", "recent", "old", "unscored"]);
  const changed = [row("unscored", 100), row("urgent", 20), row("extra", 65), row("other", 83)];
  assert.deepEqual(stableQueue(changed, original).map(item => item._id), ["urgent", "unscored", "other", "extra"]);
  assert.deepEqual(stableQueue(changed, []).map(item => item._id), ["unscored", "other", "extra", "urgent"]);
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

test("overlapping reactive pages expose one copy of each Ticket at its latest version", () => {
  const older = { _id: "one", status: "new", version: 1 };
  const newer = { ...older, status: "acknowledged", version: 2 };
  assert.deepEqual(mergeQueueLanes([older, newer, older]), [newer]);
});

test("a row that left keeps its place for Undo and Restore", () => {
  const row = (_id: string) => ({ _id, updatedAt: 0 });
  const first = rememberOrder([], ["a", "b", "c"]);
  assert.equal(rememberOrder(first, ["a", "c"]), first, "a row that leaves changes nothing");
  assert.deepEqual(stableQueue([row("c"), row("b"), row("a")], first).map(item => item._id), ["a", "b", "c"]);
  assert.deepEqual(rememberOrder(first, ["a", "c", "new"]), ["a", "b", "c", "new"]);
});

test("only Tickets made after the last sort are announced, with the highest urgency among them", () => {
  const row = (ticketNumber: number, status: "new" | "acknowledged" = "new", urgencyScore?: number) => ({ ticketNumber, status, urgencyScore });
  assert.deepEqual(queueArrivals([row(9), row(3)], 9), { count: 0, urgency: undefined }, "an older page is not news");
  assert.deepEqual(queueArrivals([row(9), row(10, "new", 40), row(11, "new", 99)], 9), { count: 2, urgency: 99 });
  assert.deepEqual(queueArrivals([row(10, "acknowledged", 99)], 9), { count: 0, urgency: undefined }, "somebody has taken it up");
  assert.deepEqual(queueArrivals([row(10)], 9), { count: 1, urgency: undefined });
});

test("a plan waits until it is approved, unless the Ticket is resolved or the plan is empty", () => {
  const steps = (total: number, approved: boolean) => ({ total, approved }) as Parameters<typeof planWaits>[0]["steps"];
  assert.equal(planWaits({ status: "new", steps: steps(3, false) }), true);
  assert.equal(planWaits({ status: "new", steps: steps(3, true) }), false);
  assert.equal(planWaits({ status: "new", steps: steps(0, false) }), false);
  assert.equal(planWaits({ status: "done", steps: steps(3, false) }), false);
  assert.equal(planWaits({ status: "new", steps: undefined }), false);
});
