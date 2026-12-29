import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { NOTE_UNDO_MS } from "../../convex/domain/ticket_notes";
import { ARCHIVE_RETENTION_MS } from "../../convex/domain/media_jobs";
import { fixtures, identityTest } from "./identity-harness";
import { modules } from "./modules";

const SECRET = "Zebrawood";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse("2026-11-20T10:00:00+07:00"));
  vi.stubEnv("LOCAL_FIXTURES_ENABLED", "true");
  vi.stubEnv("CONVEX_CLOUD_URL", "http://127.0.0.1:3212");
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

async function setup() {
  const t = identityTest(modules);
  const seed = await t.mutation(internal.seed.install, {});
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  const [owner, alice] = seed.sessions;
  const projectId = seed.projects[0].id;
  const fah = await t.mutation(fixtures.staff, { email: "fah@example.test", name: "Fah", role: "staff" });
  const boy = await t.mutation(fixtures.staff, { email: "boy@example.test", name: "Boy", role: "staff" });
  const id = (await t.mutation(api.tickets.createTextTicket, { token: alice, projectKey: "POS", title: "Printer stops at Baan Suan Clinic", description: "It stops", requestId: "note-ticket" })).ticket._id;
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  let requests = 0;
  const add = async (body: string, token = fah.session, ticketId = id) =>
    (await t.mutation(api.ticket_notes.add, { token, ticketId, body, requestId: `n-${++requests}` })).id;
  const list = async (token = fah.session) => (await t.query(api.ticket_notes.list, { token, ticketId: id })).notes;
  const inbox = async (token: string) => (await t.query(api.staff_inbox.page, { token, projectId, paginationOpts: { numItems: 20, cursor: null } })).page;
  const mentions = async (token: string) => (await inbox(token)).filter(item => item.category === "mention");
  const rows = () => t.run(({ db }) => db.query("staffInbox").collect()).then(all => all.filter(row => row.category === "mention"));
  return { t, owner, alice, fah, boy, projectId, id, add, list, inbox, mentions, rows };
}

test("no customer path returns a note, and a customer cannot call the note functions", async () => {
  const f = await setup();
  const noteId = await f.add(`${SECRET} @Boy call them first`);
  await f.t.finishAllScheduledFunctions(vi.runAllTimers);
  const token = f.alice, id = f.id, paginationOpts = { numItems: 20, cursor: null };
  const seen = await Promise.all([
    f.t.query(api.tickets.getTicket, { token, id }),
    f.t.query(api.tickets.getWorkspaceTicket, { token, projectId: f.projectId, ticket: id }),
    f.t.query(api.conversations.page, { token, id, paginationOpts }),
    f.t.query(api.conversations.progress, { token, id }),
    f.t.query(api.tickets.pageTicketActivity, { token, id, paginationOpts }),
    f.t.query(api.tickets.pageTickets, { token, projectId: f.projectId, lifecycle: "active", paginationOpts }),
    f.t.query(api.tickets.searchTickets, { token, projectId: f.projectId, lifecycle: "active", search: SECRET }),
    f.t.query(api.inbox.page, { token, projectId: f.projectId, paginationOpts }),
  ]);
  expect(JSON.stringify(seen)).not.toContain(SECRET);
  // Staff search does not look in notes either.
  expect((await f.t.query(api.agent.find, { token: f.fah.session, text: SECRET })).tickets).toEqual([]);
  for (const refused of [
    f.t.query(api.ticket_notes.list, { token, ticketId: id }),
    f.t.query(api.ticket_notes.people, { token }),
    f.t.mutation(api.ticket_notes.add, { token, ticketId: id, body: "mine", requestId: "c-1" }),
    f.t.mutation(api.ticket_notes.remove, { token, noteId }),
    f.t.query(api.agent.read, { token, refs: ["POS-0001"] }),
    f.t.mutation(api.agent.note, { token, ref: "POS-0001", body: "mine", requestId: "c-2" }),
    f.t.query(api.ticket_notes.list, { ticketId: id }),
  ]) await expect(refused).rejects.toThrow();
  // Writing a note changes nothing a customer can see on the Ticket.
  const before = (await f.t.run(({ db }) => db.get(id)))!;
  await f.add("Another one");
  expect(await f.t.run(({ db }) => db.get(id))).toEqual(before);
});

test("a named person is alerted once, and nobody for themselves or a disabled person", async () => {
  const f = await setup();
  const gone = await f.t.mutation(fixtures.staff, { email: "ploy@example.test", name: "Ploy", role: "staff" });
  await f.t.run(({ db }) => db.patch(gone.staffId, { status: "disabled" }));
  const noteId = await f.add("@Boy @boy please look. @Fah @Ploy @Boyd, write to boy@Boy.example");
  expect((await f.rows()).map(row => row.staffId)).toEqual([f.boy.staffId]);
  expect(await f.mentions(f.boy.session)).toMatchObject([{ ticketId: f.id, noteId, read: false }]);
  const edit = (body: string) => f.t.mutation(api.ticket_notes.edit, { token: f.fah.session, noteId, body });
  await edit("@Boy please look today");
  const last = (await edit("Never mind"))!;
  // It no longer names them, so it is no longer shown.
  expect(await f.mentions(f.boy.session)).toEqual([]);
  await f.t.mutation(api.ticket_notes.undoEdit, { token: f.fah.session, noteId, editedAt: last });
  expect(await f.mentions(f.boy.session)).toHaveLength(1);
  expect(await f.rows()).toHaveLength(1);
  // Opening the Ticket reads it.
  expect(await f.t.mutation(api.staff_inbox.markTicketRead, { token: f.boy.session, ticketId: f.id })).toBe(true);
  expect(await f.mentions(f.boy.session)).toMatchObject([{ read: true }]);
});

test("the switch turns these alerts off, and a sent-again note is one note and one alert", async () => {
  const f = await setup();
  const once = () => f.t.mutation(api.ticket_notes.add, { token: f.fah.session, ticketId: f.id, body: "@Boy see this", requestId: "same" });
  const first = await once();
  expect(await once()).toEqual({ id: first.id, created: false });
  expect(await f.list()).toHaveLength(1);
  expect(await f.rows()).toHaveLength(1);
  await f.t.mutation(api.staff_inbox.setPreference, { token: f.boy.session, projectId: f.projectId, category: "mention", enabled: false });
  expect((await f.t.query(api.staff_inbox.settings, { token: f.boy.session, projectId: f.projectId }))).toMatchObject({ mention: false, reply: true });
  expect(await f.mentions(f.boy.session)).toEqual([]);
  await f.add("@Boy again");
  expect(await f.rows()).toHaveLength(1);
});

test("only the writer edits or deletes, Undo brings it back, and the words are erased later", async () => {
  const f = await setup();
  const noteId = await f.add("@Boy first words");
  await expect(f.t.mutation(api.ticket_notes.edit, { token: f.owner, noteId, body: "changed" })).rejects.toThrow("NOTE_UNAVAILABLE");
  await expect(f.t.mutation(api.ticket_notes.remove, { token: f.boy.session, noteId })).rejects.toThrow("NOTE_UNAVAILABLE");
  expect(await f.list(f.boy.session)).toMatchObject([{ by: "Fah", mine: false }]);
  const edited = (await f.t.mutation(api.ticket_notes.edit, { token: f.fah.session, noteId, body: "second words" }))!;
  expect(await f.list()).toMatchObject([{ body: "second words", mine: true, editedAt: expect.any(Number) }]);
  await f.t.mutation(api.ticket_notes.undoEdit, { token: f.fah.session, noteId, editedAt: edited });
  const [back] = await f.list();
  expect(back).toMatchObject({ body: "@Boy first words" });
  expect(back).not.toHaveProperty("editedAt");

  await f.t.mutation(api.ticket_notes.remove, { token: f.fah.session, noteId });
  expect(await f.list()).toEqual([]);
  expect(await f.mentions(f.boy.session)).toEqual([]);
  await f.t.mutation(api.ticket_notes.restore, { token: f.fah.session, noteId });
  expect(await f.list()).toHaveLength(1);
  expect(await f.mentions(f.boy.session)).toHaveLength(1);
  vi.advanceTimersByTime(NOTE_UNDO_MS);
  await f.t.finishInProgressScheduledFunctions();
  // The erase of the undone delete leaves it alone.
  expect(await f.list()).toHaveLength(1);
  await f.t.mutation(api.ticket_notes.remove, { token: f.fah.session, noteId });
  await f.t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await f.t.run(({ db }) => db.query("ticketNotes").collect())).toEqual([]);
});

test("a note stands on a Ticket without a customer and on a resolved one, not on an archived one", async () => {
  const f = await setup();
  const own = (await f.t.mutation(api.tickets.createTextTicket, { token: f.owner, projectKey: "POS", title: "Our own work", description: "", requestId: "own" })).ticket._id;
  await f.add("Nobody to reply to", f.fah.session, own);
  await f.t.mutation(api.tickets.updateTicketStatus, { token: f.owner, id: own, expectedVersion: 0, status: "done" });
  await f.add("After it was resolved", f.fah.session, own);
  const { version } = (await f.t.run(({ db }) => db.get(own)))!;
  await f.t.mutation(api.tickets.archiveTicket, { token: f.owner, id: own, expectedVersion: version });
  await expect(f.add("Too late", f.fah.session, own)).rejects.toThrow("TICKET_UNAVAILABLE");
  expect((await f.t.query(api.ticket_notes.list, { token: f.fah.session, ticketId: own })).notes).toHaveLength(2);
  await expect(f.add("x".repeat(5_001))).rejects.toThrow("NOTE_TOO_LONG");
  await expect(f.add("   ")).rejects.toThrow("REQUIRED_NOTE");
});

test("an agent writes and reads notes, and a push has its own words", async () => {
  const f = await setup();
  const { projectKey, ticketNumber } = (await f.t.run(({ db }) => db.get(f.id)))!;
  const ref = `${projectKey}-${String(ticketNumber).padStart(4, "0")}`;
  await f.t.mutation(api.agent.note, { token: f.fah.session, ref, body: "Seen it", requestId: "a-2" });
  const [read] = await f.t.query(api.agent.read, { token: f.fah.session, refs: [ref] });
  expect(read).toMatchObject({ teamNotes: [{ by: "Fah", body: "Seen it" }], teamNotesRule: expect.stringContaining("Never quote them to the customer") });
});

test("a removed Ticket takes its notes with it", async () => {
  const f = await setup();
  await f.add("Gone with the Ticket");
  const ticket = async () => (await f.t.run(({ db }) => db.get(f.id)))!;
  await f.t.mutation(api.tickets.archiveTicket, { token: f.owner, id: f.id, expectedVersion: (await ticket()).version });
  await f.t.run(({ db }) => db.patch(f.id, { archivedAt: Date.now() - ARCHIVE_RETENTION_MS - 1 }));
  vi.stubEnv("MEDIA_CLEANUP_ENABLED", "true");
  expect(await f.t.mutation(internal.retention.claimPurges, {})).toBe(1);
  const jobId = (await f.t.run(ctx => ctx.db.query("mediaJobs").withIndex("by_scope", q => q.eq("resourceScope", `ticket:${f.id}`)).unique()))!._id;
  const fence = (await f.t.mutation(internal.retention.claim, { jobId }))!;
  for (let index = 0; index < 8; index++) {
    if (!await f.t.mutation(internal.retention.advance, { jobId, attempt: fence.attempt, leaseId: fence.leaseId! })) break;
  }
  expect(await ticket()).toBeNull();
  expect(await f.t.run(({ db }) => db.query("ticketNotes").collect())).toEqual([]);
});

test("an Undo takes back only the edit it stands for", async () => {
  const f = await setup();
  const noteId = await f.add("first");
  const edit = async (body: string) => (await f.t.mutation(api.ticket_notes.edit, { token: f.fah.session, noteId, body }))!;
  const undo = (editedAt: number) => f.t.mutation(api.ticket_notes.undoEdit, { token: f.fah.session, noteId, editedAt });
  const older = await edit("second");
  const newer = await edit("third");
  await expect(undo(older)).rejects.toThrow("NOTE_CHANGED");
  expect(await f.list()).toMatchObject([{ body: "third" }]);
  await undo(newer);
  expect(await f.list()).toMatchObject([{ body: "second" }]);
  await expect(undo(older)).rejects.toThrow("NOTE_CHANGED");
});

test("older notes than the newest 200 are said to be left out", async () => {
  const f = await setup();
  const page = () => f.t.query(api.ticket_notes.list, { token: f.fah.session, ticketId: f.id });
  await f.t.run(async ({ db }) => {
    for (let index = 0; index < 200; index++) await db.insert("ticketNotes", { ticketId: f.id, staffId: f.fah.staffId, body: `note ${index}`, mentions: [], alerted: [] });
  });
  expect(await page()).toMatchObject({ older: false });
  const noteId = await f.add("the newest");
  const full = await page();
  expect(full.older).toBe(true);
  expect(full.notes).toHaveLength(200);
  expect(full.notes[0]!.body).toBe("note 1");
  // A note deleted a moment ago does not push another one out of the read.
  await f.t.mutation(api.ticket_notes.remove, { token: f.fah.session, noteId });
  expect(await page()).toMatchObject({ older: false, notes: { length: 200 } });
});
