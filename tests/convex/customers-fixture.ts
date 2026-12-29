/** Two customers in one Project: Baan Suan Clinic (Nok, Som) and Rim Nam Dental (Ploy). Fah is the Owner, Boy is staff. */
import { expect } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { fixtures, identityTest } from "./identity-harness";
import { modules } from "./modules";

export async function customersFixture() {
  const t = identityTest(modules);
  const fah = await t.mutation(fixtures.staff, { email: "fah@fixture.test", name: "Fah", role: "owner" });
  const boy = await t.mutation(fixtures.staff, { email: "boy@fixture.test", name: "Boy", role: "staff" });
  const now = Date.now();
  const [projectId, otherProjectId] = await t.run(async ({ db }) => [
    await db.insert("projects", { key: "POS", name: "Point of Sale", createdAt: now, updatedAt: now }),
    await db.insert("projects", { key: "APP", name: "Customer App", createdAt: now, updatedAt: now }),
  ] as const);
  const owner = fah.session, staff = boy.session;
  const business = async (name: string) => (await t.mutation(api.businesses.create, { token: staff, projectId, name })).businessId;
  const clinic = await business("Baan Suan Clinic"), dental = await business("Rim Nam Dental");
  const join = async (token: string, businessId?: Id<"businesses">, into = projectId) => {
    const link = await t.mutation(api.identity.createCustomerInvitation, { token: owner, projectId: into, eligibilityConfirmed: true, businessId });
    return await t.mutation(api.identity.joinWithInvitation, { token, invitation: link.secret });
  };
  /** Somebody who used an invitation link of that customer. */
  const person = async (username: string, businessId?: Id<"businesses">) => {
    const made = await t.mutation(fixtures.customer, { username });
    await join(made.session, businessId);
    return { token: made.session, id: made.customerId };
  };
  const nok = await person("nok", clinic), som = await person("som", clinic), ploy = await person("ploy", dental);
  let sequence = 0;
  const create = (token: string, title = "Printer stops", extra: Partial<typeof api.tickets.createTicket["_args"]> = {}) => t.mutation(api.tickets.createTicket, {
    token, projectId, title, description: "", media: [], requestId: `customers-${++sequence}`, ...extra,
  });
  const ticket = async (id: Id<"tickets">) => (await t.run(({ db }) => db.get(id)))!;
  const setCustomer = async (id: Id<"tickets">, customer: typeof api.businesses.setTicketCustomer["_args"]["customer"], token = staff) =>
    t.mutation(api.businesses.setTicketCustomer, { token, id, customer, expectedVersion: (await ticket(id)).version });
  const restrict = async (id: Id<"tickets">) => t.run(({ db }) => db.patch(id, { routingClassification: { restricted: true, reviewed: true } }));
  const reads = async (token: string, id: Id<"tickets">) => await t.query(api.tickets.getTicket, { token, id }) !== null;
  const open = async (businessId: Id<"businesses">) => (await t.run(({ db }) => db.query("businessProjects")
    .withIndex("by_project", q => q.eq("projectId", projectId).eq("businessId", businessId)).unique()))?.open;
  /** Every count agrees with the Tickets it counts. */
  const countsAgree = async () => await t.run(async ({ db }) => {
    for (const link of await db.query("businessProjects").collect()) {
      const tickets = (await db.query("tickets").collect()).filter(row => row.businessId === link.businessId && row.projectId === link.projectId);
      expect(link.open).toBe(tickets.filter(row => row.lifecycle === "active" && row.status !== "done").length);
    }
  });
  return { t, projectId, otherProjectId, owner, staff, staffId: boy.staffId, clinic, dental, nok, som, ploy, person, join, business, create, ticket, setCustomer, restrict, reads, open, countsAgree };
}
