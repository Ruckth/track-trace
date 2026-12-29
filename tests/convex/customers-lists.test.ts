/** What the staff screens ask about customers. */
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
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
