import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { customersFixture } from "./customers-fixture";

// The command line names a customer by words. It decides who reads the Ticket, so nothing here may be guessed.
beforeEach(() => {
  vi.stubEnv("CONVEX_CLOUD_URL", "http://127.0.0.1:3212");
  vi.stubEnv("LOCAL_FIXTURES_ENABLED", "true");
});
afterEach(() => vi.unstubAllEnvs());

async function fixture() {
  const f = await customersFixture();
  let sequence = 0;
  const make = async (customer?: string, extra: { toldVia?: "phone" | "visit" | "chat"; projectKey?: string; requestId?: string; token?: string } = {}) => {
    const { token = f.staff, ...rest } = extra;
    const made = await f.t.mutation(api.tickets.createTextTicket, { token, projectKey: "POS", title: "Printer stops", description: "", requestId: `agent-${++sequence}`, customer, ...rest });
    return { ...made, id: made.ticket._id as Id<"tickets">, ref: `${made.ticket.projectKey}-${String(made.ticket.ticketNumber).padStart(4, "0")}` };
  };
  const find = (args: Omit<typeof api.agent.find["_args"], "token">) => f.t.query(api.agent.find, { token: f.staff, ...args } as typeof api.agent.find["_args"]);
  const change = (args: Omit<typeof api.agent.change["_args"], "token">) => f.t.mutation(api.agent.change, { token: f.staff, ...args } as typeof api.agent.change["_args"]);
  const read = async (ref: string) => (await f.t.query(api.agent.read, { token: f.staff, refs: [ref] }))[0];
  const refs = async (args: Parameters<typeof find>[0]) => (await find(args)).tickets.map(row => row.ref);
  const stored = () => f.t.run(async ({ db }) => ({ tickets: await db.query("tickets").collect(), events: await db.query("ticketEvents").collect(), businesses: await db.query("businesses").collect(), links: await db.query("businessProjects").collect() }));
  return { ...f, make, find, change, read, refs, stored };
}
const refused = (code: string, detail: unknown = expect.any(String)) => ({ data: { code, detail } });

test("a whole name, a person or an id says who a new Ticket is for, and rows and the Ticket name them", async () => {
  const f = await fixture();
  const byName = await f.make("  baan  suan CLINIC ", { toldVia: "phone" });
  // Two people sign in for the clinic, so the Ticket is for all of them.
  expect(await f.ticket(byName.id)).toMatchObject({ businessId: f.clinic, toldVia: "phone", origin: "staff" });
  expect((await f.ticket(byName.id)).ownerCustomerId).toBeUndefined();
  expect([await f.reads(f.nok.token, byName.id), await f.reads(f.som.token, byName.id), await f.reads(f.ploy.token, byName.id)]).toEqual([true, true, false]);

  const byPerson = await f.make("nok"), byPersonId = await f.make(f.som.id), byId = await f.make(f.clinic), onlyPerson = await f.make("Rim Nam Dental"), nobody = await f.make();
  expect(await f.ticket(byPerson.id)).toMatchObject({ businessId: f.clinic, ownerCustomerId: f.nok.id });
  expect(await f.ticket(byPersonId.id)).toMatchObject({ businessId: f.clinic, ownerCustomerId: f.som.id });
  expect((await f.ticket(byId.id)).ownerCustomerId).toBeUndefined();
  expect(await f.ticket(onlyPerson.id)).toMatchObject({ businessId: f.dental, ownerCustomerId: f.ploy.id });

  expect(Object.fromEntries((await f.find({})).tickets.map(row => [row.ref, row.customer]))).toEqual({
    [byName.ref]: "Baan Suan Clinic", [byPerson.ref]: "Baan Suan Clinic", [byPersonId.ref]: "Baan Suan Clinic", [byId.ref]: "Baan Suan Clinic", [onlyPerson.ref]: "Rim Nam Dental", [nobody.ref]: undefined,
  });
  expect(await f.read(byPerson.ref)).toMatchObject({ customer: "Baan Suan Clinic", person: "nok" });
  expect(await f.read(byName.ref)).toMatchObject({ customer: "Baan Suan Clinic", toldVia: "phone", canReply: true });
  expect(await f.read(byName.ref)).not.toHaveProperty("person");
  await f.countsAgree();
});

test("a name that is not clear changes nothing and lists the near ones", async () => {
  const f = await fixture();
  const { ref, id } = await f.make("Rim Nam Dental"), other = await f.make("Baan Suan Clinic");
  const twin = await f.person("som2", f.dental);
  await f.t.run(({ db }) => db.patch(twin.id, { displayName: "Som" }));
  await f.t.run(({ db }) => db.patch(f.som.id, { displayName: "Som" }));
  const before = await f.stored();
  // A part of a name is not the name, also when only one customer has it.
  await expect(f.make("Baan Suan")).rejects.toMatchObject(refused("CUSTOMER_NOT_FOUND", expect.stringContaining(`"Baan Suan Clinic" (${f.clinic})`)));
  await expect(f.change({ refs: [ref, other.ref], customer: "Ban Suan Clinik" })).rejects.toMatchObject(refused("CUSTOMER_NOT_FOUND", expect.stringMatching(/No customer in POS is called "Ban Suan Clinik"\. Near: "Baan Suan Clinic" \(/)));
  await expect(f.find({ customer: "Dental" })).rejects.toMatchObject(refused("CUSTOMER_NOT_FOUND", expect.stringContaining('"Rim Nam Dental"')));
  await expect(f.make("som")).rejects.toMatchObject(refused("CUSTOMER_UNCLEAR", expect.stringMatching(new RegExp(`"Som" of "Baan Suan Clinic" \\(${f.som.id}\\), "Som" of "Rim Nam Dental" \\(${twin.id}\\)`))));
  await expect(f.make("qqq")).rejects.toMatchObject(refused("CUSTOMER_NOT_FOUND", expect.stringContaining('Customers: "Baan Suan Clinic"')));
  await expect(f.make("   ")).rejects.toMatchObject(refused("CUSTOMER_NOT_FOUND"));
  // A customer of another Project only.
  await expect(f.make("Baan Suan Clinic", { projectKey: "APP" })).rejects.toMatchObject(refused("CUSTOMER_NOT_FOUND", expect.stringContaining("no customers yet")));
  await expect(f.make(f.clinic, { projectKey: "APP" })).rejects.toMatchObject(refused("CUSTOMER_NOT_FOUND"));
  // One Ticket of a change is in a Project without this customer: none of them changes.
  const inApp = await f.make(undefined, { projectKey: "APP" });
  await expect(f.change({ refs: [ref, inApp.ref], customer: "Baan Suan Clinic", urgency: 80 })).rejects.toMatchObject(refused("CUSTOMER_NOT_FOUND", expect.stringContaining("APP")));
  expect(await f.ticket(id)).toMatchObject({ businessId: f.dental, version: 0 });
  const after = await f.stored();
  expect(after.tickets.filter(row => row.projectId === f.projectId)).toEqual(before.tickets);
  expect([after.businesses, after.links]).toEqual([before.businesses, before.links]);
});

test("a name that stands for two customers is not clear, whether as their own name or as a person's", async () => {
  const f = await fixture();
  // One customer is called like a person of another.
  const cafe = await f.business("Nok");
  const both = refused("CUSTOMER_UNCLEAR", expect.stringMatching(new RegExp(`(?=.*"Nok" \\(${cafe}\\))(?=.*"nok" of "Baan Suan Clinic" \\(${f.nok.id}\\))`)));
  const { ref, id } = await f.make("Rim Nam Dental"), before = await f.stored();
  await expect(f.make("Nok")).rejects.toMatchObject(both);
  await expect(f.make("  nOK ")).rejects.toMatchObject(both);
  await expect(f.find({ customer: "Nok" })).rejects.toMatchObject(both);
  await expect(f.change({ refs: [ref], customer: "Nok" })).rejects.toMatchObject(both);
  expect(await f.stored()).toEqual(before);
  // The ids it printed say which one.
  expect((await f.ticket((await f.make(cafe)).id)).businessId).toBe(cafe);
  expect((await f.ticket((await f.make(f.nok.id)).id)).businessId).toBe(f.clinic);
  expect((await f.ticket(id)).businessId).toBe(f.dental);

  // A customer that is called like its own person, as each one was made for one, is that customer.
  const alone = await f.person("cafe");
  const { businessId } = (await f.t.run(({ db }) => db.get(alone.id)))!;
  expect(await f.ticket((await f.make("cafe")).id)).toMatchObject({ businessId });
  // Moved away before anything was there, their name leads to the customer they are of now.
  const moved = await f.person("may");
  await f.t.mutation(api.businesses.movePerson, { token: f.owner, projectId: f.projectId, personId: moved.id, to: { businessId: f.clinic }, bring: false });
  expect(await f.ticket((await f.make("may")).id)).toMatchObject({ businessId: f.clinic, ownerCustomerId: moved.id });
});

test("a comma in the name may be left out, as lists print it", async () => {
  const f = await fixture();
  const company = await f.business("Café Nine Co., Ltd.");
  for (const words of ["Café Nine Co. Ltd.", "café nine co., ltd."]) expect((await f.ticket((await f.make(words)).id)).businessId).toBe(company);
  expect((await f.find({ customer: "Café Nine Co. Ltd." })).customer).toBe("Café Nine Co., Ltd.");
});

test("another customer reads it from the next read on, the one before can not, and naming the same one changes nothing", async () => {
  const f = await fixture();
  const one = await f.make("nok"), two = await f.make("Rim Nam Dental");
  const [same] = await f.change({ refs: [one.ref], customer: "Baan Suan Clinic" });
  expect(same).toMatchObject({ changed: false, version: 0 });
  expect((await f.ticket(one.id)).ownerCustomerId).toBe(f.nok.id);

  const rows = await f.change({ refs: [one.ref, two.ref], customer: "Rim Nam Dental", urgency: 70 });
  expect(rows.map(row => [row.customer, row.changed])).toEqual([["Rim Nam Dental", true], ["Rim Nam Dental", true]]);
  expect(await f.ticket(one.id)).toMatchObject({ businessId: f.dental, ownerCustomerId: f.ploy.id });
  expect([await f.reads(f.nok.token, one.id), await f.reads(f.som.token, one.id), await f.reads(f.ploy.token, one.id)]).toEqual([false, false, true]);

  // A reply in the same change goes to the customer it has from then on.
  await f.change({ refs: [one.ref], customer: "som", reply: { body: "We are on it.", requestId: "agent-reply" } });
  expect([await f.reads(f.som.token, one.id), await f.reads(f.nok.token, one.id), await f.reads(f.ploy.token, one.id)]).toEqual([true, true, false]);
  const told = await f.t.run(async ({ db }) => (await db.query("customerInbox").collect()).filter(row => row.ticketId === one.id).map(row => row.customerId));
  expect(new Set(told)).toEqual(new Set([f.som.id]));

  // Something was said to somebody, so it keeps a customer; without a conversation it can have none.
  await expect(f.change({ refs: [one.ref], customer: null })).rejects.toMatchObject({ data: { code: "TICKET_NEEDS_CUSTOMER", ref: one.ref } });
  await f.change({ refs: [two.ref], customer: null });
  expect(await f.reads(f.ploy.token, two.id)).toBe(false);
  expect(await f.read(two.ref)).toMatchObject({ canReply: false });
  await f.countsAgree();
});

test("a Restricted Ticket opens only for its own person after a change from the command line too", async () => {
  const f = await fixture();
  const { ref, id } = await f.make("Rim Nam Dental");
  await f.restrict(id);
  await f.change({ refs: [ref], customer: "Baan Suan Clinic" });
  expect([await f.reads(f.nok.token, id), await f.reads(f.som.token, id), await f.reads(f.ploy.token, id)]).toEqual([false, false, false]);
  await f.change({ refs: [ref], customer: "nok" });
  expect([await f.reads(f.nok.token, id), await f.reads(f.som.token, id)]).toEqual([true, false]);
});

test("a list of one customer combines with every filter, pages once and answers for all Projects", async () => {
  const f = await fixture();
  const theirs: string[] = [];
  for (let n = 0; n < 7; n++) { theirs.push((await f.make("Baan Suan Clinic")).ref); await f.make("Rim Nam Dental"); await f.make(); }
  expect(await f.refs({ customer: "Baan Suan Clinic", limit: 50 })).toEqual([...theirs].reverse());
  const seen: string[] = [];
  let after: string | undefined;
  do {
    const page = await f.find({ customer: f.clinic, limit: 3, ...(after ? { after } : {}) });
    expect(page.customer).toBe("Baan Suan Clinic");
    seen.push(...page.tickets.map(row => row.ref));
    after = page.after;
  } while (after);
  expect(seen).toEqual([...theirs].reverse());
  // A person stands for their customer here.
  expect(await f.refs({ customer: "som", limit: 50 })).toEqual([...theirs].reverse());

  await f.change({ refs: [theirs[0], theirs[1]], assignee: "me" });
  await f.change({ refs: [theirs[1], theirs[2]], status: "done" });
  await f.change({ refs: [theirs[3]], archived: true });
  const filter = { customer: "Baan Suan Clinic", limit: 50 };
  expect(await f.refs({ ...filter, assignee: "me" })).toEqual([theirs[1], theirs[0]]);
  expect(await f.refs({ ...filter, assignee: "me", statuses: ["done"] })).toEqual([theirs[1]]);
  expect(await f.refs({ ...filter, statuses: ["done"] })).toEqual([theirs[2], theirs[1]]);
  expect(await f.refs({ ...filter, statuses: ["new", "done"] })).toEqual([6, 5, 4, 2, 1, 0].map(n => theirs[n]));
  expect(await f.refs({ ...filter, archived: true })).toEqual([theirs[3]]);
  expect((await f.refs({ ...filter, text: "printer" })).sort()).toEqual([0, 1, 2, 4, 5, 6].map(n => theirs[n]).sort());
  expect(await f.refs({ ...filter, projectKeys: ["POS"], assignee: "none", statuses: ["done"] })).toEqual([theirs[2]]);

  // The same customer in a second Project.
  await f.join(f.nok.token, f.clinic, f.otherProjectId);
  const elsewhere = await f.make("Baan Suan Clinic", { projectKey: "APP" });
  expect(await f.refs(filter)).toContain(elsewhere.ref);
  expect(await f.refs({ ...filter, projectKeys: ["APP"] })).toEqual([elsewhere.ref]);
  // Only one of its people is in that Project.
  expect((await f.ticket(elsewhere.id)).ownerCustomerId).toBe(f.nok.id);
});

test("a retry finds the Ticket it made, also after the customer got another name, and other words are another request", async () => {
  const f = await fixture();
  const first = await f.make("Baan Suan Clinic", { requestId: "same" });
  await f.t.mutation(api.businesses.rename, { token: f.staff, projectId: f.projectId, businessId: f.clinic, name: "Baan Suan Hospital" });
  expect(await f.make("Baan Suan Clinic", { requestId: "same" })).toMatchObject({ created: false, id: first.id });
  await expect(f.make("Rim Nam Dental", { requestId: "same" })).rejects.toThrow("REQUEST_ID_CONFLICT");
  await expect(f.make("Baan Suan Clinic", { requestId: "same", toldVia: "chat" })).rejects.toThrow("REQUEST_ID_CONFLICT");
});

test("only staff name a customer, and a customer learns nothing by trying", async () => {
  const f = await fixture();
  for (const customer of ["Baan Suan Clinic", "Rim Nam Dental", "nothing like it"]) {
    await expect(f.make(customer, { token: f.nok.token })).rejects.toMatchObject({ data: { code: "STAFF_ONLY" } });
  }
  await expect(f.make(undefined, { token: f.nok.token, toldVia: "chat" })).rejects.toMatchObject({ data: { code: "STAFF_ONLY" } });
});
