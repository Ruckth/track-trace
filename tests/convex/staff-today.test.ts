import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { queueKey } from "../../shared/ticket-queue";
import { addDays, bangkokDay, workdaysBefore } from "../../shared/planned-day";
import { identityTest } from "./identity-harness";
import { modules } from "./modules";

beforeEach(() => {
  vi.stubEnv("LOCAL_FIXTURES_ENABLED", "true");
  vi.stubEnv("CONVEX_CLOUD_URL", "http://127.0.0.1:3212");
});
afterEach(() => vi.unstubAllEnvs());

const today = bangkokDay(Date.now());
const longAgo = workdaysBefore(today, 10);

async function fixture() {
  const t = identityTest(modules);
  const seed = await t.mutation(internal.seed.install, {});
  const staff = seed.sessions[0];
  // A Project of its own, so that the seeded Tickets count nowhere.
  const project = { key: "TST", id: await t.run(ctx => ctx.db.insert("projects", { name: "Today", key: "TST", createdAt: 1, updatedAt: 1 })) };
  const me = (await t.query(api.tickets.staffNames, { token: staff })).find(person => person.me)!;
  let number = 1000;
  /** Rows written straight in, so a test can hold thousands. Each is what `createTicketRecord` would have left. */
  const insert = async (count: number, fields: (index: number) => Partial<Doc<"tickets">> = () => ({})) => await t.run(async ctx => {
    const ids: Id<"tickets">[] = [];
    for (let index = 0; index < count; index++) {
      const ticketNumber = ++number, createdAt = today - 3_600_000 + ticketNumber;
      const row = {
        projectId: project.id, projectKey: project.key, ticketNumber, title: `Ticket ${ticketNumber}`, description: "", searchText: "",
        status: "new" as const, customerQueueGroup: "active" as const, media: [], annotations: [], version: 0, lifecycle: "active" as const,
        origin: "staff" as const, createdAt, updatedAt: createdAt, ...fields(index),
      };
      ids.push(await ctx.db.insert("tickets", { ...row, queueKey: queueKey(row) }));
    }
    return ids;
  });
  const needs = async (person = "team", token = staff) => {
    const answer = await t.query(api.tickets.needsToday, { token, projectId: project.id, person, day: today });
    return { ...answer, counts: Object.fromEntries(answer.groups.map(group => [group.id, group.count])),
      of: (id: string) => answer.groups.find(group => group.id === id)?.rows.map(row => row._id) ?? [] };
  };
  const list = async (args: Record<string, unknown>) => {
    const rows = [];
    let cursor: string | null = null, pages = 0;
    do {
      const page: Awaited<ReturnType<typeof t.query<typeof api.tickets.pageStaffTickets>>> = await t.query(api.tickets.pageStaffTickets, <never>{
        token: staff, projectId: project.id, lifecycle: "active", sort: "queue", paginationOpts: { numItems: 20, cursor }, ...args,
      });
      rows.push(...page.page);
      cursor = page.isDone ? null : page.continueCursor;
      pages++;
    } while (cursor !== null && rows.length < 20);
    return { rows, pages };
  };
  const loadOf = async () => {
    const { team } = await needs();
    return { mine: team!.find(row => row.staffId === me.staffId)!.open, nobody: team!.find(row => !row.staffId)!.open };
  };
  return { t, seed, staff, project, me, insert, needs, list, loadOf };
}

test("a critical Ticket behind 500 newer ones stands first, and a filter finds a match behind 500 others", async () => {
  const f = await fixture();
  const [critical] = await f.insert(1, () => ({ urgencyScore: 95, createdAt: longAgo, updatedAt: longAgo }));
  const tag = await f.t.mutation(api.tickets.createTicketTag, { token: f.staff, name: "printer", color: "blue" });
  const [tagged] = await f.insert(1, () => ({ tagIds: [tag], createdAt: longAgo + 1, updatedAt: longAgo + 1 }));
  await f.insert(520, index => ({ urgencyScore: index % 2 ? 40 : undefined }));
  const queue = await f.list({ open: true });
  expect(queue.rows[0]._id).toBe(critical);
  // More urgent first, then the one that waits longest.
  expect(queue.rows.map(row => row.urgencyScore)).toEqual([95, ...Array(queue.rows.length - 1).fill(40)]);
  expect(queue.rows.slice(1).map(row => row.ticketNumber)).toEqual(queue.rows.slice(1).map(row => row.ticketNumber).sort((a, b) => a - b));
  // Last in the queue's order among those without urgency is the newest; the tagged one is the oldest of them.
  for (const sort of ["queue", "number", "updated"]) {
    const found = await f.list({ open: true, sort, rules: { all: [{ tags: [tag] }] } });
    expect(found.rows.map(row => row._id)).toEqual([tagged]);
    expect(found.pages).toBeLessThanOrEqual(3);
  }
  expect((await f.list({ open: true, rules: { not: { urgency: [1, 100] } }, sort: "number", reverse: true })).rows[0].ticketNumber).toBeLessThan(1100);
  await expect(f.list({ rules: { colour: "red" } })).rejects.toThrow("INVALID_INPUT");
});

test("open, resolved, person and customer each narrow the queue", async () => {
  const f = await fixture();
  const [open] = await f.insert(1);
  const [done] = await f.insert(1, () => ({ status: "done", urgencyScore: 100 }));
  const [mine] = await f.insert(1, () => ({ assigneeStaffId: f.me.staffId }));
  const ids = async (args: Record<string, unknown>) => (await f.list(args)).rows.map(row => row._id);
  expect(await ids({ open: true })).toEqual([open, mine]);
  expect(await ids({})).toEqual([open, mine, done]);
  expect(await ids({ status: "done" })).toEqual([done]);
  expect(await ids({ open: true, person: "mine" })).toEqual([mine]);
  expect(await ids({ open: true, person: "none", sort: "number" })).toEqual([open]);
  expect(await ids({ status: "new", person: f.me.staffId })).toEqual([mine]);
});

test("each Ticket of Today is in the first group it fits", async () => {
  const f = await fixture();
  const theirs = { assigneeStaffId: f.me.staffId };
  const said = (at: number) => ({ role: "customer" as const, at, excerpt: "still broken", awaitingCustomer: false });
  const [wrote] = await f.insert(1, () => ({ latestReply: said(longAgo), plannedFor: today, createdAt: longAgo, updatedAt: longAgo }));
  const [due] = await f.insert(1, () => ({ ...theirs, plannedFor: addDays(today, -4), updatedAt: longAgo }));
  const [nobody] = await f.insert(1, () => ({ updatedAt: longAgo }));
  const [quiet] = await f.insert(1, () => ({ ...theirs, updatedAt: longAgo }));
  const [check] = await f.insert(1, () => ({ ...theirs, status: "done", customerCheck: "asked", doneAt: longAgo, updatedAt: longAgo }));
  // Nothing here needs anybody today.
  await f.insert(1, () => ({ ...theirs, plannedFor: addDays(today, 5), updatedAt: Date.now() }));
  await f.insert(1, () => ({ ...theirs, updatedAt: longAgo, latestReply: { role: "staff", at: Date.now(), excerpt: "on it", awaitingCustomer: false } }));
  await f.insert(1, () => ({ status: "done", latestReply: said(longAgo), updatedAt: longAgo }));
  await f.insert(1, () => ({ ...theirs, status: "done", customerCheck: "asked", doneAt: Date.now() }));
  await f.insert(1, () => ({ lifecycle: "archived", latestReply: said(longAgo), updatedAt: longAgo }));
  const team = await f.needs();
  expect(team.groups.map(group => [group.id, group.rows.map(row => row._id)])).toEqual([
    ["wrote", [wrote]], ["due", [due]], ["nobody", [nobody]], ["quiet", [quiet]], ["check", [check]],
  ]);
  // Not on the intake team: only your own. On it: also what nobody has.
  expect((await f.needs("me")).counts).toEqual({ due: 1, quiet: 1, check: 1 });
  await f.t.run(ctx => ctx.db.insert("projectIntakeStaff", { projectId: f.project.id, staffId: f.me.staffId }));
  expect((await f.needs("me")).counts).toEqual({ wrote: 1, due: 1, nobody: 1, quiet: 1, check: 1 });
  expect((await f.needs("none")).counts).toEqual({ wrote: 1, nobody: 1 });
  expect((await f.needs("me")).team).toBeUndefined();
});

test("the numbers stay right after assign, resolve, undo, archive and restore, also two at once", async () => {
  const f = await fixture();
  const ids = await f.insert(4);
  const ask = () => f.needs().then(found => found.counts.nobody ?? 0);
  const [start, load] = [await ask(), await f.loadOf()];
  const given = await f.t.mutation(api.tickets.changeMany, { token: f.staff, ids: ids.slice(0, 2), assignee: f.me.staffId });
  expect([await ask(), await f.loadOf()]).toEqual([start - 2, { mine: load.mine + 2, nobody: load.nobody - 2 }]);
  await f.t.mutation(api.tickets.undoMany, { token: f.staff, undo: given.undo });
  expect([await ask(), await f.loadOf()]).toEqual([start, load]);
  const resolved = await f.t.mutation(api.tickets.changeMany, { token: f.staff, ids: ids.slice(0, 2), status: "done" });
  expect(await ask()).toBe(start - 2);
  await f.t.mutation(api.tickets.undoMany, { token: f.staff, undo: resolved.undo });
  expect(await ask()).toBe(start);
  const version = async (id: Id<"tickets">) => (await f.t.run(ctx => ctx.db.get(id)))!.version;
  await f.t.mutation(api.tickets.archiveTicket, { token: f.staff, id: ids[0], expectedVersion: await version(ids[0]) });
  expect(await ask()).toBe(start - 1);
  await f.t.mutation(api.tickets.restoreTicket, { token: f.staff, id: ids[0], expectedVersion: await version(ids[0]) });
  expect(await ask()).toBe(start);
  await Promise.all([
    f.t.mutation(api.tickets.changeMany, { token: f.staff, ids: [ids[2]], status: "done" }),
    f.t.mutation(api.tickets.changeMany, { token: f.staff, ids: [ids[3]], assignee: f.me.staffId }),
  ]);
  expect([await ask(), (await f.loadOf()).nobody]).toEqual([start - 2, load.nobody - 2]);
});

test("several Tickets change together or not at all, and Undo takes back exactly that", async () => {
  const f = await fixture();
  const ids = await f.insert(3);
  const rows = () => f.t.run(ctx => Promise.all(ids.map(async id => (await ctx.db.get(id))!)));
  const change = (args: Record<string, unknown>) => f.t.mutation(api.tickets.changeMany, { token: f.staff, ids, ...args });
  await f.t.run(ctx => ctx.db.patch(ids[2], { lifecycle: "archived" }));
  await expect(change({ status: "done" })).rejects.toThrow("TICKET_UNAVAILABLE");
  expect((await rows()).map(row => row.status)).toEqual(["new", "new", "new"]);
  await f.t.run(ctx => ctx.db.patch(ids[2], { lifecycle: "active" }));
  await expect(change({ status: "done", assignee: null })).rejects.toThrow("INVALID_INPUT");

  const tag = await f.t.mutation(api.tickets.createTicketTag, { token: f.staff, name: "till", color: "red" });
  const tagged = await change({ addTag: tag });
  expect((await rows()).map(row => row.tagIds)).toEqual([[tag], [tag], [tag]]);
  await f.t.mutation(api.tickets.undoMany, { token: f.staff, undo: tagged.undo });
  expect((await rows()).map(row => row.tagIds)).toEqual([[], [], []]);

  const resolved = await change({ status: "done", closing: { problem: "Receipts were blank", changed: "New paper setting" } });
  expect((await rows()).map(row => [row.status, row.queueKey! < 0])).toEqual([["done", true], ["done", true], ["done", true]]);
  // Somebody else moved one of them since, so none goes back.
  await f.t.mutation(api.tickets.updateTicketStatus, { token: f.staff, id: ids[1], status: "in_progress", expectedVersion: (await rows())[1].version });
  await expect(f.t.mutation(api.tickets.undoMany, { token: f.staff, undo: resolved.undo })).rejects.toThrow();
  expect((await rows()).map(row => row.status)).toEqual(["done", "in_progress", "done"]);
});

test("customers reach none of it", async () => {
  const f = await fixture();
  const [alice] = f.seed.sessions.slice(1);
  const base = { token: alice, projectId: f.seed.projects[0].id };
  for (const call of [
    () => f.t.query(api.tickets.needsToday, { ...base, person: "me", day: today }),
    () => f.t.query(api.tickets.pageStaffTickets, { ...base, lifecycle: "active", sort: "queue", paginationOpts: { numItems: 1, cursor: null } }),
    () => f.t.query(api.tickets.staffNames, { token: alice }),
    () => f.t.mutation(api.tickets.changeMany, { token: alice, ids: [], status: "done" }),
  ]) await expect(call()).rejects.toMatchObject({ data: { code: "STAFF_ONLY" } });
  await expect(f.t.query(api.tickets.searchTickets, { ...base, lifecycle: "active", search: "printer", person: "none" })).rejects.toThrow("INVALID_INPUT");
});

test("Today and the queue stay right with 10,000 Tickets", { timeout: 180_000 }, async () => {
  const f = await fixture();
  const [critical] = await f.insert(1, () => ({ urgencyScore: 100, createdAt: longAgo, updatedAt: longAgo }));
  for (let batch = 0; batch < 10; batch++) await f.insert(1000, index => index % 4 ? { status: "done" } : { updatedAt: longAgo });
  const found = await f.needs();
  expect(found.of("nobody")[0]).toBe(critical);
  // A number is honest about having stopped counting.
  expect(found.groups.find(group => group.id === "nobody")).toMatchObject({ more: true });
  expect(found.team!.find(row => !row.staffId)).toMatchObject({ open: 200, more: true });
  expect((await f.list({ open: true })).rows[0]._id).toBe(critical);
});

test("./ticket today reads the same groups", async () => {
  const f = await fixture();
  const [given] = await f.insert(1);
  await f.insert(1, () => ({ assigneeStaffId: f.me.staffId, plannedFor: today }));
  const [mine, team] = await Promise.all([false, true].map(all => f.t.query(api.agent.today, { token: f.staff, projectKey: "TST", team: all, day: today })));
  expect(mine.groups.map(group => [group.id, group.count])).toEqual([["due", 1]]);
  expect(team.groups.map(group => [group.id, group.tickets.map(row => row.id)])[1]).toEqual(["nobody", [given]]);
  expect(team.team!.find(row => !row.name)).toMatchObject({ open: 1 });
  await expect(f.t.query(api.agent.today, { token: f.staff, day: today })).rejects.toMatchObject({ data: { code: "PROJECT_REQUIRED" } });
});

test("search takes the list's filters in the functions as they are deployed", async () => {
  // Domain files that import each other spread nothing into their arguments, and only the deployed validator shows it.
  const { searchTickets, pageStaffTickets } = await import("../../convex/tickets");
  for (const registered of [searchTickets, pageStaffTickets]) {
    const fields = Object.keys(JSON.parse((registered as unknown as { exportArgs(): string }).exportArgs()).value);
    expect(fields).toContain("person");
    expect(fields).toContain("rules");
  }
});
