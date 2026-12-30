import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { queueKey, todayKeys } from "../../shared/ticket-queue";
import { recountLoad } from "../../convex/domain/staff_load";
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
      ids.push(await ctx.db.insert("tickets", { ...row, queueKey: queueKey(row), ...todayKeys(row) }));
    }
    const people = new Set((await Promise.all(ids.map(id => ctx.db.get(id)))).map(row => row!.assigneeStaffId));
    for (const person of people) await recountLoad(ctx, project.id, person);
    return ids;
  });
  const needs = async (who: "me" | "team" = "team", token = staff) => {
    const answer = await t.query(api.tickets.needsToday, { token, projectId: project.id, day: today, team: who === "team" });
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
  /** Tickets as a screen holds them when somebody presses: with the version and the questions it shows. */
  const seen = (ids: Id<"tickets">[]) => t.run(ctx => Promise.all(ids.map(async id => {
    const row = (await ctx.db.get(id))!;
    return { id, version: row.version, asks: row.openAsks?.map(ask => ask.id) ?? [] };
  })));
  const colleague = (await t.query(api.tickets.staffNames, { token: staff })).find(person => !person.me)!;
  return { t, seed, staff, project, me, colleague, insert, needs, list, loadOf, seen };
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
  // On the intake team, or while there is no such team: also what nobody has. Otherwise only your own.
  const intake = async (staffId: string) => await f.t.run(ctx => ctx.db.insert("projectIntakeStaff", { projectId: f.project.id, staffId }));
  const everything = { wrote: 1, due: 1, nobody: 1, quiet: 1, check: 1 };
  expect((await f.needs("me")).counts).toEqual(everything);
  await intake("somebody-else");
  expect((await f.needs("me")).counts).toEqual({ due: 1, quiet: 1, check: 1 });
  await intake(f.me.staffId);
  expect((await f.needs("me")).counts).toEqual(everything);
  expect((await f.needs("me")).team).toBeUndefined();
});

test("a price that waits is the Owner's own group, and a Ticket like any other for the team", async () => {
  const f = await fixture();
  const request = (okWaits: number) => ({ kind: "request" as const, okWaits });
  // Due today, nobody's, and somebody's quiet one; the price of the last has waited longest.
  const [due] = await f.insert(1, () => ({ ...request(3), plannedFor: today, assigneeStaffId: f.me.staffId }));
  const [free] = await f.insert(1, () => ({ ...request(2), updatedAt: longAgo }));
  const [quiet] = await f.insert(1, () => ({ ...request(1), assigneeStaffId: f.me.staffId, updatedAt: longAgo }));
  const shown = async (who: "me" | "team", token = f.staff) => (await f.needs(who, token)).groups.map(group => [group.id, group.rows.map(row => row._id)]);
  expect(await shown("team")).toEqual([["price", [quiet, free, due]]]);
  expect(await shown("me")).toEqual([["price", [quiet, free, due]]]);
  // The same person as staff, not an Owner: no price group, and each stands where any Ticket would.
  await f.t.run(ctx => ctx.db.patch(f.me.staffId as Id<"staff">, { role: "staff" }));
  expect(await shown("team")).toEqual([["due", [due]], ["nobody", [free]], ["quiet", [quiet]]]);
});

test("several at once and ./ticket update do not start a Request that may not start, and name it", async () => {
  const f = await fixture();
  const [plain] = await f.insert(1);
  const [request] = await f.insert(1, () => ({ kind: "request" as const }));
  const row = await f.t.run(ctx => ctx.db.get(request));
  const refusal = { data: { code: "PRICE_NOT_AGREED", ref: `TST-${String(row!.ticketNumber).padStart(4, "0")}` } };
  await expect(f.t.mutation(api.tickets.changeMany, { token: f.staff, tickets: await f.seen([plain, request]), status: "in_progress" })).rejects.toMatchObject(refusal);
  await expect(f.t.mutation(api.agent.change, { token: f.staff, refs: [refusal.data.ref], status: "in_progress" }))
    .rejects.toMatchObject({ data: { code: "PRICE_NOT_AGREED" } });
  expect(await f.t.run(async ctx => [(await ctx.db.get(plain))!.status, (await ctx.db.get(request))!.status])).toEqual(["new", "new"]);
  // Other changes and their Undo pass, and Undo gives back only what was there.
  const changed = await f.t.mutation(api.tickets.changeMany, { token: f.staff, tickets: await f.seen([request]), status: "acknowledged" });
  await f.t.mutation(api.tickets.undoMany, { undo: changed.undo, token: f.staff });
  expect((await f.t.run(ctx => ctx.db.get(request)))!.status).toBe("new");
});

test("the numbers stay right after assign, resolve, undo, archive and restore, also two at once", async () => {
  const f = await fixture();
  const ids = await f.insert(4);
  const ask = () => f.needs().then(found => found.counts.nobody ?? 0);
  const [start, load] = [await ask(), await f.loadOf()];
  const given = await f.t.mutation(api.tickets.changeMany, { token: f.staff, tickets: await f.seen(ids.slice(0, 2)), assignee: f.me.staffId });
  expect([await ask(), await f.loadOf()]).toEqual([start - 2, { mine: load.mine + 2, nobody: load.nobody - 2 }]);
  await f.t.mutation(api.tickets.undoMany, { token: f.staff, undo: given.undo });
  expect([await ask(), await f.loadOf()]).toEqual([start, load]);
  const resolved = await f.t.mutation(api.tickets.changeMany, { token: f.staff, tickets: await f.seen(ids.slice(0, 2)), status: "done" });
  expect(await ask()).toBe(start - 2);
  await f.t.mutation(api.tickets.undoMany, { token: f.staff, undo: resolved.undo });
  expect(await ask()).toBe(start);
  const version = async (id: Id<"tickets">) => (await f.t.run(ctx => ctx.db.get(id)))!.version;
  await f.t.mutation(api.tickets.archiveTicket, { token: f.staff, id: ids[0], expectedVersion: await version(ids[0]) });
  expect(await ask()).toBe(start - 1);
  await f.t.mutation(api.tickets.restoreTicket, { token: f.staff, id: ids[0], expectedVersion: await version(ids[0]) });
  expect(await ask()).toBe(start);
  const [third, fourth] = [await f.seen([ids[2]]), await f.seen([ids[3]])];
  await Promise.all([
    f.t.mutation(api.tickets.changeMany, { token: f.staff, tickets: third, status: "done" }),
    f.t.mutation(api.tickets.changeMany, { token: f.staff, tickets: fourth, assignee: f.me.staffId }),
  ]);
  expect([await ask(), (await f.loadOf()).nobody]).toEqual([start - 2, load.nobody - 2]);
});

test("several Tickets change together or not at all, and Undo takes back exactly that", async () => {
  const f = await fixture();
  const ids = await f.insert(3);
  const rows = () => f.t.run(ctx => Promise.all(ids.map(async id => (await ctx.db.get(id))!)));
  const change = async (args: Record<string, unknown>) => f.t.mutation(api.tickets.changeMany, <never>{ token: f.staff, tickets: await f.seen(ids), ...args });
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
    () => f.t.query(api.tickets.needsToday, { ...base, day: today }),
    () => f.t.query(api.tickets.pageStaffTickets, { ...base, lifecycle: "active", sort: "queue", paginationOpts: { numItems: 1, cursor: null } }),
    () => f.t.query(api.tickets.staffNames, { token: alice }),
    () => f.t.mutation(api.tickets.changeMany, { token: alice, tickets: [], status: "done" }),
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
  expect(found.groups.find(group => group.id === "nobody")).toMatchObject({ count: 99, more: true });
  expect(found.team!.find(row => !row.staffId)).toMatchObject({ open: 99, more: true });
  expect((await f.list({ open: true })).rows[0]._id).toBe(critical);
});

test("./ticket today reads the same groups", async () => {
  const f = await fixture();
  const [given] = await f.insert(1);
  await f.insert(1, () => ({ assigneeStaffId: f.me.staffId, plannedFor: today }));
  await f.t.run(ctx => ctx.db.insert("projectIntakeStaff", { projectId: f.project.id, staffId: "somebody-else" }));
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

test("what one group reads never hides a Ticket from another", async () => {
  const f = await fixture();
  const theirs = { assigneeStaffId: f.colleague.staffId };
  await f.insert(100, () => ({ ...theirs, plannedFor: addDays(today, -5) }));
  const [mine] = await f.insert(1, () => ({ assigneeStaffId: f.me.staffId, plannedFor: today }));
  expect((await f.needs("me")).groups.map(group => [group.id, group.count, group.more])).toEqual([["due", 1, false]]);
  // The latest day comes first, so today's is not lost behind older ones for the team either.
  expect((await f.needs()).of("due")[0]).toBe(mine);
  // A hundred older Tickets that nobody has, and one that somebody has and nobody touched.
  await f.insert(120, () => ({ createdAt: longAgo - 1000, updatedAt: longAgo - 1000 }));
  const [quiet] = await f.insert(1, () => ({ ...theirs, createdAt: longAgo, updatedAt: longAgo }));
  expect((await f.needs()).of("quiet")).toEqual([quiet]);
});

test("your own Today says when it did not read all of yours, and shows no empty group", async () => {
  const f = await fixture();
  await f.insert(320, () => ({ assigneeStaffId: f.me.staffId, plannedFor: today }));
  const found = await f.needs("me");
  expect(found.groups.map(group => [group.id, group.count, group.more])).toEqual([["due", 300, true]]);
});

test("a planned day that is still to come keeps a Ticket out of Quiet; waiting for the customer does not", async () => {
  const f = await fixture();
  const theirs = { assigneeStaffId: f.me.staffId, updatedAt: longAgo, createdAt: longAgo };
  await f.insert(1, () => ({ ...theirs, plannedFor: addDays(today, 3) }));
  const [waiting] = await f.insert(1, () => ({ ...theirs, status: "waiting" }));
  expect((await f.needs("me")).groups.map(group => [group.id, group.rows.map(row => row._id)])).toEqual([["quiet", [waiting]]]);
});

test("the team's rows follow the Tickets, also for somebody who is no longer active", async () => {
  const f = await fixture();
  const ids = await f.insert(4, () => ({ assigneeStaffId: f.colleague.staffId }));
  const row = async () => (await f.needs()).team!.find(person => person.staffId === f.colleague.staffId);
  expect(await row()).toMatchObject({ name: f.colleague.name, open: 4, more: false });
  // What a tap on the row opens holds the same four.
  expect((await f.list({ open: true, person: f.colleague.staffId })).rows.map(item => item._id).sort()).toEqual([...ids].sort());
  await f.t.run(ctx => ctx.db.patch(f.colleague.staffId as Id<"staff">, { status: "disabled" }));
  expect(await row()).toMatchObject({ name: f.colleague.name, open: 4, inactive: true });
  await f.t.mutation(api.tickets.changeMany, { token: f.staff, tickets: await f.seen(ids), assignee: null });
  expect(await row()).toBeUndefined();
});

test("what Today reads by follows every change, as the backfill would write it", async () => {
  const f = await fixture();
  const [alice] = f.seed.sessions.slice(1), projectId = f.seed.projects[0].id;
  const id = await f.t.mutation(api.tickets.createTicket, { token: alice, projectId, title: "Till", description: "", media: [], requestId: "keys-1" });
  const check = async (lane: string | undefined) => {
    const row = (await f.t.run(ctx => ctx.db.get(id)))!;
    expect({ todayLane: row.todayLane, quietSince: row.quietSince }).toEqual(todayKeys(row));
    expect(row.todayLane).toBe(lane);
  };
  await check("free");
  await f.t.mutation(api.tickets.changeMany, { token: f.staff, tickets: await f.seen([id]), assignee: f.me.staffId });
  await check("taken");
  await f.t.mutation(api.conversations.send, { token: alice, id, body: "Still broken", requestId: "keys-2" });
  await check("wrote");
  await f.t.mutation(api.conversations.send, { token: f.staff, id, body: "Looking now", requestReply: false, requestId: "keys-3" });
  await check("taken");
  await f.t.mutation(api.asks.sendYesNo, { token: f.staff, ticketId: id, prompt: "Better?", requestId: "keys-4" });
  await check("taken");
  await f.t.mutation(api.tickets.changeMany, { token: f.staff, tickets: await f.seen([id]), status: "done" });
  await check(undefined);
});

test("several at once refuses what a colleague did since, names the Ticket and changes nothing", async () => {
  const f = await fixture();
  const ids: Id<"tickets">[] = [];
  const [alice] = f.seed.sessions.slice(1), projectId = f.seed.projects[0].id;
  for (const title of ["Till", "Printer"]) ids.push(await f.t.mutation(api.tickets.createTicket, { token: alice, projectId, title, description: "", media: [], requestId: title }));
  const rows = () => f.t.run(ctx => Promise.all(ids.map(async id => (await ctx.db.get(id))!)));
  const reference = async (index: number) => { const row = (await rows())[index]; return `${row.projectKey}-${String(row.ticketNumber).padStart(4, "0")}`; };
  // A question asked after the person looked: resolving would withdraw it.
  const seen = await f.seen(ids);
  await f.t.mutation(api.asks.sendYesNo, { token: f.staff, ticketId: ids[1], prompt: "Does it print?", requestId: "late-ask" });
  const versions = (await rows()).map(row => row.version);
  await expect(f.t.mutation(api.tickets.changeMany, { token: f.staff, tickets: seen.map((ticket, index) => ({ ...ticket, version: versions[index] })), status: "done" }))
    .rejects.toMatchObject({ data: { code: "VERSION_CONFLICT", ref: await reference(1) } });
  expect((await rows()).map(row => [row.status !== "done", row.openAsks?.length ?? 0])).toEqual([[true, 0], [true, 1]]);
  // A colleague resolved one: "In progress" must not open it again.
  const before = await f.seen(ids);
  await f.t.mutation(api.tickets.updateTicketStatus, { token: f.staff, id: ids[0], status: "done", expectedVersion: before[0].version });
  await expect(f.t.mutation(api.tickets.changeMany, { token: f.staff, tickets: [before[1], before[0]], status: "in_progress" }))
    .rejects.toMatchObject({ data: { code: "VERSION_CONFLICT", ref: await reference(0) } });
  expect((await rows())[0].status).toBe("done");
  expect((await rows())[1].status).not.toBe("in_progress");
});
