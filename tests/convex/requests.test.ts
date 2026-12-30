/** A Request: the price, the Owner's OK and the customer's yes. Made-up people only. */
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { bangkokDay } from "../../shared/planned-day";
import { customerTicketState } from "../../shared/ticket-state";
import { customersFixture } from "./customers-fixture";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2026, 10, 20, 3));
  vi.stubEnv("MEDIA_CLEANUP_ENABLED", "false");
  vi.stubEnv("LOCAL_FIXTURES_ENABLED", "true");
  vi.stubEnv("CONVEX_CLOUD_URL", "http://127.0.0.1:3212");
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

const AMOUNT = 48_250;
const price = { baht: AMOUNT, days: 5, gets: "A list of sales by day" };
const paginationOpts = { numItems: 30, cursor: null };

async function setup() {
  const f = await customersFixture();
  const { t, owner, staff, nok, projectId } = f;
  const id = await f.create(nok.token, "Sales by day", { kind: "request" });
  const ticket = async (ticketId = id) => await f.ticket(ticketId);
  const version = async (ticketId = id) => ({ id: ticketId, expectedVersion: (await ticket(ticketId)).version });
  const write = async (extra: Partial<typeof price> & { ok?: boolean } = {}, token = staff, ticketId = id) =>
    t.mutation(api.quotes.write, { token, ...await version(ticketId), ...price, ...extra });
  const ok = async (token = owner, ticketId = id) => t.mutation(api.quotes.ok, { token, ...await version(ticketId) });
  const start = async (token = staff, ticketId = id) => t.mutation(api.tickets.updateTicketStatus, { token, ...await version(ticketId), status: "in_progress" });
  const askId = async () => (await ticket()).quote!.askId!;
  let sequence = 0;
  const answer = async (token: string, yes: boolean, ask?: Id<"customerAsks">, note?: string) => {
    vi.advanceTimersByTime(1_000);
    return t.mutation(api.asks.answer, { token, id: ask ?? await askId(), requestId: `answer-${++sequence}`, answers: [{ questionId: "start", choices: [yes ? "yes" : "no"], ...(note ? { note } : {}) }] });
  };
  const staffItems = async (token: string) => (await t.query(api.staff_inbox.page, { token, projectId, paginationOpts })).page;
  return { ...f, id, ticket, version, write, ok, start, askId, answer, staffItems };
}

test("a Request starts once an Owner has said OK and its own person yes, and only they can", async () => {
  const f = await setup();
  const { t, owner, staff, nok, som, ploy, id } = f;
  await expect(f.start()).rejects.toThrow("PRICE_NOT_AGREED");
  await f.write();
  expect((await f.ticket()).okWaits).toBeDefined();
  // It stands in the Owner's Today, not yet started by anybody; a colleague sees it as any Ticket nobody has.
  const groups = async (token: string) => (await t.query(api.tickets.needsToday, { token, projectId: f.projectId, day: bangkokDay(Date.now()) }))
    .groups.map(group => [group.id, group.rows.map(row => row._id)]);
  expect(await groups(owner)).toEqual([["price", [id]]]);
  expect((await t.query(api.tickets.needsToday, { token: staff, projectId: f.projectId, day: bangkokDay(Date.now()), team: true })).groups.map(group => group.id)).toEqual(["nobody"]);
  // Staff cannot give the OK, by either way in; a customer cannot reach the price at all.
  await expect(f.ok(staff)).rejects.toThrow("OWNER_ONLY");
  await expect(f.write({ ok: true })).rejects.toThrow("OWNER_ONLY");
  await expect(f.ok(nok.token)).rejects.toThrow();
  await expect(t.query(api.quotes.forTicket, { token: nok.token, ticketId: id, today: Date.now() })).rejects.toThrow();
  expect(JSON.stringify(await t.query(api.tickets.getTicket, { token: nok.token, id }))).not.toContain(String(AMOUNT));

  await f.ok();
  expect((await f.ticket()).okWaits).toBeUndefined();
  // With the OK given it is one that nobody has, which everybody sees while the Project has no intake team.
  expect(await groups(owner)).toEqual([["nobody", [id]]]);
  const ask = await f.askId();
  // It is his turn and not hers: her list says whom it waits for, in the row and in the issue.
  const theirs = async (token: string) => [(await t.query(api.tickets.pageTickets, { token, projectId: f.projectId, lifecycle: "active", paginationOpts })).page.find(row => row._id === id)!, (await t.query(api.tickets.getTicket, { token, id }))!]
    .map(row => [row.openAsks!.map(open => open.theirs), customerTicketState(row)]);
  expect(await theirs(nok.token)).toEqual([[[undefined], "your_turn"], [[undefined], "your_turn"]]);
  expect(await theirs(som.token)).toEqual([[["nok"], "working"], [["nok"], "working"]]);
  // Neither yes nor no is a colleague's to say: they read who decides.
  for (const yes of [true, false]) await expect(f.answer(som.token, yes)).rejects.toThrow("PRICE_OWN_PERSON");
  expect(await t.query(api.asks.get, { token: som.token, id: ask })).toMatchObject({ ownOnly: true });
  expect((await f.ticket()).quote).not.toHaveProperty("no");
  await expect(f.answer(ploy.token, true)).rejects.toThrow();
  await expect(f.start()).rejects.toThrow("PRICE_NOT_AGREED");
  expect((await t.query(api.asks.get, { token: som.token, id: ask })).priceBy).toBeTruthy();
  await f.answer(nok.token, true);
  expect((await f.ticket()).quote!.yes).toMatchObject({ by: nok.id });
  await f.start();
  expect((await f.ticket()).status).toBe("in_progress");
});

test("a waiting price stays in the Owner's Today when the customer writes about it", async () => {
  const f = await setup();
  const { t, owner, staff, staffId, nok, projectId, id } = f;
  await t.mutation(api.ticket_routing.assign, { token: owner, ticketId: id, assignee: staffId, held: false, expectedVersion: (await f.ticket()).version });
  await f.write();
  await t.mutation(api.conversations.send, { token: nok.token, id, body: "How much will it be?", requestReply: false, requestId: "how-much", expectedVersion: (await f.ticket()).version });
  const groups = async (token: string, team: boolean) => (await t.query(api.tickets.needsToday, { token, projectId, day: bangkokDay(Date.now()), team }))
    .groups.map(group => [group.id, group.rows.map(row => row._id)]);
  expect(await groups(owner, false)).toEqual([["price", [id]]]);
  expect(await groups(owner, true)).toEqual([["price", [id]]]);
  expect(await groups(staff, true)).toEqual([["wrote", [id]]]);
  // With the OK given the customer is asked: nothing waits for the Owner, and the team has the last word.
  await f.ok();
  expect(await groups(owner, true)).toEqual([]);
});

test("a changed price needs both again, and the old question is taken back", async () => {
  const f = await setup();
  const { t, owner, nok } = f;
  await f.write({ ok: true }, owner);
  const first = await f.askId();
  await f.answer(nok.token, true);
  await f.write({ baht: AMOUNT + 500 });
  const after = await f.ticket();
  expect(after.quote).toMatchObject({ price: { baht: AMOUNT + 500 } });
  expect(after.quote).not.toHaveProperty("ok");
  expect(after.quote).not.toHaveProperty("yes");
  await expect(f.start()).rejects.toThrow("PRICE_NOT_AGREED");
  await f.ok();
  expect(await f.askId()).not.toBe(first);
  await expect(t.mutation(api.asks.answer, { token: nok.token, id: first, requestId: "late", answers: [{ questionId: "start", choices: ["yes"] }] })).rejects.toThrow();
});

test("an Owner asks for another price, or goes on without the marks and says why", async () => {
  const f = await setup();
  const { t, owner, staff, staffId } = f;
  await f.write();
  await t.mutation(api.quotes.change, { token: owner, ...await f.version(), line: "Two days are enough" });
  expect((await f.ticket()).okWaits).toBeUndefined();
  expect((await f.staffItems(staff)).some(item => item.kind === "price_change")).toBe(true);
  expect((await f.ticket()).quote!.price!.by).toBe(staffId);
  await expect(t.mutation(api.quotes.goOn, { token: staff, ...await f.version(), reason: "Agreed by phone" })).rejects.toThrow("OWNER_ONLY");
  await t.mutation(api.quotes.goOn, { token: owner, ...await f.version(), reason: "Agreed by phone" });
  await f.start();
  const events = await t.run(({ db }) => db.query("ticketEvents").collect());
  expect(events.some(event => event.after?.quote?.without?.reason === "Agreed by phone")).toBe(true);
});

test("Undo takes a step back, an Owner's only by an Owner, and never over a later answer", async () => {
  const f = await setup();
  const { t, owner, staff, nok } = f;
  const written = await f.write();
  await t.mutation(api.quotes.undo, { token: staff, eventId: written.eventId!, expectedVersion: written.version });
  expect((await f.ticket()).quote).toBeUndefined();
  expect((await f.ticket()).okWaits).toBeUndefined();
  await f.write();
  const given = await f.ok();
  const ask = await f.askId();
  await expect(t.mutation(api.quotes.undo, { token: staff, eventId: given.eventId!, expectedVersion: (await f.ticket()).version })).rejects.toThrow("OWNER_ONLY");
  await t.mutation(api.quotes.undo, { token: owner, eventId: given.eventId!, expectedVersion: (await f.ticket()).version });
  expect((await f.ticket()).quote).not.toHaveProperty("ok");
  expect((await t.run(({ db }) => db.get(ask)))!.state).toBe("withdrawn");
  const again = await f.ok();
  await f.answer(nok.token, true);
  await expect(t.mutation(api.quotes.undo, { token: owner, eventId: again.eventId!, expectedVersion: (await f.ticket()).version })).rejects.toThrow("PRICE_UNDO_UNAVAILABLE");
});

test("after a no, staff close it with the reason or write another price", async () => {
  const f = await setup();
  const { t, owner, staff, nok, id } = f;
  await f.write({ ok: true }, owner);
  await f.answer(nok.token, false, undefined, "Too much for now");
  expect((await f.ticket()).quote!.no).toMatchObject({ reason: "Too much for now" });
  await expect(f.start()).rejects.toThrow("PRICE_NOT_AGREED");
  await t.mutation(api.tickets.updateTicketStatus, { token: staff, ...await f.version(), status: "done", closing: { problem: "Sales by day", changed: "Too much for now" } });
  const closed = await f.ticket();
  expect(closed.status).toBe("done");
  // Nothing was made, so nothing is asked about being fixed.
  expect(closed.customerCheck).toBeUndefined();
  expect(await t.query(api.tickets.getTicket, { token: nok.token, id })).not.toHaveProperty("kind");
});

test("a Restricted Request stays with its own person", async () => {
  const f = await setup();
  const { t, owner, som, nok, id } = f;
  await f.restrict(id);
  await f.write({ ok: true }, owner);
  const ask = await f.askId();
  await expect(t.query(api.asks.get, { token: som.token, id: ask })).rejects.toThrow();
  await expect(f.answer(som.token, false, ask)).rejects.toThrow();
  await f.answer(nok.token, true);
});

test("a customer without a person is asked once one is chosen", async () => {
  const f = await setup();
  const { t, owner, staff, clinic, nok } = f;
  const id = await f.create(staff, "Menu photos", { kind: "request" });
  await f.setCustomer(id, { businessId: clinic });
  await f.write({ ok: true }, owner, id);
  expect((await f.ticket(id)).quote).not.toHaveProperty("askId");
  await expect(t.mutation(api.quotes.send, { token: staff, ...await f.version(id) })).rejects.toThrow("PRICE_NEEDS_PERSON");
  await expect(f.start(staff, id)).rejects.toThrow("PRICE_NOT_AGREED");
  await f.setCustomer(id, { businessId: clinic, personId: nok.id });
  await t.mutation(api.quotes.send, { token: staff, ...await f.version(id) });
  expect((await f.ticket(id)).quote!.askId).toBeDefined();
});

test("the amount stands in no list, alert, message or history that a customer's words reach", async () => {
  const f = await setup();
  const { t, owner, staff, nok, id, projectId } = f;
  await f.write();
  const alerts = await f.staffItems(owner);
  expect(alerts.some(item => item.kind === "price_ok")).toBe(true);
  await f.ok();
  await f.answer(nok.token, true);
  const amount = new RegExp(`${AMOUNT}|${AMOUNT.toLocaleString("en-US")}`);
  for (const seen of [
    alerts, await f.staffItems(owner), await f.staffItems(staff),
    await t.query(api.inbox.page, { token: nok.token, projectId, paginationOpts }),
    await t.query(api.conversations.page, { token: nok.token, id, paginationOpts }),
    await t.query(api.tickets.pageTicketActivity, { token: nok.token, id, paginationOpts }),
    await t.run(async ({ db }) => [await db.query("lineNews").collect(), await db.query("ticketMessages").collect()]),
  ]) expect(JSON.stringify(seen)).not.toMatch(amount);
});

test("staff filter the list by kind, and nobody's unchosen Ticket drops out of problems", async () => {
  const f = await setup();
  const { t, staff, nok, projectId, id } = f;
  const unchosen = await f.create(nok.token, "Printer stops");
  const list = async (kind: "problem" | "request") => (await t.query(api.tickets.pageStaffTickets, { token: staff, projectId, lifecycle: "active", rules: { kind: [kind] }, sort: "number", paginationOpts })).page.map(row => row._id);
  expect(await list("request")).toEqual([id]);
  expect(await list("problem")).toEqual([unchosen]);
  await expect(t.query(api.tickets.searchTickets, { token: nok.token, projectId, lifecycle: "active", search: "Sales", rules: { kind: ["request"] } })).rejects.toThrow("INVALID_INPUT");
});

test("Undo gives back the price question that was open, whatever step took it away", async () => {
  const f = await setup();
  const { t, owner, staff, staffId } = f;
  await f.write({ ok: true }, owner);
  const ask = await f.askId();
  const back = async (step: { eventId: Id<"ticketEvents"> | null; version: number }, token = owner) => {
    expect((await t.run(({ db }) => db.get(ask)))!.state).toBe("withdrawn");
    vi.advanceTimersByTime(1_000);
    await t.mutation(api.quotes.undo, { token, eventId: step.eventId!, expectedVersion: step.version });
    expect((await t.run(({ db }) => db.get(ask)))!.state).toBe("open");
    expect(await f.ticket()).toMatchObject({ status: "waiting", kind: "request", quote: { askId: ask } });
    vi.advanceTimersByTime(1_000);
  };
  vi.advanceTimersByTime(1_000);
  // A new price by staff, a change to Problem, going on without, and the Owner's "Save and ask".
  await back(await f.write({ baht: AMOUNT + 1 }, staff), staff);
  await back(await t.mutation(api.quotes.setKind, { token: owner, ...await f.version(), kind: "problem" }));
  await back(await t.mutation(api.quotes.goOn, { token: owner, ...await f.version(), reason: "Agreed by phone" }));
  await back(await f.write({ baht: AMOUNT + 2, ok: true }, owner));
  expect(staffId).toBeDefined();
  // The Undo under Questions still never asks an old price again.
  await f.write({ baht: AMOUNT + 3 });
  const old = (await t.run(({ db }) => db.get(ask)))!;
  await expect(t.mutation(api.asks.undoWithdraw, { token: staff, id: ask, withdrawnAt: old.withdrawnAt!, expectedVersion: (await f.ticket()).version })).rejects.toThrow("ASK_CONFLICT");
});

test("a yes on a priced page is no yes to the Request's price", async () => {
  const f = await setup();
  const { t, owner, staff, nok, id, projectId } = f;
  await f.write();
  const questions = [{ id: "start", prompt: "Go ahead with the plan?", answer: "one" as const, required: true, options: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }] }];
  const draft = await t.mutation(api.asks.saveDraft, { token: staff, ticketId: id, title: "Plan", questions, requestId: "plan" });
  await t.mutation(api.asks.send, { token: staff, id: draft.id, expectedRevision: draft.revision });
  await t.run(async ({ db }) => {
    const pageId = await db.insert("ticketPages", {
      ticketId: id, projectId, requestId: "page", actorRole: "staff", sessionId: (await db.query("sessionAdmissions").first())!._id,
      audience: "customer", template: "plan", title: "Plan", priced: true, folder: `pages/${"a".repeat(32)}/0123456789abcdef`, inputDigest: "digest", entryPath: "index.html",
      manifest: [], files: [], totalBytes: 1, state: "published", expiresAt: Date.now() * 2, publishedAt: Date.now(), createdAt: Date.now(), updatedAt: Date.now(),
    });
    await db.patch(draft.id, { pageId });
  });
  await f.answer(nok.token, true, draft.id);
  expect((await f.ticket()).quote).not.toHaveProperty("yes");
  await f.ok(owner);
  await expect(f.start()).rejects.toThrow("PRICE_NOT_AGREED");
});

test("another customer gets neither the yes nor the question, unless the same person goes with the Ticket", async () => {
  const f = await setup();
  const { t, owner, nok, som, ploy, clinic, dental, id } = f;
  await f.write({ ok: true }, owner);
  const ask = await f.askId();
  await f.answer(nok.token, true);
  // It keeps its customer and loses the person, then goes to another customer without one.
  await f.setCustomer(id, { businessId: clinic });
  expect((await f.ticket()).quote!.yes).toBeDefined();
  await f.setCustomer(id, { businessId: dental });
  const quote = (await f.ticket()).quote!;
  expect(quote).not.toHaveProperty("yes");
  expect(quote).not.toHaveProperty("askId");
  await expect(t.query(api.asks.get, { token: ploy.token, id: ask })).rejects.toThrow("ASK_UNAVAILABLE");
  const seen = [await t.query(api.asks.forTicket, { token: ploy.token, ticketId: id }), await t.query(api.conversations.page, { token: ploy.token, id, paginationOpts })];
  expect(JSON.stringify(seen)).not.toContain(String(AMOUNT));
  expect(JSON.stringify(seen)).not.toContain(ask);
  // Back with its own person, it is theirs to read again.
  await f.setCustomer(id, { businessId: clinic, personId: som.id });
  expect((await t.query(api.asks.get, { token: som.token, id: ask })).price!.baht).toBe(AMOUNT);
});

test("a no that an Owner went past, or that a yes followed, closes as fixed; a standing no does not", async () => {
  const f = await setup();
  const { t, owner, staff, nok, clinic, id, projectId } = f;
  const close = async () => t.mutation(api.tickets.updateTicketStatus, { token: staff, ...await f.version(), status: "done" });
  const fixedCount = async () => (await t.query(api.businesses.get, { token: staff, projectId, businessId: clinic }))!.fixed;
  await f.write({ ok: true }, owner);
  await f.answer(nok.token, false);
  await close();
  // Declined: not called fixed, not asked about, not counted.
  expect((await t.query(api.tickets.getTicket, { token: nok.token, id }))!).toMatchObject({ declined: true });
  expect(await fixedCount()).toBe(0);
  await t.mutation(api.tickets.updateTicketStatus, { token: staff, ...await f.version(), status: "new" });
  await t.mutation(api.quotes.goOn, { token: owner, ...await f.version(), reason: "Agreed by phone" });
  await close();
  expect((await f.ticket()).customerCheck).toBe("asked");
  expect(await t.query(api.tickets.getTicket, { token: nok.token, id })).not.toHaveProperty("declined");
  expect(await fixedCount()).toBe(1);
});

test("once a price is written only an Owner makes the Request a Problem, and never from the command line", async () => {
  const f = await setup();
  const { t, owner, staff, id } = f;
  const kind = async (token: string, value: "problem" | "request") => t.mutation(api.quotes.setKind, { token, ...await f.version(), kind: value });
  // Customers choose the wrong one easily: before a price anybody puts it right.
  await kind(staff, "problem");
  await kind(staff, "request");
  await f.write();
  await expect(kind(staff, "problem")).rejects.toThrow("OWNER_ONLY");
  const row = await f.ticket(id);
  const ref = `${row.projectKey}-${String(row.ticketNumber).padStart(4, "0")}`;
  for (const token of [staff, owner]) await expect(t.mutation(api.agent.change, { token, refs: [ref], kind: "problem" })).rejects.toMatchObject({ data: { code: "OWNER_ONLY" } });
  await kind(owner, "problem");
  expect((await f.ticket()).kind).toBe("problem");
});

test("Undo of a customer change gives back the yes or the open question, or is refused", async () => {
  const f = await setup();
  const { t, owner, staff, nok, dental, id } = f;
  const move = async () => {
    vi.advanceTimersByTime(1_000);
    const done = await f.setCustomer(id, { businessId: dental });
    vi.advanceTimersByTime(1_000);
    return () => t.mutation(api.businesses.undoTicketCustomer, { token: staff, eventId: done.eventId!, expectedVersion: done.version });
  };
  await f.write({ ok: true }, owner);
  const ask = await f.askId();
  // The open question.
  await (await move())();
  expect(await f.ticket()).toMatchObject({ status: "waiting", quote: { askId: ask } });
  expect((await t.run(({ db }) => db.get(ask)))!.state).toBe("open");
  // The yes.
  await f.answer(nok.token, true);
  await (await move())();
  expect((await f.ticket()).quote).toMatchObject({ askId: ask, yes: { by: nok.id } });
  expect((await t.run(({ db }) => db.get(ask)))!.lockedAt).toBeUndefined();
  // Something was written in between: nothing is handed back, and the price has to be asked again.
  const undo = await move();
  await f.write({ baht: AMOUNT + 1 });
  await expect(undo()).rejects.toThrow(/CUSTOMER_UNDO_UNAVAILABLE_SAID|VERSION_CONFLICT/);
  expect((await f.ticket()).quote).not.toHaveProperty("yes");
});

test("a new person of the same customer hears of the open price question, once", async () => {
  const f = await setup();
  const { t, owner, nok, som, clinic, id, projectId } = f;
  await f.write({ ok: true }, owner);
  const heard = async () => (await t.query(api.inbox.page, { token: som.token, projectId, paginationOpts })).page.filter(item => item.kind === "ask").length;
  const before = await heard();
  await f.setCustomer(id, { businessId: clinic, personId: som.id });
  expect(await heard()).toBe(before + 1);
  await f.setCustomer(id, { businessId: clinic, personId: nok.id });
  await f.setCustomer(id, { businessId: clinic, personId: som.id });
  expect(await heard()).toBe(before + 1);
});

test("a Request closed after a no is in no version's fixes, and its line is only the reason", async () => {
  const f = await setup();
  const { t, owner, staff, nok, id, projectId } = f;
  await t.mutation(api.versions.add, { token: staff, projectId, name: "26.11.01", day: Date.now() });
  await f.write({ ok: true }, owner);
  await f.answer(nok.token, false);
  const row = await f.ticket();
  await t.mutation(api.agent.change, { token: staff, refs: [`${row.projectKey}-${String(row.ticketNumber).padStart(4, "0")}`], status: "done", fixedIn: "26.11.01",
    closing: { problem: "Sales by day", changed: "Too much for now" } });
  expect((await t.query(api.versions.list, { token: staff, projectId })).versions[0].fixes).toBe(0);
  const read = await t.query(api.closings.forTicket, { token: nok.token, ticketId: id });
  expect(read).toMatchObject({ declined: true, changed: "Too much for now" });
  expect(read).not.toHaveProperty("version");
});

test("an Undo of a price is refused once the Ticket went to another customer, so the old one's yes does not come back", async () => {
  const f = await setup();
  const { t, owner, staff, nok } = f;
  await f.write({ ok: true }, owner);
  await f.answer(nok.token, true);
  vi.advanceTimersByTime(1_000);
  const { eventId } = await f.write({ baht: 60_000 });
  vi.advanceTimersByTime(1_000);
  await f.setCustomer(f.id, { businessId: f.dental, personId: f.ploy.id });
  vi.advanceTimersByTime(1_000);
  await expect(t.mutation(api.quotes.undo, { token: staff, eventId: eventId!, expectedVersion: (await f.ticket()).version })).rejects.toThrow("PRICE_UNDO_UNAVAILABLE");
  expect((await f.ticket()).quote?.yes).toBeUndefined();
  await expect(f.start()).rejects.toThrow("PRICE_NOT_AGREED");
});

test("resolving several at once gives a Request the customer said no to neither the lines nor the version of the fix", async () => {
  const f = await setup();
  const { t, owner, staff, nok, projectId } = f;
  const lines = { problem: "The list was missing", changed: "The list is there now" };
  await t.mutation(api.versions.add, { token: staff, projectId, name: "26.11.01", day: bangkokDay(Date.now()) });
  await f.write({ ok: true }, owner);
  await f.answer(nok.token, false);
  const other = await f.create(nok.token, "Printer stops");
  const tickets = await Promise.all([f.id, other].map(async id => ({ id, version: (await f.ticket(id)).version })));
  await t.mutation(api.tickets.changeMany, { token: staff, tickets, status: "done", closing: lines, fixedIn: "26.11.01" });
  expect((await f.ticket()).status).toBe("done");
  const read = async (ticketId: Id<"tickets">) => await t.query(api.closings.forTicket, { token: nok.token, ticketId });
  expect((await read(f.id))?.changed).toBeUndefined();
  expect(await read(other)).toMatchObject({ changed: lines.changed, version: "26.11.01" });
  expect(await t.run(({ db }) => db.query("versionFixes").withIndex("by_ticket", q => q.eq("ticketId", f.id)).collect())).toEqual([]);
});

test("a version counts a resolved Ticket by what it is now, also after its kind was changed", async () => {
  const f = await setup();
  const { t, owner, staff, nok, projectId } = f;
  await t.mutation(api.versions.add, { token: staff, projectId, name: "26.11.01", day: bangkokDay(Date.now()) });
  const count = async () => (await t.query(api.versions.list, { token: staff, projectId })).versions[0]!.fixes ?? 0;
  const setKind = async (kind: "problem" | "request") => await t.mutation(api.quotes.setKind, { token: owner, ...await f.version(), kind });
  await f.write({ ok: true }, owner);
  await f.answer(nok.token, false);
  await t.mutation(api.tickets.updateTicketStatus, { token: staff, ...await f.version(), status: "done", fixedIn: "26.11.01" });
  expect(await count()).toBe(0);
  await setKind("problem");
  expect(await count()).toBe(1);
  await setKind("request");
  expect(await count()).toBe(0);
});
