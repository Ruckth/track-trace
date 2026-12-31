// Versions: which one fixed a Ticket, what the customer reads, and what never appears.
import { expect, test } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { nextVersionName } from "../../shared/versions";
import { routingFixture, setupRoutingTestClock, TOKEN } from "./ticket-routing-fixture";

setupRoutingTestClock();
/** 30 December 2026 in Bangkok. */
const DAY_ = Date.parse("2026-12-30T00:00:00+07:00");
const lines = { problem: "The receipt was blank", changed: "The printer setting is kept now" };

async function setup(options?: { limits: boolean }) {
  const f = await routingFixture(options), { t, projectId } = f;
  const save = (name: string, extra: object = {}) => t.mutation(api.versions.add, { token: TOKEN.owner, projectId, name, day: DAY_, ...extra });
  const doc = async (id: Id<"tickets">) => (await t.run(({ db }) => db.get(id)))!;
  const resolve = async (id: Id<"tickets">, extra: { fixedIn?: string; closing?: typeof lines } = {}) =>
    await t.mutation(api.tickets.updateTicketStatus, { token: TOKEN.owner, id, status: "done", expectedVersion: (await doc(id)).version, ...extra });
  const read = (id: Id<"tickets">) => t.query(api.closings.forTicket, { token: TOKEN.customer, ticketId: id });
  const fixes = async (versionId: Id<"projectVersions">, cursor: string | null = null) =>
    await t.query(api.versions.fixes, { token: TOKEN.owner, versionId, paginationOpts: { numItems: 50, cursor } });
  /** The page of versions, with what the first one fixed. */
  const page = async () => {
    const list = await t.query(api.versions.list, { token: TOKEN.owner, projectId });
    return { ...list, versions: await Promise.all(list.versions.map(async row => ({ ...row, listed: (await fixes(row.versionId)).page }))) };
  };
  return { ...f, save, doc, resolve, read, page, fixes };
}

test("the next name is offered from year, month and count", () => {
  const now = Date.parse("2026-12-29T12:00:00+07:00");
  expect(nextVersionName([], now)).toBe("26.12.01");
  expect(nextVersionName(["26.12.02", "26.11.09", "26.12.hotfix", "summer"], now)).toBe("26.12.03");
});

test("the customer reads the version with the lines, or alone, and an undone close takes it along", async () => {
  const f = await setup();
  await f.save("26.12.03", { note: "Printing" });
  const first = await f.create("Blank receipt", TOKEN.customer), second = await f.create("Slow report", TOKEN.customer);
  const { eventId } = await f.resolve(first, { fixedIn: "26.12.03", closing: lines });
  await f.resolve(second, { fixedIn: "26.12.03" });
  expect(await f.read(first)).toEqual({ ...lines, version: "26.12.03" });
  expect(await f.read(second)).toEqual({ problem: "", changed: "", version: "26.12.03" });
  expect((await f.page()).versions[0]).toMatchObject({ name: "26.12.03", note: "Printing" });
  expect((await f.page()).versions[0].listed.map(fix => fix.ticketId).sort()).toEqual([first, second].sort());

  await f.t.mutation(api.tickets.undoTicketStatus, { token: TOKEN.owner, eventId: eventId!, expectedVersion: (await f.doc(first)).version });
  expect(await f.read(first)).toBeNull();
  expect((await f.page()).versions[0].fixes).toBe(1);
  expect((await f.page()).versions[0].listed.map(fix => fix.ticketId)).toEqual([second]);
  expect(await f.t.run(({ db }) => db.query("versionFixes").collect())).toHaveLength(1);
});

test("a reopened, restricted or archived Ticket is not listed, and only the Project's own versions count", async () => {
  const f = await setup();
  await f.save("26.12.03");
  const open = await f.create("Reopened", TOKEN.customer), secret = await f.create("Secret", TOKEN.owner, { restricted: true }), gone = await f.create("Archived", TOKEN.customer);
  for (const id of [open, secret, gone]) await f.resolve(id, { fixedIn: "26.12.03", closing: lines });
  await f.t.mutation(api.tickets.updateTicketStatus, { token: TOKEN.owner, id: open, status: "in_progress", expectedVersion: (await f.doc(open)).version });
  await f.t.mutation(api.tickets.archiveTicket, { token: TOKEN.owner, id: gone, expectedVersion: (await f.doc(gone)).version });
  expect((await f.page()).versions[0]).toMatchObject({ fixes: 0, listed: [] });
  expect(await f.read(open)).toBeNull();
  const another = await f.create("Another");
  await expect(f.resolve(another, { fixedIn: "26.12.99" })).rejects.toThrow("VERSION_UNKNOWN");
  await f.resolve(another);
  // It is resolved already: a version goes with the change that resolves.
  await expect(f.resolve(another, { fixedIn: "26.12.03" })).rejects.toThrow("TICKET_RESOLVED");
  await expect(f.save("bad name")).rejects.toThrow("VERSION_NAME_INVALID");
});

test("an agent adds a version and resolves several Tickets as fixed in it", async () => {
  const f = await setup();
  const ids = [await f.create("One", TOKEN.customer), await f.create("Two", TOKEN.customer)];
  const refs = await Promise.all(ids.map(async id => `POS-${String((await f.doc(id)).ticketNumber).padStart(4, "0")}`));
  await expect(f.t.mutation(api.agent.change, { token: TOKEN.owner, refs, status: "done", fixedIn: "26.12.03" }))
    .rejects.toMatchObject({ data: { code: "VERSION_UNKNOWN" } });
  await expect(f.t.mutation(api.agent.version, { token: TOKEN.customer, project: "POS", name: "26.12.03" })).rejects.toThrow();
  expect(await f.t.mutation(api.agent.version, { token: TOKEN.owner, project: "pos", name: "26.12.03", day: "2026-12-30", note: "Printing" }))
    .toEqual({ project: "POS", name: "26.12.03", day: "2026-12-30", note: "Printing", created: true });
  // Adding it again changes nothing, and says which number is free.
  await expect(f.t.mutation(api.agent.version, { token: TOKEN.owner, project: "POS", name: "26.12.03", note: "" }))
    .rejects.toMatchObject({ data: { code: "VERSION_EXISTS" } });
  await expect(f.t.mutation(api.agent.version, { token: TOKEN.owner, project: "POS", name: "26.12.09", change: true }))
    .rejects.toMatchObject({ data: { code: "VERSION_UNKNOWN" } });
  // Changed without a day or a line: both stay.
  expect(await f.t.mutation(api.agent.version, { token: TOKEN.owner, project: "POS", name: "26.12.03", change: true }))
    .toMatchObject({ day: "2026-12-30", note: "Printing", created: false });
  await f.t.mutation(api.agent.change, { token: TOKEN.owner, refs, status: "done", fixedIn: "26.12.03" });
  const rows = await f.t.query(api.agent.read, { token: TOKEN.owner, refs });
  expect(rows.map(row => !row.missing && row.fixedIn)).toEqual(["26.12.03", "26.12.03"]);
});

test("adding a version that is there changes nothing; changing it is its own act", async () => {
  const f = await setup();
  await f.save("26.12.03", { note: "Printing" });
  await expect(f.save("26.12.03", { day: DAY_ + 86_400_000 })).rejects.toThrow("VERSION_EXISTS");
  expect((await f.page()).versions).toMatchObject([{ day: DAY_, note: "Printing" }]);
  await f.t.mutation(api.versions.change, { token: TOKEN.owner, projectId: f.projectId, name: "26.12.03", day: DAY_, note: "Receipts" });
  expect((await f.page()).versions).toMatchObject([{ note: "Receipts" }]);
  expect(await f.t.query(api.versions.used, { token: TOKEN.owner, projectId: f.projectId })).toBe(true);
});

test("the number of a version follows its Tickets: reopened, taken back, archived, restored and restricted", async () => {
  const f = await setup();
  await f.save("26.12.03");
  const id = await f.create("Blank receipt", TOKEN.customer);
  const count = async () => (await f.page()).versions[0].fixes;
  const move = async (status: "done" | "in_progress") => await f.t.mutation(api.tickets.updateTicketStatus, { token: TOKEN.owner, id, status, expectedVersion: (await f.doc(id)).version });
  await f.resolve(id, { fixedIn: "26.12.03" });
  expect(await count()).toBe(1);
  const reopened = await move("in_progress");
  expect(await count()).toBe(0);
  await f.t.mutation(api.tickets.undoTicketStatus, { token: TOKEN.owner, eventId: reopened.eventId!, expectedVersion: (await f.doc(id)).version });
  expect(await count()).toBe(1);
  await f.t.mutation(api.tickets.archiveTicket, { token: TOKEN.owner, id, expectedVersion: (await f.doc(id)).version });
  expect(await count()).toBe(0);
  await f.t.mutation(api.tickets.restoreTicket, { token: TOKEN.owner, id, expectedVersion: (await f.doc(id)).version });
  expect(await count()).toBe(1);
  await f.t.mutation(api.ticket_routing.classify, { token: TOKEN.owner, ticketId: id, expectedVersion: (await f.doc(id)).version, value: { restricted: true } });
  expect(await count()).toBe(0);
});

test("versions with many big Tickets still list, and each one's Tickets come in pages", async () => {
  // Every read limit of a real backend is on.
  const f = await setup({ limits: true });
  const first = await f.create("Blank receipt", TOKEN.customer);
  for (let version = 1; version <= 10; version++) await f.save(`26.12.${version}`, { day: DAY_ + version });
  await f.resolve(first, { fixedIn: "26.12.10" });
  const rows = await f.t.run(({ db }) => db.query("projectVersions").collect());
  const fix = (await f.t.run(({ db }) => db.query("versionFixes").first()))!;
  for (let version = 0; version < 10; version++) {
    // About 20 KB each: 1,200 of them are more than one function may read.
    await f.t.run(async ({ db }) => {
      const { _id, _creationTime, ...ticket } = (await db.get(first))!;
      for (let index = 0; index < 120; index++) {
        const ticketId = await db.insert("tickets", { ...ticket, ticketNumber: 1_000 + version * 120 + index, description: "x".repeat(20_000) });
        await db.insert("versionFixes", { versionId: rows[version]._id, ticketId, eventId: fix.eventId, counted: true });
      }
      await db.patch(rows[version]._id, { fixes: 120 + (rows[version].fixes ?? 0) });
    });
  }
  const list = await f.t.query(api.versions.list, { token: TOKEN.owner, projectId: f.projectId });
  expect(list.versions.map(row => row.fixes)).toEqual([121, ...Array(9).fill(120)]);
  let cursor: string | null = null, seen = 0;
  do {
    const page: Awaited<ReturnType<typeof f.fixes>> = await f.fixes(list.versions[0].versionId, cursor);
    seen += page.page.length;
    cursor = page.isDone ? null : page.continueCursor;
  } while (cursor);
  expect(seen).toBe(121);
}, 60_000);

test("the next name follows the month the screen sends, and the server's own for a tab that sends none", async () => {
  const f = await setup();
  await f.save("26.12.03");
  const next = async (month?: number) => (await f.t.query(api.versions.list, { token: TOKEN.owner, projectId: f.projectId, month })).next;
  expect([await next(), await next(DAY_)]).toEqual(["26.11.01", "26.12.04"]);
});
