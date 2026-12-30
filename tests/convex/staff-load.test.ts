/** The stored numbers of the team's open Tickets, each compared with a full count of the Tickets. */
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { TransactionMetricsTracker } from "../../node_modules/convex-test/dist/transactionMetrics.js";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { LOAD_COUNT, recountLoad } from "../../convex/domain/staff_load";
import { queueKey, todayKeys } from "../../shared/ticket-queue";
import { customersFixture } from "./customers-fixture";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2026, 10, 20, 3));
  vi.stubEnv("MEDIA_CLEANUP_ENABLED", "false");
  vi.stubEnv("LOCAL_FIXTURES_ENABLED", "true");
  vi.stubEnv("CONVEX_CLOUD_URL", "http://127.0.0.1:3212");
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });

async function setup() {
  const f = await customersFixture();
  const { t, staff, staffId, projectId, nok } = f;
  // Below the first number a Ticket is created with, as numbers rise with age.
  let number = -1_000;
  /** Open Tickets written straight in and counted, oldest first. */
  const insert = async (count: number, assigneeStaffId?: string) => await t.run(async ctx => {
    const ids: Id<"tickets">[] = [];
    for (let index = 0; index < count; index++) {
      const ticketNumber = ++number, createdAt = Date.now() - 100_000 + ticketNumber;
      const row = {
        projectId, projectKey: "POS", ticketNumber, title: `Ticket ${ticketNumber}`, description: "", searchText: "",
        status: "new" as const, customerQueueGroup: "active" as const, media: [], annotations: [], version: 0, lifecycle: "active" as const,
        origin: "staff" as const, createdAt, updatedAt: createdAt, ...(assigneeStaffId ? { assigneeStaffId } : {}),
      };
      ids.push(await ctx.db.insert("tickets", { ...row, queueKey: queueKey(row), ...todayKeys(row) }));
    }
    await recountLoad(ctx, projectId, assigneeStaffId);
    return ids;
  });
  const stored = () => t.run(async ({ db }) => (await db.query("staffLoad").collect())
    .map(row => `${row.staffId ?? "nobody"} ${row.open} ${row.oldest}`).sort());
  const counted = () => t.run(async ({ db }) => {
    const open = (await db.query("tickets").collect()).filter(row => row.lifecycle === "active" && row.status !== "done");
    return [...new Set(open.map(row => row.assigneeStaffId))].map(who => {
      const rows = open.filter(row => row.assigneeStaffId === who);
      return `${who ?? "nobody"} ${Math.min(rows.length, LOAD_COUNT)} ${Math.min(...rows.map(row => row.createdAt))}`;
    }).sort();
  });
  const agrees = async (step: string) => expect(await stored(), step).toEqual(await counted());
  const version = async (id: Id<"tickets">) => (await f.ticket(id)).version;
  const assign = async (id: Id<"tickets">, assignee?: string) =>
    await t.mutation(api.ticket_routing.assign, { token: staff, ticketId: id, expectedVersion: await version(id), assignee, held: false });
  const status = async (id: Id<"tickets">, to: "done" | "in_progress") =>
    await t.mutation(api.tickets.updateTicketStatus, { token: staff, id, status: to, expectedVersion: await version(id) });
  const archive = async (id: Id<"tickets">) => await t.mutation(api.tickets.archiveTicket, { token: staff, id, expectedVersion: await version(id) });
  const restore = async (id: Id<"tickets">) => await t.mutation(api.tickets.restoreTicket, { token: staff, id, expectedVersion: await version(id) });
  const seen = async (ids: Id<"tickets">[]) => await Promise.all(ids.map(async id => ({ id, version: await version(id) })));
  const create = () => f.create(nok.token);
  return { t, staff, staffId, insert, agrees, assign, status, archive, restore, seen, create };
}

test("every change keeps the stored numbers right, the oldest one too", async () => {
  const f = await setup();
  const [first, second] = [await f.create(), await f.create()];
  await f.agrees("create");
  vi.advanceTimersByTime(1_000);
  const third = await f.create();
  await f.assign(first, f.staffId);
  await f.agrees("assign the oldest");
  await f.assign(second, f.staffId);
  await f.assign(third, f.staffId);
  await f.agrees("assign the last of nobody's");
  await f.assign(first);
  await f.agrees("unassign");
  await f.status(second, "done");
  await f.agrees("resolve the oldest");
  await f.status(second, "in_progress");
  await f.agrees("reopen");
  await f.archive(second);
  await f.agrees("archive");
  await f.restore(second);
  await f.agrees("restore");
  const { undo } = await f.t.mutation(api.tickets.changeMany, { token: f.staff, tickets: await f.seen([first, second, third]), status: "done" });
  await f.agrees("changeMany resolve");
  await f.t.mutation(api.tickets.undoMany, { token: f.staff, undo });
  await f.agrees("undoMany resolve");
  const moved = await f.t.mutation(api.tickets.changeMany, { token: f.staff, tickets: await f.seen([first, second, third]), assignee: null });
  await f.agrees("changeMany unassign");
  await f.t.mutation(api.tickets.undoMany, { token: f.staff, undo: moved.undo });
  await f.agrees("undoMany unassign");
});

test("the numbers stay right around the most that is counted", async () => {
  const f = await setup();
  const rows = await f.insert(LOAD_COUNT - 1);
  const theirs = await f.insert(LOAD_COUNT + 2, f.staffId);
  await f.create();
  await f.agrees("create up to the most");
  await f.create();
  await f.agrees("create past the most");
  await f.status(rows[0], "done");
  await f.agrees("one of 101 goes");
  await f.status(rows[1], "done");
  await f.agrees("one of 100 goes");
  await f.status(rows[2], "done");
  await f.agrees("one of 99 goes");
  await f.status(rows[1], "in_progress");
  await f.status(rows[2], "in_progress");
  await f.agrees("reopened past the most");
  const { undo } = await f.t.mutation(api.tickets.changeMany, { token: f.staff, tickets: await f.seen(theirs.slice(0, 3)), assignee: null });
  await f.agrees("changeMany from the most");
  await f.t.mutation(api.tickets.undoMany, { token: f.staff, undo });
  await f.agrees("undoMany to the most");
});

test("a new Ticket, and one change below the most, read few Tickets", async () => {
  const f = await setup();
  await f.insert(60);
  const theirs = await f.insert(60, f.staffId);
  const reads = vi.spyOn(TransactionMetricsTracker.prototype, "trackRead");
  await f.create();
  expect(reads.mock.calls.length).toBeLessThan(40);
  reads.mockClear();
  await f.status(theirs[5], "done");
  expect(reads.mock.calls.length).toBeLessThan(40);
  await f.agrees("after both");
});
