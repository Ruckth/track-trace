/** What was said for one customer stays with it: the Undo of a change, a person who moves, and whose words a reader sees. */
import { expect, test, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { readersFixture, setupReaders } from "./customers-readers-fixture";

setupReaders();

const paginationOpts = { numItems: 30, cursor: null };

async function fixture() {
  const f = await readersFixture(), { t, owner, staff, projectId } = f;
  /** A Ticket of Nok that staff gave to Ploy of the other customer a moment ago, and its Undo. */
  const given = async (prepare?: (id: Id<"tickets">) => Promise<unknown>) => {
    const id = await f.create(f.nok.token);
    await prepare?.(id);
    f.tick();
    const { eventId } = await f.setCustomer(id, { businessId: f.dental, personId: f.ploy.id });
    f.tick();
    const undo = async () => await t.mutation(api.businesses.undoTicketCustomer, { token: staff, eventId: eventId!, expectedVersion: (await f.ticket(id)).version });
    return { id, undo };
  };
  const status = async (id: Id<"tickets">, next: "in_progress" | "done") =>
    await t.mutation(api.tickets.updateTicketStatus, { token: staff, id, status: next, expectedVersion: (await f.ticket(id)).version });
  const move = async (personId: Id<"customers">, businessId: Id<"businesses">, bring = false) => { f.tick(); await t.mutation(api.businesses.movePerson, { token: owner, projectId, personId, to: { businessId }, bring }); };
  const settle = () => t.finishAllScheduledFunctions(vi.runAllTimers);
  const stays = (personId: Id<"customers">, token = owner) => t.query(api.businesses.moveStays, { token, projectId, personId });
  return { ...f, given, status, move, settle, stays };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;

test("an Undo gives a Ticket back only while nobody said or changed anything on it", async () => {
  const f = await fixture(), { t, owner, staff, nok, ploy } = f;
  const asked: { askId?: Id<"customerAsks"> } = {};
  const said: Record<string, { before?: (id: Id<"tickets">) => Promise<unknown>; then: (id: Id<"tickets">) => Promise<unknown> }> = {
    "the new customer wrote": { then: id => f.say(ploy.token, id, "Our alarm code is 4417") },
    "staff wrote": { then: id => f.say(owner, id, "Your safe opens on Friday") },
    "staff asked": { then: id => f.yesNo(id) },
    "a question from before was answered": { before: async id => { asked.askId = await f.yesNo(id); }, then: () => f.answer(ploy.token, asked.askId!, [{ questionId: "q1", choices: ["no"] }]) },
    "the answer was taken back again": { before: async id => { asked.askId = await f.yesNo(id); }, then: async () => { await f.answer(ploy.token, asked.askId!, [{ questionId: "q1", choices: ["no"] }]); await t.mutation(api.asks.retract, { token: ploy.token, id: asked.askId! }); } },
    "a page was shared": { then: id => f.publish(id) },
    "the new customer said that it is fixed": { before: id => f.status(id, "done"), then: async id => t.mutation(api.asks.confirmFixed, { token: ploy.token, ticketId: id, fixed: true, expectedVersion: (await f.ticket(id)).version }) },
    "the words were changed": { then: async id => t.mutation(api.tickets.editTicket, { token: ploy.token, id, title: "Payroll printer", description: "", expectedVersion: (await f.ticket(id)).version }) },
    "the status was changed": { then: id => f.status(id, "in_progress") },
  };
  for (const [name, { before, then }] of Object.entries(said)) {
    const { id, undo } = await f.given(before);
    await then(id);
    await expect(undo(), name).rejects.toThrow("CUSTOMER_UNDO_UNAVAILABLE_SAID");
    expect([(await f.ticket(id)).ownerCustomerId, await f.reads(nok.token, id), await f.reads(ploy.token, id)], name).toEqual([ploy.id, false, true]);
    // The usual change is still there for staff. It asks first, and nobody is surprised by who reads what.
    await f.setCustomer(id, { businessId: f.clinic, personId: nok.id });
    expect(await f.reads(nok.token, id), name).toBe(true);
  }
  // Everything from before the change was the first customer's already, so it does not stand in the way.
  const { id, undo } = await f.given(async id => { await f.say(nok.token, id, "Mine"); await f.publish(id); await f.answer(nok.token, await f.yesNo(id), [{ questionId: "q1", choices: ["no"] }]); });
  await undo();
  expect([await f.reads(nok.token, id), await f.reads(ploy.token, id)]).toEqual([true, false]);
  // Reading it is not saying anything.
  const looked = await f.given();
  await f.thread(ploy.token, looked.id); await f.thread(staff, looked.id);
  await looked.undo();
});

test("a person takes along only Tickets on which nobody else of the old customer said anything", async () => {
  const f = await fixture(), { t, staff, nok, som, ploy, clinic, dental } = f;
  const make = async (title: string, then?: (id: Id<"tickets">) => Promise<unknown>) => { const id = await f.create(som.token, title); await then?.(id); return id; };
  const own = await make("Mine", async id => { await f.say(som.token, id, "Hello"); await f.say(f.owner, id, "On it"); });
  const looked = await make("Only read by Nok", id => f.thread(nok.token, id));
  const wrote = await make("Nok wrote", id => f.say(nok.token, id, "Nok's private words"));
  const answered = await make("Nok answered", async id => f.answer(nok.token, await f.yesNo(id), [{ questionId: "q1", choices: ["yes"] }]));
  const edited = await make("Nok changed the words", async id => t.mutation(api.tickets.editTicket, { token: nok.token, id, title: "Payroll printer", description: "", expectedVersion: (await f.ticket(id)).version }));
  const confirmed = await make("Nok said it is fixed", async id => { await f.status(id, "done"); await t.mutation(api.asks.confirmFixed, { token: nok.token, ticketId: id, fixed: true, expectedVersion: (await f.ticket(id)).version }); });
  // Sent by Nok, and Som's since staff said so.
  const sent = await f.create(nok.token, "Nok sent this");
  await f.setCustomer(sent, { businessId: clinic, personId: som.id });
  const stay = [wrote, answered, edited, confirmed, sent];

  expect(await f.stays(som.id)).toEqual({ count: 5, more: false, chats: false });
  await expect(f.stays(som.id, staff)).rejects.toThrow("OWNER_ONLY");
  await expect(f.stays(som.id, nok.token)).rejects.toThrow("STAFF_ONLY");

  await f.move(som.id, dental, true); await f.settle();
  for (const id of [own, looked]) expect([(await f.ticket(id)).businessId, await f.reads(som.token, id), await f.reads(ploy.token, id), await f.reads(nok.token, id)]).toEqual([dental, true, true, false]);
  for (const id of stay) expect([(await f.ticket(id)).businessId, await f.reads(som.token, id), await f.reads(ploy.token, id), await f.reads(nok.token, id)]).toEqual([clinic, false, false, true]);
  await f.countsAgree();
  // One of them by hand, as before: staff are asked first and then it is the new customer's.
  await f.setCustomer(wrote, { businessId: dental, personId: som.id });
  expect([await f.reads(som.token, wrote), await f.reads(nok.token, wrote)]).toEqual([true, false]);
});

test("a second move waits for the first one, so no Ticket is left halfway", async () => {
  const f = await fixture(), { t, som, clinic, dental } = f, ids: Id<"tickets">[] = [];
  for (let index = 0; index < 45; index++) ids.push(await f.create(som.token, `Issue ${index}`));
  const third = await f.business("Café Nine");
  await f.move(som.id, dental, true);
  for (const bring of [true, false]) await expect(f.move(som.id, third, bring)).rejects.toThrow("CUSTOMER_MOVE_RUNNING");
  await f.settle();
  const at = async () => [...new Set(await Promise.all(ids.map(async id => (await f.ticket(id)).businessId)))];
  expect(await at()).toEqual([dental]);
  await f.move(som.id, third, true); await f.settle();
  expect(await at()).toEqual([third]);
  expect(await f.reads(som.token, ids[44])).toBe(true);
  // One that stopped for good, with its job lost, is no reason to keep the person where they are for ever.
  await t.run(({ db }) => db.patch(som.id, { movingSince: Date.now() }));
  await expect(f.move(som.id, clinic)).rejects.toThrow("CUSTOMER_MOVE_RUNNING");
  vi.advanceTimersByTime(11 * 60_000);
  await f.move(som.id, clinic);
  expect((await t.run(({ db }) => db.get(som.id)))!.businessId).toBe(clinic);
  await f.countsAgree();
});

/** Who a reader is told wrote each message, the oldest first: `undefined` is they themselves, "" somebody else. */
const writers = async (f: Fixture, token: string, id: Id<"tickets">) => (await f.thread(token, id)).filter(row => row.role === "customer").map(row => row.by).reverse();

test("words of somebody who moved away, or of the customer before, are never the reader's own", async () => {
  const f = await fixture(), { t, owner, nok, som, ploy, dental } = f;
  const id = await f.create(nok.token, "Printer stops", { description: "The one by the door" });
  await f.say(som.token, id, "Som wrote this");
  const askId = await f.yesNo(id);
  await f.answer(som.token, askId, [{ questionId: "q1", choices: ["yes"] }]);
  const answeredBy = async (token: string) => (await t.query(api.asks.get, { token, id: askId })).by;
  expect([await writers(f, nok.token, id), await answeredBy(nok.token)]).toEqual([["som"], "som"]);
  await f.move(som.id, dental);
  expect([await writers(f, nok.token, id), await answeredBy(nok.token)]).toEqual([[""], ""]);

  // Given to the other customer: Ploy reads all of it, also the first words, as somebody else's.
  await f.say(nok.token, id, "Nok wrote this");
  await f.setCustomer(id, { businessId: dental, personId: ploy.id });
  const seen = async (who: { token: string }) => {
    const detail = (await t.query(api.tickets.getTicket, { token: who.token, id }))!, [row] = await f.list(who.token);
    expect([row.sentBy, row.latestReply?.by]).toEqual([detail.sentBy, detail.latestReply?.by]);
    return { first: detail.sentBy, latest: detail.latestReply?.by, thread: await writers(f, who.token, id) };
  };
  // Som is their colleague now, so of Som they learn the name again.
  expect([await seen(ploy), await answeredBy(ploy.token)]).toEqual([{ first: "", latest: "", thread: ["som", ""] }, "som"]);
  expect(await seen(som)).toEqual({ first: "", latest: "", thread: [undefined, ""] });
  const everything = JSON.stringify([await t.query(api.tickets.getTicket, { token: ploy.token, id }), await f.thread(ploy.token, id), await f.list(ploy.token), await t.query(api.asks.get, { token: ploy.token, id: askId })]);
  expect(everything).not.toMatch(/nok"/);
  expect(everything).not.toContain(nok.id);
  await f.say(ploy.token, id, "Ploy wrote this");
  expect((await seen(ploy)).thread).toEqual(["som", "", undefined]);
  // Staff read every name.
  expect(await writers(f, owner, id)).toEqual(["som", "nok", undefined]);
});

test("a yes to a price from the customer before is not shown as the reader's own", async () => {
  const f = await fixture(), { t, nok, ploy, dental } = f, id = await f.create(nok.token), pageId = await f.publish(id);
  const askId = (await t.run(({ db }) => db.query("customerAsks").filter(q => q.eq(q.field("pageId"), pageId)).unique()))!._id;
  await f.answer(nok.token, askId, [{ questionId: "start", choices: ["yes"] }]);
  await f.setCustomer(id, { businessId: dental, personId: ploy.id });
  expect(await t.query(api.asks.get, { token: ploy.token, id: askId })).toMatchObject({ state: "answered", by: "" });
});

test("news of a Ticket without a person reaches the people who are there, past any number of former ones", async () => {
  const f = await fixture(), { t, staff, projectId } = f, big = await f.business("Café Nine");
  await t.run(async ({ db }) => {
    const { _id, _creationTime: _, ...row } = (await db.get(f.nok.id))!;
    const { _id: __, _creationTime: ___, ...member } = (await db.query("projectMembers").withIndex("by_project", q => q.eq("projectId", projectId).eq("customerId", _id)).unique())!;
    for (let index = 0; index < 120; index++) {
      // Half of them are disabled, and half have left the Project.
      const customerId = await db.insert("customers", { ...row, username: `former${index}`, displayName: `Former ${index}`, status: index % 2 ? "disabled" : "active", businessId: big });
      if (index % 2) await db.insert("projectMembers", { ...member, customerId });
    }
  });
  const last = await f.person("last", big), id = await f.create(staff, "Reader", { customer: { businessId: big } });
  await f.say(f.owner, id, "Is it fixed?");
  expect(await f.alerts(last.token, id)).toEqual(["reply"]);
});

test("one Ticket is marked read without looking through all the others", async () => {
  const f = await fixture(), { t, projectId, nok } = f, id = await f.create(nok.token, "The oldest");
  await f.say(f.owner, id, "Hello");
  await t.run(async ({ db }) => {
    const { _id: _, _creationTime: __, ...item } = (await db.query("customerInbox").withIndex("by_ticket", q => q.eq("ticketId", id)).first())!;
    const { _id: ___, _creationTime: ____, ...row } = (await db.get(id))!;
    for (let index = 0; index < 250; index++) await db.insert("customerInbox", { ...item, ticketId: await db.insert("tickets", { ...row, ticketNumber: 1_000 + index }) });
  });
  expect(await t.mutation(api.inbox.markTicketRead, { token: nok.token, ticketId: id })).toBe(true);
  const unread = await t.run(({ db }) => db.query("customerInbox").filter(q => q.eq(q.field("readAt"), undefined)).collect());
  expect([unread.length, unread.some(item => item.ticketId === id)]).toEqual([250, false]);
  expect((await t.query(api.inbox.page, { token: nok.token, projectId, paginationOpts })).page.length).toBeGreaterThan(0);
});

test("the Owner finds everybody of a customer, also by username and when disabled, and staff choose only from who is there", async () => {
  const f = await fixture(), { t, owner, staff, projectId, nok, som, clinic } = f;
  await t.mutation(api.identity.setCustomerAccess, { token: owner, customerId: som.id, status: "disabled" });
  await t.run(({ db }) => db.patch(nok.id, { displayName: "Front desk" }));
  const people = async (everybody?: boolean) => (await t.query(api.businesses.list, { token: staff, projectId, everybody })).customers.find(row => row.businessId === clinic)!.people;
  expect(await people()).toEqual([{ personId: nok.id, name: "Front desk" }]);
  expect(await people(true)).toEqual(expect.arrayContaining([{ personId: nok.id, name: "Front desk", username: "nok" }, { personId: som.id, name: "som", username: "som", disabled: true }]));
});
