import assert from "node:assert/strict";
import test from "node:test";
import type { Id } from "@convex/_generated/dataModel";
import type { CustomerRow } from "../src/features/customers/adapters/customers";
import { nearNames } from "../shared/customers";
import { findCustomers, personFor } from "../src/features/customers/customer-picker";
import { customersCopy } from "../src/features/customers/customers-copy";
import { aboutOf, changeAbout, customerArg, onAbout, withAbout } from "../src/features/customers/ticket-about";

const person = (name: string) => ({ personId: name as Id<"customers">, name });
const customer = (name: string, ...people: string[]): CustomerRow => ({ businessId: name as Id<"businesses">, name, open: 0, people: people.map(person) });
const clinic = customer("Baan Suan Clinic", "Nok", "Som"), dental = customer("Rim Nam Dental", "Ploy"), cafe = customer("Café Nine");
const all = [clinic, dental, cafe];

test("a customer is found by its name or by the name of one of its people", () => {
  assert.deepEqual(findCustomers(all, ""), all);
  assert.deepEqual(findCustomers(all, "  SUAN "), [clinic]);
  assert.deepEqual(findCustomers(all, "ploy"), [dental]);
  // Accents are part of a name, and nothing near it is offered as if it were the same.
  assert.deepEqual(findCustomers(all, "café"), [cafe]);
  assert.deepEqual(findCustomers(all, "nobody"), []);
});

test("the only person of a customer stands for it, and so does the one whose name was typed", () => {
  assert.equal(personFor(dental, "rim")?.name, "Ploy");
  assert.equal(personFor(clinic, "baan"), undefined);
  assert.equal(personFor(clinic, "som")?.name, "Som");
  // Two of them have the letter, so staff choose.
  assert.equal(personFor(clinic, "o"), undefined);
  assert.equal(personFor(cafe, "café"), undefined);
});

test("who a new Ticket is for goes with its draft and with nothing else", () => {
  const draft = {}, other = {}, sent: object[] = [];
  const send = { createTicket: (args: { title: string }) => { sent.push(args); }, upload: () => "as before" };
  withAbout(send, draft).createTicket({ title: "Nothing chosen" });
  let told = 0;
  const stop = onAbout(() => { told += 1; });
  changeAbout(draft, { customer: { businessId: clinic.businessId, name: clinic.name, person: clinic.people[0] } });
  changeAbout(draft, { toldVia: "phone" });
  stop();
  const adapter = withAbout(send, draft);
  adapter.createTicket({ title: "Till" });
  changeAbout(draft, { customer: { name: "Café Nine" }, toldVia: undefined });
  withAbout(send, draft).createTicket({ title: "New name" });
  withAbout(send, other).createTicket({ title: "Another draft" });
  assert.deepEqual(sent, [
    { title: "Nothing chosen" },
    { title: "Till", customer: { businessId: clinic.businessId, personId: "Nok" }, toldVia: "phone" },
    { title: "New name", customer: { name: "Café Nine" } },
    { title: "Another draft" },
  ]);
  assert.equal(adapter.upload(), "as before");
  assert.equal(told, 2);
  assert.deepEqual(aboutOf(other), { customer: null });
  assert.deepEqual(customerArg({ businessId: dental.businessId, name: dental.name }), { businessId: dental.businessId });
});

test("both languages say the same things about customers, and neither calls one a shop", () => {
  assert.deepEqual(Object.keys(customersCopy.th).sort(), Object.keys(customersCopy.en).sort());
  assert.deepEqual(Object.keys(customersCopy.th.errors).sort(), Object.keys(customersCopy.en.errors).sort());
  assert.doesNotMatch(JSON.stringify(customersCopy), /shop|ร้าน/i);
});

test("the near names come best first, in Thai too, and a name that is nothing like it is left out", () => {
  const near = (typed: string, ...names: string[]) => nearNames(typed, names.map(name => ({ name }))).map(row => row.name);
  assert.deepEqual(near("Ban Suan Clinik", "Rim Nam Dental", "Baan Suan Clinic", "Café Nine"), ["Baan Suan Clinic"]);
  assert.deepEqual(near("dental", "Baan Suan Clinic", "Rim Nam Dental"), ["Rim Nam Dental"]);
  assert.deepEqual(near("คลินิคบ้านสวน", "ริมน้ำทันตกรรม", "คลินิกบ้านสวน"), ["คลินิกบ้านสวน"]);
  assert.deepEqual(near("", "Baan Suan Clinic"), []);
  assert.equal(near("clinic", ...Array.from({ length: 20 }, (_, n) => `Clinic ${n}`)).length, 8);
});
