import { expect, test } from "vitest";
import { api } from "../../convex/_generated/api";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { limitedFixture, longTickets } from "./long-tickets-fixture";

test("many Tickets are assigned at once while many are open, and each person is counted right", async () => {
  const f = await limitedFixture(), { t, fah, boy, projectId } = f;
  const free = await longTickets(f, 100, 1000);
  await longTickets(f, 100, 1000, () => ({ assigneeStaffId: boy.staffId }));

  await t.mutation(api.tickets.changeMany, { token: fah.session, tickets: free.slice(0, 25).map(id => ({ id, version: 0 })), assignee: boy.staffId });

  const counts = await t.run(async ({ db }) => (await db.query("staffLoad").withIndex("by_project_staff", q => q.eq("projectId", projectId)).collect())
    .map(row => [row.staffId ?? "nobody", row.open]));
  expect(Object.fromEntries(counts)).toEqual({ nobody: 75, [boy.staffId]: 100 });
});

test("one update call assigns as many Tickets while many are open", async () => {
  const f = await limitedFixture(), { t, fah, boy, projectId } = f;
  const free = await longTickets(f, 125, 1000);
  await longTickets(f, 100, 1000, () => ({ assigneeStaffId: boy.staffId }));
  const refs = await t.run(({ db }) => Promise.all(free.slice(0, 25).map(async id => formatTicketNumber((await db.get(id))!.ticketNumber, "POS"))));

  await t.mutation(api.agent.change, { token: fah.session, refs, assignee: "Boy", status: "in_progress" });

  const counts = await t.run(async ({ db }) => (await db.query("staffLoad").withIndex("by_project_staff", q => q.eq("projectId", projectId)).collect())
    .map(row => [row.staffId ?? "nobody", row.open]));
  expect(Object.fromEntries(counts)).toEqual({ nobody: 100, [boy.staffId]: 100 });
});
