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

async function setup() {
  const f = await routingFixture(), { t, projectId } = f;
  const save = (name: string, extra: object = {}) => t.mutation(api.versions.save, { token: TOKEN.owner, projectId, name, day: DAY_, ...extra });
  const doc = async (id: Id<"tickets">) => (await t.run(({ db }) => db.get(id)))!;
  const resolve = async (id: Id<"tickets">, extra: { fixedIn?: string; closing?: typeof lines } = {}) =>
    await t.mutation(api.tickets.updateTicketStatus, { token: TOKEN.owner, id, status: "done", expectedVersion: (await doc(id)).version, ...extra });
  const read = (id: Id<"tickets">) => t.query(api.closings.forTicket, { token: TOKEN.customer, ticketId: id });
  const page = () => t.query(api.versions.list, { token: TOKEN.owner, projectId });
  return { ...f, save, doc, resolve, read, page };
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
  expect((await f.page()).versions[0].fixes.map(fix => fix.ticketId).sort()).toEqual([first, second].sort());

  await f.t.mutation(api.tickets.undoTicketStatus, { token: TOKEN.owner, eventId: eventId!, expectedVersion: (await f.doc(first)).version });
  expect(await f.read(first)).toBeNull();
  expect((await f.page()).versions[0].fixes.map(fix => fix.ticketId)).toEqual([second]);
  expect(await f.t.run(({ db }) => db.query("versionFixes").collect())).toHaveLength(1);
});

test("a reopened, restricted or archived Ticket is not listed, and only the Project's own versions count", async () => {
  const f = await setup();
  await f.save("26.12.03");
  const open = await f.create("Reopened", TOKEN.customer), secret = await f.create("Secret", TOKEN.owner, { restricted: true }), gone = await f.create("Archived", TOKEN.customer);
  for (const id of [open, secret, gone]) await f.resolve(id, { fixedIn: "26.12.03", closing: lines });
  await f.t.mutation(api.tickets.updateTicketStatus, { token: TOKEN.owner, id: open, status: "in_progress", expectedVersion: (await f.doc(open)).version });
  await f.t.mutation(api.tickets.archiveTicket, { token: TOKEN.owner, id: gone, expectedVersion: (await f.doc(gone)).version });
  expect((await f.page()).versions[0].fixes).toEqual([]);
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
  // Written again without a day or a line: both stay.
  expect(await f.t.mutation(api.agent.version, { token: TOKEN.owner, project: "POS", name: "26.12.03" }))
    .toMatchObject({ day: "2026-12-30", note: "Printing", created: false });
  await f.t.mutation(api.agent.change, { token: TOKEN.owner, refs, status: "done", fixedIn: "26.12.03" });
  const rows = await f.t.query(api.agent.read, { token: TOKEN.owner, refs });
  expect(rows.map(row => !row.missing && row.fixedIn)).toEqual(["26.12.03", "26.12.03"]);
});
