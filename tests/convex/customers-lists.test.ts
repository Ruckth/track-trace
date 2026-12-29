/** What the staff screens ask about customers. */
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { customersFixture } from "./customers-fixture";

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2026, 10, 20, 3));
  vi.stubEnv("MEDIA_CLEANUP_ENABLED", "false");
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

const paginationOpts = { numItems: 30, cursor: null };

test("staff read one customer's Tickets in every list, and nobody else may choose a customer", async () => {
  const f = await customersFixture(), { t, staff, projectId, otherProjectId, nok, ploy, clinic, dental, create, setCustomer } = f;
  const first = await create(nok.token, "Printer stops"), second = await create(staff, "Card reader"), theirs = await create(ploy.token, "Light");
  await create(staff, "For nobody");
  await setCustomer(second, { businessId: clinic });
  const ids = async (extra: object = {}, token = staff) => (await t.query(api.tickets.pageTickets, { token, projectId, lifecycle: "active", paginationOpts, ...extra })).page.map(row => row._id);
  expect(await ids({ customer: clinic })).toEqual([second, first]);
  expect(await ids({ customer: dental })).toEqual([theirs]);
  await t.mutation(api.tickets.updateTicketStatus, { token: staff, id: first, status: "in_progress", expectedVersion: 0 });
  expect(await ids({ customer: clinic, status: "in_progress" })).toEqual([first]);
  expect(await ids({ customer: clinic, status: "new" })).toEqual([second]);
  const me = await t.run(async ({ db }) => (await db.query("staff").collect())[0]._id);
  await t.run(({ db }) => db.patch(first, { assigneeStaffId: me }));
  expect(await ids({ customer: clinic, assignmentFilter: "unassigned" })).toEqual([second]);
  expect(await ids({ customer: clinic, status: "in_progress", assignmentFilter: "unassigned" })).toEqual([]);

  await t.mutation(api.tickets.archiveTicket, { token: staff, id: second, expectedVersion: 1 });
  expect(await ids({ customer: clinic })).toEqual([first]);
  expect(await ids({ customer: clinic, lifecycle: "archived" })).toEqual([second]);
  // An address can hold anything, and an id of something else is no customer.
  for (const customer of ["nothing", projectId]) expect(await ids({ customer })).toEqual([]);
  // The same customer in another Project is another list.
  expect((await t.query(api.tickets.pageTickets, { token: staff, projectId: otherProjectId, lifecycle: "active", customer: clinic, paginationOpts })).page).toEqual([]);
  for (const customer of [clinic, dental]) await expect(ids({ customer }, nok.token)).rejects.toThrow("INVALID_INPUT");
});

test("staff search in one customer's Tickets, with every other filter, by words and by number", async () => {
  const f = await customersFixture(), { t, staff, projectId, nok, ploy, clinic, dental, create, setCustomer } = f;
  const first = await create(nok.token, "Printer stops"), second = await create(staff, "Printer is slow"), theirs = await create(ploy.token, "Printer smokes");
  await create(staff, "Printer of nobody");
  await setCustomer(second, { businessId: clinic });
  const find = async (extra: object = {}, search = "printer", token = staff) => (await t.query(api.tickets.searchTickets, { token, projectId, lifecycle: "active", search, ...extra })).matches.map(row => row._id).sort();
  expect(await find()).toHaveLength(4);
  for (const extra of [{}, { activeOnly: true }, { status: "new" }, { assignmentFilter: "unassigned" }]) {
    expect(await find({ customer: clinic, ...extra })).toEqual([first, second].sort());
    expect(await find({ customer: dental, ...extra })).toEqual([theirs]);
  }
  expect(await find({ customer: clinic, assignmentFilter: "mine" })).toEqual([]);
  expect(await find({ customer: clinic, status: "done" })).toEqual([]);
  // A number is a Ticket of that customer or nothing.
  const number = formatTicketNumber((await f.ticket(theirs)).ticketNumber, "POS");
  expect(await find({ customer: dental }, number)).toEqual([theirs]);
  expect(await find({ customer: clinic }, number)).not.toContain(theirs);
  // From the next search on it belongs to the other one.
  await setCustomer(second, { businessId: dental });
  expect(await find({ customer: clinic })).toEqual([first]);
  for (const customer of ["nothing", projectId]) expect(await find({ customer })).toEqual([]);
  for (const customer of [clinic, dental]) await expect(find({ customer }, "printer", nok.token)).rejects.toThrow("INVALID_INPUT");
});

test("the form that changes the customer reads who it is now, and only staff read it", async () => {
  const { t, staff, nok, clinic, create, setCustomer, restrict } = await customersFixture();
  const sent = await create(nok.token), bare = await create(staff);
  const who = (ticketId: Id<"tickets">, token = staff) => t.query(api.businesses.forTicket, { token, ticketId });
  expect(await who(sent)).toEqual({ businessId: clinic, personId: nok.id, restricted: false });
  expect(await who(bare)).toEqual({ businessId: null, personId: null, restricted: false });
  await setCustomer(bare, { businessId: clinic });
  await restrict(bare);
  expect(await who(bare)).toEqual({ businessId: clinic, personId: null, restricted: true });
  await expect(who(sent, nok.token)).rejects.toThrow("STAFF_ONLY");
});
