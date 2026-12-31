import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { customersFixture } from "./customers-fixture";
import { fixtures } from "./identity-harness";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2026, 10, 20, 3));
  vi.stubEnv("MEDIA_CLEANUP_ENABLED", "false");
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

test("a colleague reads and changes a Ticket, another customer does not, and a Restricted one stays with its person", async () => {
  const { t, nok, som, ploy, create, reads, restrict, ticket, clinic } = await customersFixture();
  const id = await create(nok.token);
  expect(await ticket(id)).toMatchObject({ businessId: clinic, ownerCustomerId: nok.id, origin: "customer" });
  expect([await reads(nok.token, id), await reads(som.token, id), await reads(ploy.token, id)]).toEqual([true, true, false]);
  await t.mutation(api.tickets.editTicket, { token: som.token, id, title: "Printer stops at noon", description: "", expectedVersion: 0 });
  await expect(t.mutation(api.tickets.editTicket, { token: ploy.token, id, title: "No", description: "", expectedVersion: 1 })).rejects.toThrow("TICKET_UNAVAILABLE");
  await restrict(id);
  expect([await reads(nok.token, id), await reads(som.token, id), await reads(ploy.token, id)]).toEqual([true, false, false]);
  await expect(t.mutation(api.tickets.editTicket, { token: som.token, id, title: "No", description: "", expectedVersion: 1 })).rejects.toThrow("TICKET_UNAVAILABLE");
});

test("staff set, change and undo the customer, and whoever could read it before no longer can", async () => {
  const { t, staff, nok, som, ploy, create, reads, setCustomer, ticket, clinic, dental, open, countsAgree } = await customersFixture();
  const id = await create(staff);
  expect(await ticket(id)).not.toHaveProperty("businessId");
  expect(await reads(nok.token, id)).toBe(false);

  // A customer without a person: everybody of it reads, and it can still be Restricted for nobody.
  await setCustomer(id, { businessId: clinic });
  expect([await reads(nok.token, id), await reads(som.token, id), await reads(ploy.token, id)]).toEqual([true, true, false]);
  const { eventId, version } = await setCustomer(id, { businessId: dental, personId: ploy.id });
  expect([await reads(nok.token, id), await reads(som.token, id), await reads(ploy.token, id)]).toEqual([false, false, true]);
  expect([await open(clinic), await open(dental)]).toEqual([0, 1]);

  const history = await t.query(api.tickets.listTicketActivity, { token: staff, id });
  expect(history[0]).toMatchObject({ action: "customer_changed", customers: { before: "Baan Suan Clinic", after: "Rim Nam Dental · ploy" } });
  // Whoever has it now does not learn who had it.
  const theirs = await t.query(api.tickets.listTicketActivity, { token: ploy.token, id });
  expect(theirs.map(event => event.action)).toEqual(["created"]);
  expect(JSON.stringify(theirs)).not.toContain(clinic);
  const paged = await t.query(api.tickets.pageTicketActivity, { token: ploy.token, id, paginationOpts: { numItems: 20, cursor: null } });
  expect(paged.page.map(event => event.action)).toEqual(["created"]);

  await t.mutation(api.businesses.undoTicketCustomer, { token: staff, eventId: eventId!, expectedVersion: version });
  expect(await ticket(id)).toMatchObject({ businessId: clinic });
  expect(await ticket(id)).not.toHaveProperty("ownerCustomerId");
  await expect(t.mutation(api.businesses.undoTicketCustomer, { token: staff, eventId: eventId!, expectedVersion: version + 1 })).rejects.toThrow("CUSTOMER_UNDO_UNAVAILABLE");
  await countsAgree();
});

test("a Ticket names only people of its customer, and one with a conversation keeps a customer", async () => {
  const { t, staff, nok, ploy, create, setCustomer, clinic, dental } = await customersFixture();
  const id = await create(staff);
  await expect(setCustomer(id, { businessId: dental, personId: nok.id })).rejects.toThrow("PERSON_OF_ANOTHER_CUSTOMER");
  await expect(setCustomer(id, { businessId: clinic }, nok.token)).rejects.toThrow("STAFF_ONLY");
  await setCustomer(id, { businessId: dental, personId: ploy.id });
  await setCustomer(id, null);
  await setCustomer(id, { businessId: dental, personId: ploy.id });
  await t.mutation(api.conversations.send, { token: ploy.token, id, body: "Still stops.", requestReply: false, requestId: "said" });
  await expect(setCustomer(id, null)).rejects.toThrow("TICKET_NEEDS_CUSTOMER");
  await expect(setCustomer(await create(nok.token), null)).rejects.toThrow("TICKET_NEEDS_CUSTOMER");
});

test("a new customer by name is made once, and its undo takes it off the list again", async () => {
  const { t, staff, projectId, create, setCustomer, ticket, business } = await customersFixture();
  const id = await create(staff);
  const names = async () => (await t.query(api.businesses.list, { token: staff, projectId })).customers.map(row => row.name);
  await expect(setCustomer(id, { name: "  baan  SUAN clinic " })).rejects.toThrow("CUSTOMER_NAME_TAKEN");
  await expect(setCustomer(id, { name: " " })).rejects.toThrow("INVALID_CUSTOMER_NAME");
  const { eventId, version } = await setCustomer(id, { name: "Café  Nine" });
  expect(await names()).toEqual(["Baan Suan Clinic", "Café Nine", "Rim Nam Dental"]);
  await t.mutation(api.businesses.undoTicketCustomer, { token: staff, eventId: eventId!, expectedVersion: version });
  expect(await names()).toEqual(["Baan Suan Clinic", "Rim Nam Dental"]);
  expect(await ticket(id)).not.toHaveProperty("businessId");
  // The name is free again, because nobody and nothing is left of it.
  expect(await business("Café Nine")).toBeTruthy();
  expect(await names()).toEqual(["Baan Suan Clinic", "Café Nine", "Rim Nam Dental"]);
});

test("a moved, removed or disabled person stops reading at once, and only the Owner moves", async () => {
  const { t, owner, staff, projectId, nok, som, create, reads, setCustomer, clinic, dental, ticket, countsAgree } = await customersFixture();
  const id = await create(som.token, "Som sent this");
  const move = (token: string, personId = som.id, bring = false, to: { businessId: typeof dental } | { name: string } = { businessId: dental }) =>
    t.mutation(api.businesses.movePerson, { token, projectId, personId, to, bring });
  await expect(move(staff)).rejects.toThrow("OWNER_ONLY");
  await expect(move(nok.token)).rejects.toThrow("STAFF_ONLY");
  await move(owner);
  // Also what they sent themselves, Restricted or not: it belongs to the customer they left.
  expect([await reads(som.token, id), await reads(nok.token, id)]).toEqual([false, true]);
  expect(await ticket(id)).toMatchObject({ businessId: clinic, ownerCustomerId: som.id });
  await t.run(({ db }) => db.patch(id, { routingClassification: { restricted: true, reviewed: true } }));
  expect([await reads(som.token, id), await reads(nok.token, id)]).toEqual([false, false]);
  await expect(setCustomer(id, { businessId: clinic, personId: som.id })).rejects.toThrow("PERSON_OF_ANOTHER_CUSTOMER");
  await move(owner, som.id, false, { businessId: clinic });
  expect(await reads(som.token, id)).toBe(true);
  await t.mutation(api.projects.removeProjectMember, { token: owner, projectId, customerId: som.id });
  expect(await reads(som.token, id)).toBe(false);
  await t.mutation(api.identity.setCustomerAccess, { token: owner, customerId: nok.id, status: "disabled" });
  await expect(t.query(api.tickets.getTicket, { token: nok.token, id })).rejects.toThrow("SESSION_EXPIRED");
  await countsAgree();
});

test("what a person sent goes along when the Owner says so, each Ticket with its own line in the history", async () => {
  const { t, owner, projectId, som, nok, ploy, create, reads, dental, clinic, ticket, open, countsAgree } = await customersFixture();
  const ids = [];
  for (let index = 0; index < 23; index++) ids.push(await create(som.token, `Issue ${index}`));
  const left = await create(nok.token);
  await t.mutation(api.businesses.movePerson, { token: owner, projectId, personId: som.id, to: { businessId: dental }, bring: true });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  for (const id of ids) expect(await ticket(id)).toMatchObject({ businessId: dental, ownerCustomerId: som.id });
  expect([await reads(som.token, ids[22]), await reads(ploy.token, ids[22]), await reads(nok.token, ids[22])]).toEqual([true, true, false]);
  expect((await ticket(left)).businessId).toBe(clinic);
  expect([await open(clinic), await open(dental)]).toEqual([1, 23]);
  const history = await t.query(api.tickets.listTicketActivity, { token: owner, id: ids[0] });
  expect(history[0]).toMatchObject({ action: "customer_changed", customers: { before: "Baan Suan Clinic · som", after: "Rim Nam Dental · som" } });
  await countsAgree();
});

test("an invitation link adds to its customer, makes one without, and never moves anybody", async () => {
  const { t, person, join, nok, ploy, clinic, dental, otherProjectId } = await customersFixture();
  const of = async (id: typeof nok.id) => (await t.run(({ db }) => db.get(id)))!.businessId;
  expect([await of(nok.id), await of(ploy.id)]).toEqual([clinic, dental]);
  const alone = await person("cafe");
  const own = await t.run(async ({ db }) => db.get((await db.get(alone.id))!.businessId!));
  expect(own).toMatchObject({ name: "cafe", madeFor: alone.id });
  await expect(join(ploy.token, clinic, otherProjectId)).rejects.toThrow("INVITE_OTHER_CUSTOMER");
  expect(await of(ploy.id)).toBe(dental);
  expect(await t.run(({ db }) => db.query("projectMembers").withIndex("by_project", q => q.eq("projectId", otherProjectId)).collect())).toEqual([]);
  // The same customer in one more Project, and a link that names nobody, both keep it.
  await join(ploy.token, undefined, otherProjectId);
  expect(await of(ploy.id)).toBe(dental);
});

test("a row before the backfill behaves as today, and the backfill may stop and start anywhere", async () => {
  const { t, projectId, staff, clinic, nok, create, reads, setCustomer, open, countsAgree } = await customersFixture();
  // Two people from before there were customers, both in the Project.
  const old = await t.mutation(fixtures.customer, { username: "cafenine", projectIds: [projectId] });
  const other = await t.mutation(fixtures.customer, { username: "gardencafe", projectIds: [projectId] });
  const ids: Id<"tickets">[] = [];
  for (let index = 0; index < 45; index++) ids.push(await create(old.session, `Old ${index}`));
  const row = async (id: Id<"tickets">) => (await t.run(({ db }) => db.get(id)))!;
  expect(await row(ids[0])).not.toHaveProperty("businessId");
  expect([await reads(old.session, ids[0]), await reads(other.session, ids[0]), await reads(nok.token, ids[0])]).toEqual([true, false, false]);
  await expect(setCustomer(ids[0], { businessId: clinic, personId: old.customerId })).rejects.toThrow("PERSON_OF_ANOTHER_CUSTOMER");
  await t.mutation(api.tickets.updateTicketStatus, { token: staff, id: ids[1], status: "done", expectedVersion: 0 });
  await t.run(({ db }) => db.patch(ids[1], { doneAt: undefined }));

  // One step: some of the Tickets have it, the person does not, and everybody still reads what they did.
  expect(await t.mutation(internal.businesses.backfill, {})).toEqual({ done: false });
  expect((await t.run(({ db }) => db.get(old.customerId)))!.businessId).toBeUndefined();
  expect((await row(ids[0])).businessId).toBeDefined();
  expect((await row(ids[44])).businessId).toBeUndefined();
  for (const id of [ids[0], ids[44]]) expect([await reads(old.session, id), await reads(other.session, id), await reads(nok.token, id)]).toEqual([true, false, false]);

  await t.finishAllScheduledFunctions(vi.runAllTimers);
  const [mine, theirs] = await t.run(async ({ db }) => [(await db.get(old.customerId))!.businessId!, (await db.get(other.customerId))!.businessId!]);
  expect(mine).not.toBe(theirs);
  for (const id of ids) expect((await row(id)).businessId).toBe(mine);
  expect(await open(mine)).toBe(44);
  expect((await row(ids[1])).doneAt).toBeDefined();
  await countsAgree();
  // Again: nothing changes.
  const before = await t.run(({ db }) => db.query("businesses").collect());
  expect(await t.mutation(internal.businesses.backfill, {})).toEqual({ done: true });
  expect(await t.run(({ db }) => db.query("businesses").collect())).toEqual(before);
  expect([await reads(old.session, ids[0]), await reads(other.session, ids[0]), await reads(nok.token, ids[0])]).toEqual([true, false, false]);
});

test.each([["customers first", false], ["the queue first", true]])("an older resolved Ticket keeps the day it was resolved, whichever backfill runs first: %s", async (_name, queueFirst) => {
  vi.setSystemTime(Date.UTC(2026, 9, 20, 3));
  const f = await customersFixture(), { t, staff, projectId } = f;
  const made = await t.mutation(fixtures.customer, { username: "ann", projectIds: [projectId] });
  const id = await f.create(made.session, "Old printer");
  await t.mutation(api.tickets.updateTicketStatus, { token: staff, id, status: "done", expectedVersion: 0 });
  const resolved = (await f.ticket(id)).doneAt;
  // As a row from before: no day of resolving. Touched once more in November.
  vi.setSystemTime(Date.UTC(2026, 10, 10, 3));
  await t.run(({ db }) => db.patch(id, { doneAt: undefined, queueKey: undefined, todayLane: undefined, quietSince: undefined, updatedAt: Date.now() }));
  const queue = async () => { await t.mutation(internal.ticket_queue.backfill, {}); };
  const customers = async () => { while (!(await t.mutation(internal.businesses.backfill, {})).done); };
  for (const run of queueFirst ? [queue, customers] : [customers, queue]) await run();
  const { doneAt, businessId } = await f.ticket(id);
  expect(doneAt).toBe(resolved);
  expect((await t.query(api.businesses.get, { token: staff, projectId, businessId: businessId! }))!.fixed).toBe(0);
});

test("what was fixed this month follows the month the screen sends, and the server's own for a tab that sends none", async () => {
  const november = Date.parse("2026-11-01T00:00:00+07:00"), december = Date.parse("2026-12-01T00:00:00+07:00");
  vi.setSystemTime(november + 20 * 86_400_000);
  const { t, staff, nok, projectId, clinic, create } = await customersFixture();
  const id = await create(nok.token);
  await t.mutation(api.tickets.updateTicketStatus, { token: staff, id, status: "done", expectedVersion: 0 });
  const fixed = async (month?: number) => (await t.query(api.businesses.get, { token: staff, projectId, businessId: clinic, month }))!.fixed;
  expect([await fixed(), await fixed(november), await fixed(december)]).toEqual([1, 1, 0]);
  // Any time in the month will do, and the server's clock no longer counts.
  vi.setSystemTime(december + 1);
  expect([await fixed(), await fixed(december - 1), await fixed(december)]).toEqual([0, 1, 0]);
});
