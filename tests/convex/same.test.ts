/** One problem, many customers. Made-up people only. */
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { bangkokDay, nextWorkday } from "../../shared/planned-day";
import { customersFixture } from "./customers-fixture";
import { parsePlanFile } from "../../shared/ticket-steps";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2026, 10, 20, 3));
  vi.stubEnv("MEDIA_CLEANUP_ENABLED", "false");
  vi.stubEnv("LOCAL_FIXTURES_ENABLED", "true");
  vi.stubEnv("CONVEX_CLOUD_URL", "http://127.0.0.1:3212");
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

const TITLE = "Receipt printer prints blank paper";
const WORDS = "We found it. A fix comes with the next update.";

async function setup() {
  const f = await customersFixture();
  const { t, staff, nok, ploy } = f;
  const first = await f.create(nok.token, TITLE);
  const second = await f.create(ploy.token, "Receipt printer prints blank paper after update");
  const join = async (ticketId: Id<"tickets">, other: Id<"tickets">, token = staff) => await t.mutation(api.same.join, { token, ticketId, with: { ticketId: other } });
  const { sharedId } = await join(second, first);
  const page = async (token = staff) => (await t.query(api.same.get, { token, sharedId }))!;
  let sequence = 0;
  type What = typeof api.same.send["_args"]["what"];
  const press = async (what: What, ids: Id<"tickets">[] = [first, second], extra: { token?: string; restricted?: Id<"tickets">[]; requestId?: string; after?: Id<"sharedSends"> } = {}) =>
    await t.mutation(api.same.send, {
      token: extra.token ?? staff, sharedId, what, requestId: extra.requestId ?? `press-${++sequence}`,
      after: "after" in extra ? extra.after : (await page()).send?.id,
      tickets: ids.map(id => ({ id, ...(extra.restricted?.includes(id) ? { restricted: true } : {}) })),
    });
  const goes = async () => await t.finishAllScheduledFunctions(vi.runAllTimers);
  const messages = async (id: Id<"tickets">) => (await t.run(({ db }) => db.query("ticketMessages").withIndex("by_ticket", q => q.eq("ticketId", id)).collect())).map(row => row.body);
  const items = async () => Object.fromEntries((await page()).send!.items.map(item => [item.ticketId, item.why ?? item.state]));
  return { ...f, first, second, sharedId, join, page, press, goes, messages, items };
}

test("Tickets of one Project are put together once, whoever presses first, and taken out again with Undo", async () => {
  const f = await setup();
  const { t, staff, owner, nok, first, second, sharedId } = f;
  expect(await f.page()).toMatchObject({ title: TITLE, customers: 2, unnamed: 0 });
  // Two people with the same thought, one from each side.
  expect(await f.join(first, second, owner)).toEqual({ sharedId, added: [] });
  const third = await f.create(staff, "Printer is blank at the counter");
  await f.join(third, first);
  expect(await f.page()).toMatchObject({ customers: 2, unnamed: 1 });
  const lone = await f.create(nok.token, "Login is slow"), other = await f.create(nok.token, "Login page is slow");
  await f.join(lone, other);
  await expect(f.join(lone, first)).rejects.toThrow("SAME_ALREADY");
  await expect(f.join(first, first)).rejects.toThrow();
  const elsewhere = await t.run(async ({ db }) => {
    const row = (await db.get(first))!;
    const { _id, _creationTime, sharedId: _shared, ...copy } = row;
    return await db.insert("tickets", { ...copy, projectId: f.otherProjectId, projectKey: "APP" });
  });
  await expect(f.join(first, elsewhere)).rejects.toThrow("SAME_OTHER_PROJECT");
  await expect(f.join(first, second, nok.token)).rejects.toThrow();

  expect(await t.mutation(api.same.leave, { token: staff, ticketIds: [second] })).toEqual({ sharedIds: [sharedId] });
  expect(await f.page()).toMatchObject({ customers: 1, unnamed: 1 });
  await t.mutation(api.same.join, { token: staff, ticketId: second, with: { sharedId } });
  expect((await f.page()).customers).toBe(2);
  // Archived ones are not counted, and nothing new is put together with one.
  await t.mutation(api.tickets.archiveTicket, { token: staff, id: second, expectedVersion: (await f.ticket(second)).version });
  expect((await f.page()).customers).toBe(1);
  const fourth = await f.create(staff, "Printer again");
  await t.mutation(api.tickets.archiveTicket, { token: staff, id: fourth, expectedVersion: 0 });
  await expect(t.mutation(api.same.join, { token: staff, ticketId: fourth, with: { sharedId } })).rejects.toThrow("TICKET_UNAVAILABLE");
});

test("a reply for all is one message in each Ticket, after ten seconds, however often it is pressed", async () => {
  const f = await setup();
  const { t, staff, owner, nok, first, second } = f;
  const id = await f.press({ kind: "reply", body: WORDS }, undefined, { requestId: "once" });
  // The same press sent again, and somebody whose screen did not show it yet.
  expect(await f.press({ kind: "reply", body: WORDS }, undefined, { requestId: "once" })).toBe(id);
  await expect(f.press({ kind: "reply", body: "Mine" }, undefined, { token: owner, after: undefined })).rejects.toThrow("SAME_CHANGED");
  await expect(f.press({ kind: "reply", body: "Mine" }, undefined, { token: owner })).rejects.toThrow("SAME_BUSY");
  vi.advanceTimersByTime(9_000);
  expect(await f.messages(first)).toEqual([]);
  await f.goes();
  expect(await f.messages(first)).toEqual([WORDS]);
  expect(await f.messages(second)).toEqual([WORDS]);
  expect(await f.items()).toEqual({ [first]: "sent", [second]: "sent" });
  expect((await f.ticket(first)).status).toBe("new");
  await expect(t.mutation(api.same.undo, { token: staff, sendId: id })).rejects.toThrow("SAME_SENT");
  // Running it again, or Try again on what went, sends nothing.
  await t.raw.mutation(internal.same.launch, { sendId: id });
  await t.mutation(api.same.retry, { token: staff, sendId: id, ticketId: first });
  await f.goes();
  expect(await f.messages(first)).toEqual([WORDS]);
  expect((await t.query(api.conversations.page, { token: nok.token, id: first, paginationOpts: { numItems: 10, cursor: null } })).page).toHaveLength(1);
});

test("Undo in time sends nothing", async () => {
  const f = await setup();
  const { t, staff, first } = f;
  const id = await f.press({ kind: "fixed", closing: { problem: "Blank paper.", changed: "Updated the driver." } });
  await t.mutation(api.same.undo, { token: staff, sendId: id });
  await f.goes();
  expect((await f.ticket(first)).status).toBe("new");
  expect(await f.messages(first)).toEqual([]);
  expect((await f.page()).send).toMatchObject({ state: "undone" });
});

test("one that is refused does not stop the others, says why, and can be tried again", async () => {
  const f = await setup();
  const { t, staff, staffId, first, second, sharedId } = f;
  const archived = await f.create(staff, "Printer three"), moved = await f.create(staff, "Printer four"),
    closed = await f.create(f.nok.token, "Printer five"), nobody = await f.create(staff, "Printer six"),
    changed = await f.create(f.nok.token, "Printer seven");
  for (const id of [archived, moved, closed, nobody, changed]) await f.join(id, first);
  const all = [first, second, archived, moved, closed, nobody, changed];
  await f.press({ kind: "reply", body: WORDS }, all);
  // All of this happens in the ten seconds.
  await t.mutation(api.tickets.archiveTicket, { token: staff, id: archived, expectedVersion: (await f.ticket(archived)).version });
  await t.mutation(api.same.leave, { token: staff, ticketIds: [moved] });
  await t.mutation(api.tickets.updateTicketStatus, { token: staff, id: closed, status: "done", expectedVersion: (await f.ticket(closed)).version });
  await f.setCustomer(changed, { businessId: f.dental });
  await f.goes();
  expect(await f.items()).toEqual({
    [first]: "sent", [second]: "sent", [archived]: "TICKET_UNAVAILABLE", [moved]: "SAME_MOVED", [closed]: "TICKET_RESOLVED",
    [nobody]: "SAME_NO_CUSTOMER", [changed]: "SAME_CUSTOMER_CHANGED",
  });
  for (const id of [archived, moved, closed, nobody, changed]) expect(await f.messages(id)).toEqual([]);

  const send = (await f.page()).send!.id;
  await t.mutation(api.tickets.updateTicketStatus, { token: staff, id: closed, status: "in_progress", expectedVersion: (await f.ticket(closed)).version });
  await t.mutation(api.same.retry, { token: staff, sendId: send, ticketId: closed });
  await t.mutation(api.same.retry, { token: staff, sendId: send, ticketId: closed });
  await f.goes();
  expect(await f.messages(closed)).toEqual([WORDS]);
  expect((await f.items())[closed]).toBe("sent");
  expect(await f.messages(first)).toEqual([WORDS]);
  expect(staffId && sharedId).toBeTruthy();
});

test("Restricted Tickets get the words only when somebody ticked them", async () => {
  const f = await setup();
  const { first, second } = f;
  await f.restrict(second);
  expect((await f.page()).tickets.find(row => row.id === second)).toMatchObject({ restricted: true });
  await f.press({ kind: "reply", body: WORDS });
  await f.goes();
  expect(await f.items()).toEqual({ [first]: "sent", [second]: "SAME_RESTRICTED" });
  expect(await f.messages(second)).toEqual([]);
  await f.press({ kind: "reply", body: "A second try." }, [second], { restricted: [second] });
  await f.goes();
  expect(await f.messages(second)).toEqual(["A second try."]);
});

test("a day for all moves each Ticket's own day, and Fixed for all closes each as by hand", async () => {
  const f = await setup();
  const { t, staff, nok, ploy, first, second } = f;
  const day = nextWorkday(bangkokDay(Date.now()));
  await f.press({ kind: "day", day });
  await f.goes();
  expect((await f.ticket(first)).plannedFor).toBe(day);
  expect((await f.ticket(second)).plannedFor).toBe(day);
  // A Request nobody agreed a price for cannot be said to be fixed.
  const wanted = await f.create(nok.token, "Printer on the second floor", { kind: "request" });
  await f.join(wanted, first);
  await f.press({ kind: "fixed", closing: { problem: "Blank paper.", changed: "Updated the driver." } }, [first, second, wanted]);
  await f.goes();
  expect(await f.items()).toEqual({ [first]: "sent", [second]: "sent", [wanted]: "PRICE_NOT_AGREED" });
  expect(await t.query(api.closings.forTicket, { token: nok.token, ticketId: first })).toEqual({ problem: "Blank paper.", changed: "Updated the driver." });
  expect((await f.ticket(second)).status).toBe("done");
  const events = await t.query(api.tickets.listTicketActivity, { token: staff, id: first });
  expect(events[0]).toMatchObject({ action: "status_changed", actorRole: "staff" });
  // Pressed once more by somebody else: closed already, nothing changes.
  await f.press({ kind: "fixed" }, [first]);
  await f.goes();
  expect(await f.items()).toEqual({ [first]: "TICKET_RESOLVED" });

  // "Not yet" opens only their own.
  await t.mutation(api.asks.confirmFixed, { token: ploy.token, ticketId: second, fixed: false, expectedVersion: (await f.ticket(second)).version });
  const after = await f.page();
  expect(after.tickets.filter(row => row.cameBack).map(row => row.id)).toEqual([second]);
  expect((await f.ticket(first)).status).toBe("done");
});

test("who is signed out by then sends nothing", async () => {
  const f = await setup();
  const { t, staff, first } = f;
  await f.press({ kind: "reply", body: WORDS });
  await t.run(async ({ db }) => {
    const row = (await db.query("sessionAdmissions").withIndex("by_auth_session", q => q.eq("authSessionId", staff)).unique())!;
    await db.patch(row._id, { revokedAt: Date.now() });
  });
  await f.goes();
  expect(await f.messages(first)).toEqual([]);
});

test("no customer ever learns that there is another one", async () => {
  const f = await setup();
  const { t, staff, nok, ploy, first, second, sharedId, projectId } = f;
  await t.mutation(api.same.rename, { token: staff, sharedId, title: "SECRET-TITLE printer driver" });
  await f.press({ kind: "reply", body: WORDS });
  await f.goes();
  await f.press({ kind: "fixed", closing: { problem: "Blank paper.", changed: "Updated the driver." } });
  await f.goes();
  const paginationOpts = { numItems: 30, cursor: null };
  for (const [token, own, others] of [[nok.token, first, second], [ploy.token, second, first]] as const) {
    const seen = JSON.stringify([
      await t.query(api.tickets.pageTickets, { token, projectId, lifecycle: "active", paginationOpts }),
      await t.query(api.tickets.searchTickets, { token, projectId, lifecycle: "active", search: "printer" }),
      await t.query(api.tickets.getTicket, { token, id: own }),
      await t.query(api.tickets.getWorkspaceTicket, { token, projectId, ticket: own }),
      await t.query(api.tickets.listTicketActivity, { token, id: own }),
      await t.query(api.tickets.pageTicketActivity, { token, id: own, paginationOpts }),
      await t.query(api.conversations.page, { token, id: own, paginationOpts }),
      await t.query(api.closings.forTicket, { token, ticketId: own }),
    ]);
    expect(seen).not.toContain("SECRET-TITLE");
    expect(seen).not.toContain(sharedId);
    expect(seen).not.toContain(others);
    expect(seen).not.toMatch(/"same|sharedId/);
    await expect(t.query(api.same.get, { token, sharedId })).rejects.toThrow();
    await expect(t.query(api.same.suggest, { token, ticketId: own })).rejects.toThrow();
    await expect(t.query(api.same.hint, { token, ticketId: own })).rejects.toThrow();
  }
});

test("five that look alike are offered, a shared problem among them, and a new Ticket gets one quiet line", async () => {
  const f = await setup();
  const { t, staff, nok, sharedId, first } = f;
  const lone = await f.create(nok.token, "Receipt printer blank paper today");
  await f.create(nok.token, "The clock shows the wrong hour");
  const offers = await t.query(api.same.suggest, { token: staff, ticketId: lone });
  expect(offers).toEqual([{ kind: "shared", sharedId, title: TITLE, customers: 2, tickets: 2 }]);
  expect(await t.query(api.same.suggest, { token: staff, ticketId: lone, search: "wrong hour" })).toMatchObject([{ kind: "ticket", title: "The clock shows the wrong hour" }]);
  expect(await t.query(api.same.suggest, { token: staff, ticketId: lone, search: "POS-0001" })).toMatchObject([{ kind: "shared", sharedId }]);
  expect(await t.query(api.same.hint, { token: staff, ticketId: lone })).toMatchObject({ id: sharedId, customers: 2 });
  expect(await t.query(api.same.hint, { token: staff, ticketId: first })).toBeNull();
  const unlike = await f.create(nok.token, "Cannot sign in on the tablet");
  expect(await t.query(api.same.hint, { token: staff, ticketId: unlike })).toBeNull();
});

test("the command line puts Tickets of one Project together, and says when it cannot", async () => {
  const f = await setup();
  const { t, staff, nok, first } = f;
  const ref = async (id: Id<"tickets">) => { const row = await f.ticket(id); return `${row.projectKey}-${String(row.ticketNumber).padStart(4, "0")}`; };
  const third = await f.create(nok.token, "Printer three"), fourth = await f.create(nok.token, "Printer four");
  const same = async (ids: Id<"tickets">[]) => await t.mutation(api.agent.same, { token: staff, refs: await Promise.all(ids.map(ref)) });
  expect(await same([third, first])).toEqual({ title: TITLE, tickets: 3, customers: 2, added: 1 });
  expect(await same([first, third])).toMatchObject({ tickets: 3, added: 0 });
  await expect(same([first])).rejects.toThrow("INVALID_INPUT");
  const lone = await f.create(nok.token, "Login is slow");
  await f.join(lone, fourth);
  await expect(same([first, lone])).rejects.toThrow("SAME_ALREADY");
  await t.run(async ({ db }) => { await db.patch(fourth, { sharedId: undefined, projectId: f.otherProjectId, projectKey: "APP" }); });
  await expect(same([first, fourth])).rejects.toThrow("SAME_OTHER_PROJECT");
  await expect(t.mutation(api.agent.same, { token: nok.token, refs: [await ref(first), await ref(third)] })).rejects.toThrow();
});

test("Try again does not tick a Restricted Ticket for anybody: it is refused once, with that reason", async () => {
  const f = await setup();
  const { t, staff, first } = f;
  await f.press({ kind: "reply", body: WORDS }, [first]);
  await f.setCustomer(first, { businessId: f.dental });
  await f.goes();
  expect(await f.items()).toEqual({ [first]: "SAME_CUSTOMER_CHANGED" });
  const sendId = (await f.page()).send!.id;
  await f.restrict(first);
  await t.mutation(api.same.retry, { token: staff, sendId, ticketId: first });
  await f.goes();
  expect(await f.items()).toEqual({ [first]: "SAME_RESTRICTED" });
  expect(await f.messages(first)).toEqual([]);
  // Read, and pressed again.
  await t.mutation(api.same.retry, { token: staff, sendId, ticketId: first });
  await f.goes();
  expect(await f.messages(first)).toEqual([WORDS]);
});

test("the shared problem says how many steps are left, so Fixed for all can warn", async () => {
  const f = await setup();
  const { t, staff, first } = f;
  const row = await f.ticket(first);
  await t.mutation(api.steps.savePlan, { token: staff, ticket: formatTicketNumber(row.ticketNumber, row.projectKey), ...parsePlanFile({ screens: { parts: ["Totals", "Receipt"] } }) });
  const [one, two] = (await f.page()).tickets;
  expect(one.stepsLeft).toBeGreaterThan(0);
  expect(two.stepsLeft).toBeUndefined();
});

test("Tickets for no customer are never counted as 0 customers", async () => {
  const f = await setup();
  const { t, staff } = f;
  const one = await f.create(staff, "Kitchen screen stays black"), two = await f.create(staff, "Kitchen screen stays black after restart");
  const { sharedId } = await f.join(two, one);
  const third = await f.create(staff, "Kitchen screen stays black again");
  for (const mark of [
    (await t.query(api.same.get, { token: staff, sharedId }))!,
    (await t.query(api.tickets.getTicket, { token: staff, id: one }))!.same!,
    (await t.query(api.same.hint, { token: staff, ticketId: third }))!,
    (await t.query(api.same.suggest, { token: staff, ticketId: third })).find(offer => offer.kind === "shared")!,
  ]) expect(mark).not.toHaveProperty("customers");
});

test("a shared problem everybody was taken out of goes away with its words, once Undo is over", async () => {
  const f = await setup();
  const { t, staff, first, second, sharedId } = f;
  await f.press({ kind: "reply", body: WORDS });
  await f.goes();
  const rows = async () => await t.run(async ({ db }) => [(await db.query("sharedProblems").collect()).length, (await db.query("sharedSends").collect()).length]);
  const expire = async () => { await t.raw.mutation(internal.same.expire, {}); await f.goes(); };
  await t.mutation(api.same.leave, { token: staff, ticketIds: [first, second] });
  await expire();
  expect(await rows()).toEqual([1, 1]);
  vi.advanceTimersByTime(61 * 60_000);
  await t.run(({ db }) => db.patch(second, { sharedId, lifecycle: "archived" }));
  await expire();
  // An archived Ticket is in it still and can come back.
  expect(await rows()).toEqual([1, 1]);
  await t.run(({ db }) => db.patch(second, { sharedId: undefined }));
  vi.advanceTimersByTime(61 * 60_000);
  await expire();
  expect(await rows()).toEqual([0, 0]);
  expect(sharedId).toBeTruthy();
});

test("a deleted Ticket is left out of what was sent", async () => {
  const f = await setup();
  const { t, first, second } = f;
  await f.press({ kind: "reply", body: WORDS });
  await f.goes();
  await t.run(({ db }) => db.delete(second));
  expect((await f.page()).send!.items.map(item => item.ticketId)).toEqual([first]);
});

test("Fixed for all and a day ask again as they go out, like a reply", async () => {
  const f = await setup();
  const { t, projectId, first } = f;
  const day = nextWorkday(bangkokDay(Date.now()));
  for (const what of [{ kind: "fixed" as const }, { kind: "day" as const, day }]) {
    await f.press(what);
    await t.raw.mutation(internal.projects.setArchived, { projectId, archived: true });
    await f.goes();
    const sends = await t.run(({ db }) => db.query("sharedSends").collect());
    expect(sends.at(-1)!.items.map(item => item.why)).toEqual(["PROJECT_NOT_FOUND", "PROJECT_NOT_FOUND"]);
    await t.raw.mutation(internal.projects.setArchived, { projectId, archived: false });
  }
  expect(await f.ticket(first)).toMatchObject({ status: "new" });
  expect((await f.ticket(first)).plannedFor).toBeUndefined();
});

test("a Request the customer said no to is never part of Fixed for all", async () => {
  const f = await setup();
  const { t, first, second } = f;
  await t.run(({ db }) => db.patch(second, { kind: "request", status: "in_progress", quote: { no: { at: Date.now() } } }));
  expect((await f.page()).tickets.find(row => row.id === second)).toMatchObject({ declined: true });
  await f.press({ kind: "fixed", closing: { problem: "Blank paper.", changed: "Updated the driver." } });
  await f.goes();
  expect(await f.items()).toEqual({ [first]: "sent", [second]: "SAME_DECLINED" });
  expect((await f.ticket(second)).status).toBe("in_progress");
  expect(await f.messages(second)).toEqual([]);
});

test("a line that still waits says when it will be stuck, so an open page needs no new answer", async () => {
  const f = await setup();
  const sendId = await f.press({ kind: "reply", body: WORDS });
  const item = async () => (await f.page()).send!.items[0];
  // It can still be taken back.
  expect(await item()).toMatchObject({ state: "waiting", stuck: false });
  expect(await item()).not.toHaveProperty("stuckAt");
  await f.t.run(({ db }) => db.patch(sendId, { state: "going" }));
  const stuckAt = (await f.page()).send!.sendAt + 60_000;
  expect(await item()).toMatchObject({ stuck: false, stuckAt });
  vi.setSystemTime(stuckAt);
  expect(await item()).toMatchObject({ stuck: true, stuckAt });
  await f.t.run(async ({ db }) => db.patch(sendId, { items: (await db.get(sendId))!.items.map(row => ({ ...row, state: "sent" as const })) }));
  expect(await item()).toMatchObject({ state: "sent", stuck: false });
  expect(await item()).not.toHaveProperty("stuckAt");
});
