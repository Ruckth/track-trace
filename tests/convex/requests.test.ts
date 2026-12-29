/** A Request: the price, the Owner's OK and the customer's yes. Made-up people only. */
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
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
  expect((await t.query(api.quotes.waiting, { token: owner })).map(row => row.id)).toEqual([id]);
  // Staff cannot give the OK, by either way in; a customer cannot reach the price at all.
  await expect(f.ok(staff)).rejects.toThrow("OWNER_ONLY");
  await expect(f.write({ ok: true })).rejects.toThrow("OWNER_ONLY");
  await expect(f.ok(nok.token)).rejects.toThrow();
  await expect(t.query(api.quotes.forTicket, { token: nok.token, ticketId: id, today: Date.now() })).rejects.toThrow();
  expect(JSON.stringify(await t.query(api.tickets.getTicket, { token: nok.token, id }))).not.toContain(String(AMOUNT));

  await f.ok();
  expect((await f.ticket()).okWaits).toBeUndefined();
  const ask = await f.askId();
  await expect(f.answer(som.token, true)).rejects.toThrow("PRICE_OWN_PERSON");
  await expect(f.answer(ploy.token, true)).rejects.toThrow();
  await expect(f.start()).rejects.toThrow("PRICE_NOT_AGREED");
  expect((await t.query(api.asks.get, { token: som.token, id: ask })).priceBy).toBeTruthy();
  await f.answer(nok.token, true);
  expect((await f.ticket()).quote!.yes).toMatchObject({ by: nok.id });
  await f.start();
  expect((await f.ticket()).status).toBe("in_progress");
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
  const list = async (kind: "problem" | "request") => (await t.query(api.tickets.pageTickets, { token: staff, projectId, lifecycle: "active", kind, paginationOpts })).page.map(row => row._id);
  expect(await list("request")).toEqual([id]);
  expect(await list("problem")).toEqual([unchosen]);
  await expect(t.query(api.tickets.pageTickets, { token: nok.token, projectId, lifecycle: "active", kind: "request", paginationOpts })).rejects.toThrow("INVALID_INPUT");
});
