/** The stored numbers of the team's open Tickets, each compared with a full count of the Tickets. */
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { TransactionMetricsTracker } from "../../node_modules/convex-test/dist/transactionMetrics.js";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { LOAD_COUNT, recountLoad } from "../../convex/domain/staff_load";
import { formatTicketNumber } from "../../shared/ticket-numbers";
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
  return { t, staff, owner: f.owner, staffId, projectId, insert, agrees, assign, status, archive, restore, seen, create };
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

test("a Ticket from before the queue is counted when it gets its place, also when nobody else takes it", async () => {
  const f = await setup();
  const [old, next] = await f.insert(4, f.staffId);
  await f.t.run(async ctx => {
    await ctx.db.patch(old, { queueKey: undefined, todayLane: undefined, quietSince: undefined });
    await recountLoad(ctx, f.projectId, f.staffId);
  });
  await f.status(old, "in_progress");
  await f.agrees("the old one gets its place");
  await f.status(next, "done");
  await f.agrees("another goes");
});

test("the numbers agree with a full count after every one of many mixed changes", async () => {
  const f = await setup(), { t, staff, owner, staffId } = f;
  await f.insert(LOAD_COUNT - 2);
  await f.insert(LOAD_COUNT + 1, staffId);
  let state = 7;
  const pick = (below: number) => { state = (state * 1664525 + 1013904223) % 4294967296; return Math.floor(state / 4294967296 * below); };
  const statuses = ["new", "in_progress", "waiting", "done", "done"] as const;
  const undos: (typeof api.tickets.changeMany["_returnType"])["undo"][] = [];
  const done = new Set<string>();
  for (let step = 0; step < 160; step++) {
    vi.advanceTimersByTime(1_000);
    const rows = await t.run(({ db }) => db.query("tickets").collect());
    const active = rows.filter(row => row.lifecycle === "active"), archived = rows.filter(row => row.lifecycle === "archived");
    const some = [...new Set(Array.from({ length: 1 + pick(10) }, () => active[pick(active.length)]))];
    const tickets = some.map(row => ({ id: row._id, version: row.version })), one = some[0]._id;
    const assignee = pick(2) ? staffId : undefined, status = statuses[pick(statuses.length)];
    const changes = {
      create: () => f.create(),
      assign: () => f.assign(one, assignee),
      archive: () => f.archive(one),
      restore: async () => { if (archived.length) await f.restore(archived[pick(archived.length)]._id); },
      manyPerson: async () => { undos.push((await t.mutation(api.tickets.changeMany, { token: staff, tickets, assignee: assignee ?? null })).undo); },
      manyStatus: async () => { undos.push((await t.mutation(api.tickets.changeMany, { token: staff, tickets, status })).undo); },
      // Refused as a whole when one of the Tickets has changed since.
      undoMany: async () => { const undo = undos.pop(); if (undo) await t.mutation(api.tickets.undoMany, { token: staff, undo }).catch(error => { expect(String(error)).toMatch(/VERSION_CONFLICT|TICKET_UNAVAILABLE/); }); },
      update: async () => {
        const refs = some.filter(row => row.ticketNumber > 0).map(row => formatTicketNumber(row.ticketNumber, "POS"));
        if (refs.length) await t.mutation(api.agent.change, { token: owner, refs, status, assignee: assignee ? "Boy" : "none", ...(pick(3) ? {} : { archived: true }) });
      },
    };
    const names = Object.keys(changes) as (keyof typeof changes)[], name = names[pick(names.length)];
    await changes[name]();
    done.add(name);
    await f.agrees(`${step} ${name}`);
  }
  expect(done.size).toBe(8);
});
