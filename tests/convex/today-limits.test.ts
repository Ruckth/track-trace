import { expect, test } from "vitest";
import { api } from "../../convex/_generated/api";
import { addDays, bangkokDay } from "../../shared/planned-day";
import { limitedFixture, longTickets } from "./long-tickets-fixture";

test("Today opens when every group is full of the longest Tickets, and says that there are more", async () => {
  const f = await limitedFixture(), { t, fah, projectId } = f, day = bangkokDay(Date.now());
  await longTickets(f, 100, 10_000, index => ({ latestReply: { role: "customer", at: Date.now() - index, excerpt: "x", awaitingCustomer: false } }));
  await longTickets(f, 100, 10_000, () => ({ plannedFor: day, assigneeStaffId: "someone" }));
  await longTickets(f, 100, 10_000);
  await longTickets(f, 50, 10_000, () => ({ assigneeStaffId: "someone", updatedAt: addDays(day, -10) }));
  await longTickets(f, 50, 10_000, () => ({ status: "done", customerCheck: "asked", doneAt: addDays(day, -10) }));

  const { groups } = await t.query(api.tickets.needsToday, { token: fah.session, projectId, day, team: true });

  expect(groups.map(group => group.id).sort()).toEqual(["check", "due", "nobody", "quiet", "wrote"]);
  expect(groups.every(group => group.more && group.rows.length > 0)).toBe(true);
});

test("Today opens for one person with hundreds of long Tickets", async () => {
  const f = await limitedFixture(), { t, boy, projectId } = f;
  await longTickets(f, 300, 10_000, () => ({ assigneeStaffId: boy.staffId, latestReply: { role: "customer", at: Date.now(), excerpt: "x", awaitingCustomer: false } }));

  const { groups } = await t.query(api.tickets.needsToday, { token: boy.session, projectId, day: bangkokDay(Date.now()) });

  expect(groups.length).toBeGreaterThan(0);
  expect(groups.every(group => group.more)).toBe(true);
});

test("the prices that have waited longest come first, however many wait", async () => {
  const f = await limitedFixture(), { t, fah, boy, projectId } = f, now = Date.now();
  // Newer ones: somebody's and nobody's, more than one group reads.
  await longTickets(f, 60, 100, index => ({ okWaits: now - index, ...(index % 2 ? { assigneeStaffId: boy.staffId } : {}) }));
  // Older ones, each with something else to it: what the customer wrote, a later day.
  const [second] = await longTickets(f, 1, 100, () => ({ okWaits: now - 2_000_000, plannedFor: addDays(bangkokDay(now), 30), assigneeStaffId: boy.staffId }));
  const [first] = await longTickets(f, 1, 100, () => ({ okWaits: now - 3_000_000, latestReply: { role: "customer", at: now, excerpt: "x", awaitingCustomer: false } }));

  const { groups } = await t.query(api.tickets.needsToday, { token: fah.session, projectId, day: bangkokDay(now), team: true });

  const prices = groups.find(group => group.id === "price")!;
  expect(prices.rows.slice(0, 2).map(row => row._id)).toEqual([first, second]);
  expect(prices).toMatchObject({ count: 49, more: true });
});
