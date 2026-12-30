import assert from "node:assert/strict";
import test from "node:test";
import { ConvexError } from "convex/values";
import type { Id } from "@convex/_generated/dataModel";
import type { CustomerRow } from "../src/features/customers/adapters/customers";
import { nearNames } from "../shared/customers";
import { findCustomers, onlyCalled, personFor, withFound } from "../src/features/customers/customer-picker";
import { customersCopy } from "../src/features/customers/customers-copy";
import { afterMove } from "../src/features/customers/move-person";
import { undoRefused } from "../src/features/customers/ticket-customer";
import { aboutOf, changeAbout, customerArg, forgetAbout, onAbout, withAbout } from "../src/features/customers/ticket-about";
import type { LineChat } from "../src/features/line/adapters/convex";
import { chatCustomer } from "../src/features/line/line-task";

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

test("a whole name chooses by itself only while it is the only customer and the only person of that name", () => {
  assert.equal(onlyCalled(all, "  baan  suan CLINIC "), clinic);
  assert.equal(onlyCalled(all, "ploy"), dental);
  for (const part of ["", "Baan Suan", "Baan Suan Clinic 2", "o"]) assert.equal(onlyCalled(all, part), undefined);
  // A customer called like a person of another one, two people of that name, and two of them at one customer.
  const nok = customer("Nok"), other = customer("Tooth Lab", "Nok"), twins = customer("Two Lab", "Fern", "Fern");
  assert.equal(onlyCalled([...all, nok], "Nok"), undefined);
  assert.equal(onlyCalled([...all, other], "Nok"), undefined);
  assert.equal(onlyCalled([...all, twins], "Fern"), undefined);
  // Called like its own person it is that customer.
  const alone = customer("cafe", "cafe");
  assert.equal(onlyCalled([...all, alone], "Cafe"), alone);
});

test("the Owner's search finds people by the name they sign in with, too", () => {
  const front = { ...cafe, people: [{ ...person("Front desk"), username: "nine01" }, { ...person("May"), username: "may", disabled: true as const }] };
  assert.deepEqual(findCustomers([clinic, front], "nine0"), [front]);
  assert.deepEqual(findCustomers([clinic, front], "may"), [front]);
});

test("a chat is saved without a person who is with another customer now", () => {
  const chat = { businessId: clinic.businessId, ownerCustomerId: clinic.people[0].personId } as LineChat;
  assert.deepEqual(chatCustomer(chat), { customer: { businessId: clinic.businessId, personId: "Nok" } });
  assert.deepEqual(chatCustomer({ ...chat, personMoved: true }), { customer: { businessId: clinic.businessId } });
  assert.deepEqual(chatCustomer({ ...chat, businessId: undefined }), { ownerCustomerId: "Nok" });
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

test("a customer chosen for a draft that was closed empty is not chosen for the next one", () => {
  const draft = {}, other = {};
  let told = 0;
  changeAbout(draft, { customer: { name: "Café Nine" }, toldVia: "phone" });
  changeAbout(other, { customer: { name: "Rim Nam Dental" } });
  const stop = onAbout(() => { told += 1; });
  forgetAbout(draft); forgetAbout(draft);
  stop();
  assert.deepEqual([aboutOf(draft), aboutOf(other).customer?.name, told], [{ customer: null }, "Rim Nam Dental", 1]);
});

test("both languages say the same things about customers, and neither calls one a shop", () => {
  assert.deepEqual(Object.keys(customersCopy.th).sort(), Object.keys(customersCopy.en).sort());
  assert.deepEqual(Object.keys(customersCopy.th.errors).sort(), Object.keys(customersCopy.en.errors).sort());
  assert.doesNotMatch(JSON.stringify(customersCopy), /shop|ร้าน/i);
});

test("before a person moves, the Owner reads what goes along, what stays and who reads it", () => {
  const says = (bring: boolean, stays?: { count: number; more: boolean; chats: boolean }, language: "en" | "th" = "en") =>
    afterMove(customersCopy[language], { person: "Som", from: clinic.name, to: dental.name, bring, stays });
  const start = "Som reads what Rim Nam Dental has, at once.", end = "Monthly reports that were sent stay with Baan Suan Clinic.";
  const along = `${start} Everyone from Rim Nam Dental can read what goes along.`, left = `${start} What they sent stays with Baan Suan Clinic. They can no longer read it.`;
  assert.equal(says(true, { count: 0, more: false, chats: true }), `${along} ${end}`);
  assert.equal(says(true), `${along} ${end}`);
  assert.equal(says(true, { count: 2, more: false, chats: false }), `${along} ${customersCopy.en.bringStays(2, false, clinic.name)} ${end}`);
  assert.equal(says(true, { count: 0, more: true, chats: false }), `${along} A Ticket on which somebody else from Baan Suan Clinic wrote or answered stays there. ${end}`);
  assert.equal(says(false, { count: 2, more: false, chats: false }), `${left} ${end}`);
  assert.equal(says(false, { count: 0, more: false, chats: true }), `${left} Their LINE chat stays with Baan Suan Clinic too. Choose another person for it in the LINE settings, or the bot opens no Tickets there. ${end}`);
  for (const bring of [true, false]) {
    const thai = says(bring, { count: 2, more: false, chats: true }, "th");
    for (const part of [/^Som จะอ่านงานของ Rim Nam Dental/, bring ? /2/ : /แชต LINE/, /รายงานประจำเดือน/]) assert.match(thai, part);
  }
});

test("an Undo that is refused says why, and what else has to be done again", () => {
  const cause = new ConvexError({ code: "CUSTOMER_UNDO_UNAVAILABLE_SAID" }), says = (from: string, priced: boolean) => undoRefused(customersCopy.en, cause, { from, priced });
  assert.equal(says(clinic.name, false), "Not undone. Something was written or changed since, and Baan Suan Clinic would read it.");
  assert.equal(says(clinic.name, true), "Not undone. Something was written or changed since, and Baan Suan Clinic would read it. The price has to be asked again.");
  assert.equal(says("", false), "Not undone. Something was written or changed since.");
  assert.match(undoRefused(customersCopy.th, cause, { from: clinic.name, priced: true })!, /^ไม่ได้เลิกทำ.*Baan Suan Clinic.*ราคา/);
  // Any other refusal has the words that every change has.
  assert.equal(undoRefused(customersCopy.en, new ConvexError({ code: "TICKET_CONFLICT" }), { from: clinic.name, priced: true }), undefined);
});

test("the near names come best first, in Thai too, and a name that is nothing like it is left out", () => {
  const near = (typed: string, ...names: string[]) => nearNames(typed, names.map(name => ({ name }))).map(row => row.name);
  assert.deepEqual(near("Ban Suan Clinik", "Rim Nam Dental", "Baan Suan Clinic", "Café Nine"), ["Baan Suan Clinic"]);
  assert.deepEqual(near("dental", "Baan Suan Clinic", "Rim Nam Dental"), ["Rim Nam Dental"]);
  assert.deepEqual(near("คลินิคบ้านสวน", "ริมน้ำทันตกรรม", "คลินิกบ้านสวน"), ["คลินิกบ้านสวน"]);
  assert.deepEqual(near("", "Baan Suan Clinic"), []);
  assert.equal(near("clinic", ...Array.from({ length: 20 }, (_, n) => `Clinic ${n}`)).length, 8);
});

test("a customer that only the server found is offered beside the list, once, with the people it found", () => {
  assert.deepEqual(withFound([clinic], [dental]), [clinic, dental]);
  const fuller = { ...clinic, people: dental.people };
  assert.deepEqual(withFound([clinic, dental], [fuller]), [dental, fuller]);
  assert.deepEqual(onlyCalled(withFound([clinic], [dental]), dental.name), dental);
});
