import { afterEach, expect, test, vi } from "vitest";
import { internal } from "../../convex/_generated/api";
import { limitedFixture, longTickets } from "./long-tickets-fixture";

afterEach(() => vi.useRealTimers());

test("the queue backfill reaches the last Ticket when several people have many long ones", async () => {
  vi.useFakeTimers();
  const f = await limitedFixture(), { t, projectId } = f;
  const ids = await longTickets(f, 720, 3000, index => ({ assigneeStaffId: `staff-${index % 6}` }));
  // As they were before there was a queue.
  for (let at = 0; at < ids.length; at += 100) await t.run(async ({ db }) => {
    for (const id of ids.slice(at, at + 100)) await db.patch(id, { queueKey: undefined, todayLane: undefined, quietSince: undefined });
  });

  await t.mutation(internal.ticket_queue.backfill, {});
  await t.finishAllScheduledFunctions(vi.runAllTimers);

  const { left, open } = await t.run(async ({ db }) => ({
    left: await db.query("tickets").withIndex("by_project_queue", q => q.eq("projectId", projectId).eq("lifecycle", "active").eq("queueKey", undefined)).first(),
    open: (await db.query("staffLoad").withIndex("by_project_staff", q => q.eq("projectId", projectId)).collect()).map(row => row.open),
  }));
  expect(left).toBeNull();
  expect(open).toEqual([100, 100, 100, 100, 100, 100]);
});
