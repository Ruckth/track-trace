import { expect, test } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { CUSTOMERS_LIMIT } from "../../shared/customers";
import { limitedFixture } from "./long-tickets-fixture";

/** `count` customers of one person each. */
async function customers({ t, projectId }: Awaited<ReturnType<typeof limitedFixture>>, count: number) {
  const now = Date.now();
  for (let done = 0; done < count; done += 100) await t.run(async ({ db }) => {
    for (let index = done; index < Math.min(count, done + 100); index++) {
      const name = `Shop ${String(index).padStart(4, "0")} end`;
      const businessId = await db.insert("businesses", { name, nameKey: name.toLowerCase(), createdAt: now, updatedAt: now });
      await db.insert("businessProjects", { projectId, businessId, open: 0 });
      const userId = await db.insert("users", { kind: "customer", createdAt: now });
      const customerId = await db.insert("customers", { userId, username: `u${index}`, displayName: `Person ${String(index).padStart(4, "0")}`,
        businessId, status: "active", generation: 1, validAfter: now, createdAt: now, updatedAt: now });
      await db.insert("projectMembers", { projectId, customerId, createdAt: now });
    }
  });
}

test("a customer that the list is too short for is found by name, by part of it and by a person's name", async () => {
  const f = await limitedFixture(), { t, fah, projectId } = f, token = fah.session;
  await customers(f, CUSTOMERS_LIMIT.list + 20);
  const listed = await t.query(api.businesses.list, { token, projectId });
  const known = new Set<Id<"businesses">>(listed.customers.map(row => row.businessId));
  const all = await t.run(({ db }) => db.query("businesses").collect());
  const missing = all.find(row => !known.has(row._id))!, number = missing.name.slice(5, 9);
  const find = async (search: string) => (await t.query(api.businesses.find, { token, projectId, search })).map(row => row.businessId);

  expect(listed.more).toBe(true);
  expect(await find(missing.name)).toEqual([missing._id]);
  expect(await find(`${number} end`)).toEqual([missing._id]);
  expect(await find(`person ${number}`)).toEqual([missing._id]);
  const [row] = await t.query(api.businesses.find, { token, projectId, search: missing.name });
  expect(row.people.map(person => person.name)).toEqual([`Person ${number}`]);
  await expect(t.mutation(api.businesses.create, { token, projectId, name: missing.name })).rejects.toThrow("CUSTOMER_NAME_TAKEN");
});

test("while the list has everybody the search adds nothing, and another Project's customers are not named", async () => {
  const f = await limitedFixture(), { t, fah, projectId } = f, token = fah.session;
  await customers(f, 3);
  expect(await t.query(api.businesses.find, { token, projectId, search: "shop" })).toEqual([]);

  const other = await t.run(({ db }) => db.insert("projects", { key: "APP", name: "App", createdAt: 1, updatedAt: 1 }));
  await t.mutation(api.businesses.create, { token, projectId: other, name: "Elsewhere only" });
  await customers(f, CUSTOMERS_LIMIT.list);
  expect(await t.query(api.businesses.find, { token, projectId, search: "Elsewhere only" })).toEqual([]);
});
