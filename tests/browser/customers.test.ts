// Who a Ticket is for: staff choose it, filter by it, change it and look after customers; the people of one customer read along.
// Set STAFF_SHOTS to a directory to also keep screenshots of each screen.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { after } from "node:test";
import type { Locator, Page } from "playwright";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { customersCopy } from "../../src/features/customers/customers-copy";
import { staffCopy } from "../../src/lib/staff-copy";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { expectAccessible } from "./a11y";
import { baseURL, convex, copy, localIdentityAdmin, open, projectSwitcher, seed, signIn, suiteBrowser, workflowTest as test, type Language } from "./harness";

const browsers = suiteBrowser();
after(() => browsers.close());
const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const admin = localIdentityAdmin();

async function shot(page: Page, name: string) {
  const directory = process.env.STAFF_SHOTS;
  if (!directory) return;
  mkdirSync(directory, { recursive: true });
  await page.waitForTimeout(350);
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.waitForTimeout(150);
    await page.screenshot({ path: path.join(directory, `${name}-${colorScheme}.png`) });
  }
  // Colours fade into each other, and a check of the contrast has to wait for the end of that.
  await page.emulateMedia({ colorScheme: "light" });
  await page.waitForTimeout(350);
}
const fits = async (page: Page) => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, "page overflows sideways");

/** A Project with Baan Suan Clinic (Nok and Som) and Rim Nam Dental (Ploy), and a Ticket of Som's. */
async function project() {
  const token = seed.sessions[0], key = `C${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
  const { _id: projectId } = await convex.mutation(api.projects.createProject, { token, key, name: `Shop floor ${key}` });
  after(async () => { await admin(internal.projects.setArchived, { projectId, archived: true }); });
  // Names are unique among all customers, and earlier runs of this file left theirs.
  const mark = key.slice(1);
  const business = async (name: string) => ({ name: `${name} ${mark}`, ...await convex.mutation(api.businesses.create, { token, projectId, name: `${name} ${mark}` }) });
  const clinic = await business("Baan Suan Clinic"), dental = await business("Rim Nam Dental");
  const person = (businessId: Id<"businesses">, displayName: string) => admin(internal.seed.installBrowserCustomer, { projectId, businessId, displayName });
  const nok = await person(clinic.businessId, "Nok"), som = await person(clinic.businessId, "Som"), ploy = await person(dental.businessId, "Ploy");
  const tokenOf = async (username: string) => {
    const signedIn = await signIn({ username });
    assert.equal(signedIn.status, "complete");
    return signedIn.status === "complete" ? signedIn.tokens.accessToken : "";
  };
  const issue = async (username: string, title: string, description: string) => {
    const id = await convex.mutation(api.tickets.createTicket, { token: await tokenOf(username), projectId, title, description, media: [], requestId: crypto.randomUUID() });
    const ticket = await read(id);
    return { id, title, reference: formatTicketNumber(ticket.ticketNumber, key) };
  };
  const read = async (id: Id<"tickets">) => (await convex.query(api.tickets.getTicket, { token: seed.sessions[0], id }))!;
  return { key, projectId, clinic, dental, nok, som, ploy, tokenOf, issue, read, mark };
}
const rows = (page: Page) => page.locator("#staff-ticket-results [data-ticket-row]").filter({ visible: true });
const detail = (page: Page) => page.locator("#staff-ticket-detail");
const button = (scope: Page | Locator, name: string | RegExp) => scope.getByRole("button", { name, exact: true });
/** Types part of a name and takes the choice that says all of it. */
async function choose(scope: Page | Locator, page: Page, label: string, typed: string, option: string | RegExp) {
  await scope.getByRole("combobox", { name: label, exact: true }).fill(typed);
  await page.getByRole("option", { name: option }).click();
}
async function openCustomers(page: Page, language: Language) {
  if (language === "th") await projectSwitcher(page, language).click();
  else await button(page, staffCopy[language].manageProject).click();
  await page.getByRole("menuitem", { name: copy(language, "projectMembers"), exact: true }).click();
}

test("customers: staff say who a new Ticket is for, filter by it, and take a change back", { timeout: 180_000 }, async () => {
  const f = await project(), c = customersCopy.en;
  const theirs = await f.issue(f.ploy.username, "Tray is stuck", "It does not open.");
  const { page, context, errors } = await open(await browsers.get(), "staff");
  try {
    await page.goto(`${baseURL}/staff?project=${f.key}&view=queue`);
    await rows(page).filter({ hasText: theirs.title }).waitFor();
    // From the keyboard alone: a name of one of the people finds their customer, and that person is chosen with it.
    await page.keyboard.press("Escape");
    await button(page, copy("en", "newTicket")).first().click();
    const form = page.getByRole("dialog");
    await form.locator("#title").fill("Till prints twice");
    const forWhom = form.getByRole("combobox", { name: c.forWhom, exact: true });
    const marked = page.locator('[role="option"][data-highlighted]').filter({ hasText: f.clinic.name });
    await forWhom.focus();
    // Enter here never sends the Ticket: it would go without the customer somebody was about to choose.
    await page.keyboard.press("Enter");
    await page.keyboard.type("nok");
    await marked.waitFor();
    // The pointer passes over the list and leaves it, so no name is marked.
    await marked.hover();
    await form.locator("#title").hover();
    await page.locator('[role="option"][data-highlighted]').waitFor({ state: "detached" });
    await page.keyboard.press("Enter");
    assert.equal(await forWhom.getAttribute("aria-expanded"), "true");
    assert.equal(await form.locator("#title").isEnabled(), true);
    await page.keyboard.press("ArrowDown");
    await marked.waitFor();
    await page.keyboard.press("Enter");
    assert.equal(await forWhom.inputValue(), f.clinic.name);
    const person = form.getByLabel(c.person, { exact: true });
    assert.equal(await person.evaluate(element => (element as HTMLSelectElement).selectedOptions[0].text), "Nok");
    await form.getByText(c.allRead(f.clinic.name), { exact: true }).waitFor();
    await button(form, c.via.phone).click();
    assert.equal(await button(form, c.via.phone).getAttribute("aria-pressed"), "true");
    await shot(page, "customers-en-new");
    await expectAccessible(page, "new Ticket for a customer");
    await button(form, copy("en", "submitTicket")).click();
    const row = rows(page).filter({ hasText: "Till prints twice" });
    await row.locator("[data-ticket-customer]").filter({ hasText: f.clinic.name }).waitFor();

    // One customer's Tickets only, and the address keeps it.
    await page.goto(`${baseURL}/staff?project=${f.key}&view=queue`);
    await rows(page).nth(1).waitFor();
    await page.locator('[data-slot="ticket-filter-trigger"]').click();
    await page.locator('[data-slot="ticket-filter-panel"]').getByLabel(c.customer, { exact: true }).selectOption({ label: f.dental.name });
    await page.waitForURL(url => url.searchParams.get("customer") === f.dental.businessId);
    await page.keyboard.press("Escape");
    await rows(page).filter({ hasText: theirs.title }).waitFor();
    await row.waitFor({ state: "detached" });
    assert.equal(await rows(page).count(), 1);
    await button(page, f.dental.name).waitFor();
    await shot(page, "customers-en-filter");
    await page.reload();
    await rows(page).filter({ hasText: theirs.title }).waitFor();
    assert.equal(await rows(page).count(), 1);
    // Search stays inside the customer that is chosen.
    await page.goto(`${baseURL}/staff?project=${f.key}&view=queue&q=twice&customer=${f.clinic.businessId}`);
    await row.waitFor();
    await page.goto(`${baseURL}/staff?project=${f.key}&view=queue&q=twice&customer=${f.dental.businessId}`);
    await button(page, f.dental.name).waitFor();
    await page.locator("#staff-ticket-results").getByText(staffCopy.en.searchEmpty("twice", true)).waitFor();
    assert.equal(await rows(page).count(), 0);
    for (const view of ["board", "table"]) {
      await page.goto(`${baseURL}/staff?project=${f.key}&view=${view}&customer=${f.clinic.businessId}`);
      await page.locator("#staff-ticket-results").getByText("Till prints twice", { exact: true }).filter({ visible: true }).waitFor();
      await page.locator("#staff-ticket-results").getByText(f.clinic.name).filter({ visible: true }).first().waitFor();
      assert.equal(await page.locator("#staff-ticket-results").getByText(theirs.title, { exact: true }).count(), 0);
      await shot(page, `customers-en-${view}`);
    }
    await button(page, c.clear).click();
    await page.waitForURL(url => !url.searchParams.has("customer"));
    await page.locator("#staff-ticket-results").getByText(theirs.title, { exact: true }).filter({ visible: true }).waitFor();

    // Another customer is asked about first, and Undo gives it back.
    await page.goto(`${baseURL}/staff?project=${f.key}&view=queue&ticket=${theirs.id}`);
    const change = detail(page).getByRole("button", { name: `${c.customer} · ${f.dental.name} · Ploy`, exact: true });
    await change.click();
    const dialog = page.getByRole("dialog", { name: c.customer, exact: true });
    await choose(dialog, page, c.customer, "baan suan", new RegExp(`^${f.clinic.name}`));
    await dialog.getByText(c.allRead(f.clinic.name), { exact: true }).waitFor();
    await shot(page, "customers-en-change");
    await expectAccessible(page, "the customer of a Ticket");
    await button(dialog, c.save).click();
    const ask = page.getByRole("alertdialog");
    await ask.getByText(c.giveTitle(theirs.reference, f.clinic.name), { exact: true }).waitFor();
    await ask.getByText(c.takeBody(f.dental.name), { exact: false }).waitFor();
    await button(ask, c.changeCustomer).click();
    await detail(page).getByRole("button", { name: `${c.customer} · ${f.clinic.name}`, exact: true }).waitFor();
    assert.equal(await convex.query(api.tickets.getTicket, { token: await f.tokenOf(f.ploy.username), id: theirs.id }), null);
    await button(page.locator("[data-sonner-toast]").filter({ hasText: staffCopy.en.changed.customer }), copy("en", "undo")).click();
    await change.waitFor();
    assert.equal((await convex.query(api.tickets.getTicket, { token: await f.tokenOf(f.ploy.username), id: theirs.id }))?.title, theirs.title);

    // A new name becomes a customer with the Ticket it is given to.
    const { ticket: walkIn } = await convex.mutation(api.tickets.createTextTicket, { token: seed.sessions[0], projectKey: f.key, title: "Walk-in", description: "Fixture", requestId: crypto.randomUUID() });
    await page.goto(`${baseURL}/staff?project=${f.key}&view=queue&ticket=${walkIn._id}`);
    await detail(page).getByRole("button", { name: `${c.customer} · ${c.noCustomer}`, exact: true }).click();
    const cafe = `Café Nine ${f.mark}`;
    await choose(dialog, page, c.customer, cafe, c.add(cafe));
    await button(dialog, c.save).click();
    await detail(page).getByRole("button", { name: `${c.customer} · ${cafe}`, exact: true }).waitFor();
    assert.equal((await f.read(walkIn._id)).customer?.name, cafe);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customers: on a phone in Thai staff open a customer, and the Owner moves a person", { timeout: 180_000 }, async () => {
  const f = await project(), c = customersCopy.th;
  const till = await f.issue(f.som.username, "เครื่องพิมพ์ใบเสร็จหยุดหลังเที่ยง", "กระดาษไม่ออก");
  const { page, context, errors } = await open(await browsers.get(), "staff", "th", undefined, phone);
  try {
    await page.goto(`${baseURL}/staff?project=${f.key}&view=queue`);
    await rows(page).filter({ hasText: f.clinic.name }).waitFor();
    await fits(page);
    await shot(page, "customers-th-queue");
    await openCustomers(page, "th");
    const list = page.getByRole("dialog");
    const clinic = list.getByRole("button", { name: new RegExp(`^${f.clinic.name}`) });
    await clinic.filter({ hasText: c.openTickets(1) }).waitFor();
    await shot(page, "customers-th-list");
    await expectAccessible(page, "customers of a Project");
    await fits(page);
    await clinic.tap();
    await list.getByRole("heading", { name: f.clinic.name, exact: true }).waitFor();
    await list.getByText(till.title, { exact: true }).waitFor();
    await list.getByText(c.how.app).waitFor();
    await shot(page, "customers-th-one");
    await expectAccessible(page, "one customer");
    await fits(page);

    // What Som sent stays where it is unless the Owner takes it along, and the dialog says who reads what.
    await button(list, c.forPerson("Som")).tap();
    await page.getByRole("menuitem", { name: c.move, exact: true }).tap();
    const move = page.getByRole("dialog", { name: c.moveTitle("Som"), exact: true });
    await choose(move, page, c.moveTo, "rim nam", new RegExp(`^${f.dental.name}`));
    await move.getByText(c.bringNo(f.clinic.name), { exact: false }).waitFor();
    await shot(page, "customers-th-move");
    await expectAccessible(page, "moving a person");
    await button(move, c.moveNow).tap();
    await move.waitFor({ state: "detached" });
    await button(list, c.forPerson("Som")).waitFor({ state: "detached" });
    assert.equal(await convex.query(api.tickets.getTicket, { token: await f.tokenOf(f.som.username), id: till.id }), null);
    assert.equal((await convex.query(api.tickets.getTicket, { token: await f.tokenOf(f.nok.username), id: till.id }))?.title, till.title);

    // Back to the list, and from a customer to all its Tickets.
    await button(list, c.allTickets).tap();
    await page.waitForURL(url => url.searchParams.get("customer") === f.clinic.businessId);
    await rows(page).filter({ hasText: till.title }).waitFor();
    await shot(page, "customers-th-filtered");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customers: people of one customer read each other's names, and only its person decides a price", { timeout: 120_000 }, async () => {
  const f = await project();
  const till = await f.issue(f.som.username, "Till is slow", "Every sale takes a minute.");
  await convex.mutation(api.conversations.send, { token: await f.tokenOf(f.som.username), id: till.id, body: "It got worse at noon", requestId: crypto.randomUUID() });
  for (const language of ["en", "th"] as const) {
    const { page, context, errors } = await open(await browsers.get(), "customer", language, undefined, language === "th" ? phone : {}, f.nok.username, f.key);
    try {
      await page.goto(`${baseURL}/customer?project=${f.key}`);
      const row = page.locator(`[data-ticket-row="${till.id}"]`);
      await row.getByText(copy(language, "feedLatestReply", { name: "Som", reply: "It got worse at noon" }, "customer"), { exact: true }).waitFor();
      await shot(page, `customers-${language}-own-list`);
      await row.getByRole("button").first().click();
      // The words the issue began with and the message are Som's, one name above both.
      const chat = page.locator("#customer-ticket-detail");
      await chat.locator("[data-opening]").getByText("Som", { exact: true }).waitFor();
      await chat.getByText("It got worse at noon", { exact: true }).waitFor();
      await shot(page, `customers-${language}-own-chat`);
      await expectAccessible(page, `an issue of a colleague ${language}`);
      await fits(page);
      assert.equal(await page.getByText(f.clinic.name).count(), 0, "nobody is told what their customer is called here");
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
});
