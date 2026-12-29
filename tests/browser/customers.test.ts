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
import { lineCopy } from "../../src/features/line/line-copy";
import { colleagueCopy } from "../../src/features/questions/colleague-copy";
import { questionCopy } from "../../src/features/questions/question-copy";
import { staffCopy } from "../../src/lib/staff-copy";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { expectAccessible } from "./a11y";
import { baseURL, convex, copy, localIdentityAdmin, open, projectSwitcher, seed, signIn, suiteBrowser, workflowTest as test, type Language } from "./harness";
import { lineGroup, until } from "./line-group";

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
async function openCustomers(page: Page, language: Language, narrow = language === "th") {
  if (narrow) await projectSwitcher(page, language).click();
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
    const dialog = page.getByRole("dialog", { name: c.customer, exact: true });
    const chooseClinic = async () => {
      await change.click();
      await choose(dialog, page, c.customer, "baan suan", new RegExp(`^${f.clinic.name}`));
    };
    await chooseClinic();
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
    const notice = page.locator("[data-sonner-toast]");
    await button(notice.filter({ hasText: staffCopy.en.changed.customer }), copy("en", "undo")).click();
    await change.waitFor();
    assert.equal((await convex.query(api.tickets.getTicket, { token: await f.tokenOf(f.ploy.username), id: theirs.id }))?.title, theirs.title);

    // Once somebody of the new customer wrote on it, Undo says why it does not, and the way to do it anyway is beside that.
    const nok = await f.tokenOf(f.nok.username);
    await chooseClinic();
    await button(dialog, c.save).click();
    await button(ask, c.changeCustomer).click();
    const undo = button(notice.filter({ hasText: staffCopy.en.changed.customer }), copy("en", "undo"));
    await undo.waitFor();
    await convex.mutation(api.conversations.send, { token: nok, id: theirs.id, body: "Only we may read this", requestId: crypto.randomUUID() });
    await undo.click();
    const refused = notice.filter({ hasText: `${theirs.reference} · ${c.undoSaid(f.dental.name)}` });
    await refused.waitFor();
    await shot(page, "customers-en-undo-refused");
    assert.equal((await f.read(theirs.id)).customer?.name, f.clinic.name);
    await button(refused, c.changeCustomer).click();
    await dialog.waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });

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

test("customers: people of one customer read each other's names, and only its person decides a price", { timeout: 180_000 }, async () => {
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
  // Som is with the other customer now, and what they wrote stays: it is somebody else's, never Nok's own.
  const said = (await convex.query(api.conversations.page, { token: seed.sessions[0], id: till.id, paginationOpts: { numItems: 10, cursor: null } })).page[0]._id;
  await convex.mutation(api.conversations.send, { token: seed.sessions[0], id: till.id, body: "We look at it today", inReplyTo: said, requestReply: false, requestId: crypto.randomUUID() });
  await convex.mutation(api.businesses.movePerson, { token: seed.sessions[0], projectId: f.projectId, personId: f.som.customerId, to: { businessId: f.dental.businessId }, bring: false });
  for (const language of ["en", "th"] as const) {
    const { page, context, errors } = await open(await browsers.get(), "customer", language, undefined, language === "th" ? phone : {}, f.nok.username, f.key);
    try {
      await page.goto(`${baseURL}/customer?project=${f.key}&ticket=${till.id}`);
      const chat = page.locator("#customer-ticket-detail"), somebody = copy(language, "threadOther", {}, "customer");
      await chat.locator("[data-opening]").getByText(somebody, { exact: true }).waitFor();
      await chat.getByText(`${somebody} · It got worse at noon`, { exact: true }).waitFor();
      assert.equal(await chat.getByText("Som", { exact: true }).count(), 0);
      await shot(page, `customers-${language}-somebody-else`);
      await fits(page);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
});

/** What the field for a customer shows after a press on Submit, and that nothing was made by it. */
async function held(form: Locator, name: string, words: string, says: string) {
  const field = form.getByRole("combobox", { name, exact: true });
  await form.getByText(says, { exact: true }).waitFor();
  assert.deepEqual([await field.inputValue(), await field.evaluate(element => element === document.activeElement)], [words, true]);
}

test("customers: a name that was typed and not chosen is never dropped, nor saved as the one chosen before", { timeout: 180_000 }, async () => {
  const f = await project();
  const made = async () => (await convex.query(api.tickets.pageTickets, { token: seed.sessions[0], projectId: f.projectId, lifecycle: "active", paginationOpts: { numItems: 20, cursor: null } })).page;
  for (const [name, language, device] of [["computer", "en", { viewport: { width: 1280, height: 800 } }], ["tablet", "en", { viewport: { width: 820, height: 1180 }, hasTouch: true }], ["phone", "th", phone]] as const) {
    const c = customersCopy[language], finger = name !== "computer", before = (await made()).length;
    const { page, context, errors } = await open(await browsers.get(), "staff", language, undefined, device);
    const press = async (target: Locator) => finger ? await target.tap() : await target.click();
    try {
      await page.goto(`${baseURL}/staff?project=${f.key}&view=queue`);
      const start = async () => { await press(button(page, copy(language, "newTicket")).filter({ visible: true }).first()); return page.locator("[role=dialog]"); };
      // By its words: an open list hides the rest from a screen reader, and a finger or a mouse reaches it all the same.
      const form = await start(), send = form.locator("button", { hasText: copy(language, "submitTicket") }), forWhom = form.getByRole("combobox", { name: c.forWhom, exact: true });
      const person = form.getByLabel(c.person, { exact: true }), title = `Typed ${name}`;

      // Closed with nothing but a customer in it, the next one starts with nobody.
      await forWhom.fill("rim nam");
      await press(page.getByRole("option", { name: new RegExp(`^${f.dental.name}`) }));
      await form.getByText(c.allRead(f.dental.name), { exact: true }).waitFor();
      await press(button(form, copy(language, "closeDialog")));
      await form.waitFor({ state: "detached" });
      await start();
      assert.equal(await forWhom.inputValue(), "");
      assert.equal(await person.count(), 0);

      // Chosen, then typed over with a part of another name: the one before is gone from everything the form says.
      await form.locator("#title").fill(title);
      await forWhom.fill("rim nam");
      await press(page.getByRole("option", { name: new RegExp(`^${f.dental.name}`) }));
      await person.waitFor();
      await forWhom.fill("Baan Suan");
      await person.waitFor({ state: "detached" });
      assert.equal(await form.getByText(f.dental.name, { exact: false }).count(), 0);
      await press(send);
      await held(form, c.forWhom, "Baan Suan", c.chooseOrClear);
      await shot(page, `customers-${name}-typed`);
      await expectAccessible(page, `a customer that is not chosen, ${name}`);
      await page.keyboard.press("Tab");
      assert.equal(await forWhom.inputValue(), "Baan Suan");

      // The whole name of the only one called so: it is chosen and shown first, and the next press saves it.
      await forWhom.fill(`  ${f.clinic.name.toLowerCase()} `);
      await press(send);
      await held(form, c.forWhom, f.clinic.name, c.chosenNow(f.clinic.name));
      await form.getByText(c.allRead(f.clinic.name), { exact: true }).waitFor();
      await shot(page, `customers-${name}-chosen`);
      assert.equal((await made()).length, before);
      // Tab does the same without a press on Submit.
      await forWhom.fill(f.dental.name);
      await page.waitForTimeout(400);
      await page.keyboard.press("Tab");
      await form.getByText(c.allRead(f.dental.name), { exact: true }).waitFor();
      await forWhom.fill(f.clinic.name);
      await page.waitForTimeout(400);
      await page.keyboard.press("Tab");
      await form.getByText(c.allRead(f.clinic.name), { exact: true }).waitFor();
      await press(send);
      await form.waitFor({ state: "detached" });
      const [ticket, ...rest] = (await made()).filter(row => row.title === title);
      assert.deepEqual([ticket.customer?.name, rest.length], [f.clinic.name, 0]);
      await fits(page);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
});

test("customers: a new LINE chat is not approved while a name stands unchosen in its field", { timeout: 120_000 }, async () => {
  const { key, projectId, chat } = await lineGroup("H"), c = customersCopy.en, l = lineCopy.en;
  const name = `Baan Suan Clinic ${key}`;
  const { businessId } = await convex.mutation(api.businesses.create, { token: seed.sessions[0], projectId, name });
  await admin(internal.seed.installBrowserCustomer, { projectId, businessId, displayName: "Nok" });
  const now = async () => {
    const [bot] = await convex.query(api.line.listBots, { token: seed.sessions[0], projectId });
    return (await convex.query(api.line.listChats, { token: seed.sessions[0], botId: bot._id }))[0];
  };
  const { page, context, errors } = await open(await browsers.get(), "staff", "en", undefined, phone);
  try {
    await page.goto(`${baseURL}/staff/settings/line?project=${key}`);
    const field = page.getByRole("combobox", { name: l.customerOptional, exact: true });
    const approve = page.locator("form").filter({ has: field }).locator('button[type="submit"]');
    await field.fill("Baan");
    await approve.tap();
    await held(page.locator("form").filter({ has: field }), l.customerOptional, "Baan", c.chooseOrClear);
    await shot(page, "customers-line-typed");
    assert.equal((await now()).state, "pending");
    await field.fill(name);
    await approve.tap();
    await page.getByText(c.chosenNow(name), { exact: true }).waitFor();
    await approve.tap();
    await until(async () => (await now()).state === "active", "the approved chat");
    assert.equal((await now()).businessId, businessId);

    // Its person moves away: the form says so, and saving it as it stands works.
    const person = (await convex.query(api.businesses.list, { token: seed.sessions[0], projectId })).customers.find(row => row.businessId === businessId)!.people[0].personId;
    const settings = { token: seed.sessions[0], chatId: chat._id, joinedAt: chat.joinedAt, approve: false, notify: "own" as const, allowCreate: true };
    await convex.mutation(api.line.updateChat, { ...settings, customer: { businessId, personId: person } });
    await convex.mutation(api.businesses.movePerson, { token: seed.sessions[0], projectId, personId: person, to: { name: `Rim Nam Dental ${key}` }, bring: false });
    const [bot] = await convex.query(api.line.listBots, { token: seed.sessions[0], projectId });
    await page.goto(`${baseURL}/staff/settings/line?project=${key}`);
    await page.getByRole("button", { name: new RegExp(`^${bot.name} `) }).tap();
    await button(page, l.edit).tap();
    const dialog = page.getByRole("dialog", { name: l.editChat, exact: true });
    await dialog.getByText(l.personMoved("Nok"), { exact: false }).waitFor();
    await shot(page, "customers-line-moved");
    await expectAccessible(page, "a chat whose person moved");
    await button(dialog, l.save).tap();
    await dialog.waitFor({ state: "detached" });
    const saved = await now();
    assert.deepEqual([saved.businessId, saved.ownerCustomerId, saved.personMoved], [businessId, undefined, undefined]);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customers: the second of two colleagues who answer at once reads the first answer and keeps their own", { timeout: 180_000 }, async () => {
  const f = await project(), till = await f.issue(f.som.username, "Which till is it?", "One of them stops.");
  const send = async (title: string, prompt: string, options: string[]) => {
    const { id, revision } = await convex.mutation(api.asks.saveDraft, { token: seed.sessions[0], ticketId: till.id, title, requestId: crypto.randomUUID(),
      questions: [{ id: "q1", prompt, answer: "one", required: true, options: options.map((label, at) => ({ id: `o${at}`, label })) }] });
    await convex.mutation(api.asks.send, { token: seed.sessions[0], id, expectedRevision: revision });
    return id;
  };
  for (const [name, language, device] of [["computer", "en", { viewport: { width: 1280, height: 800 } }], ["tablet", "en", { viewport: { width: 820, height: 1180 } }], ["phone", "th", phone]] as const) {
    const c = colleagueCopy[language], q = questionCopy[language];
    const askId = await send(`Tills ${name}`, "Which till stops?", ["The one by the door", "The one at the bar"]);
    const { page, context, errors } = await open(await browsers.get(), "customer", language, undefined, device, f.nok.username, f.key);
    try {
      await page.goto(`${baseURL}/customer?project=${f.key}&ticket=${till.id}&ask=${askId}`);
      const view = page.locator("[data-answer-view]");
      await view.getByRole("radio", { name: "The one at the bar" }).check({ force: true });
      // Som is faster.
      await convex.mutation(api.asks.answer, { token: await f.tokenOf(f.som.username), id: askId, answers: [{ questionId: "q1", choices: ["o0"] }], requestId: crypto.randomUUID(), replaces: null });
      await view.getByText(c.answeredBy("Som"), { exact: true }).waitFor();
      const mine = view.locator("section").filter({ has: page.getByRole("heading", { name: c.notSent, exact: true }) });
      await mine.getByText("The one at the bar", { exact: true }).waitFor();
      await shot(page, `customers-${name}-second-answer`);
      await expectAccessible(page, `a second answer, ${name}`);
      await fits(page);
      // The words are there after a reload as well.
      await page.reload();
      await mine.getByText("The one at the bar", { exact: true }).waitFor();
      await button(mine, c.useMine).click();
      assert.equal(await view.getByRole("radio", { name: "The one at the bar" }).isChecked(), true);
      await button(view, q.send).click();
      await view.getByText(q.sent, { exact: true }).waitFor();
      assert.deepEqual((await convex.query(api.asks.get, { token: seed.sessions[0], id: askId })).answers, [{ questionId: "q1", choices: ["o1"] }]);

      // An amount in a question: a colleague reads it and who decides, and has nothing to press.
      const price = await send(`Reader ${name}`, "Which reader?", ["The small one, 4,500 baht", "The large one, 8,000 baht"]);
      await page.goto(`${baseURL}/customer?project=${f.key}&ticket=${till.id}&ask=${price}`);
      await view.getByText(c.price("Som"), { exact: true }).waitFor();
      await view.getByText("The small one, 4,500 baht", { exact: true }).waitFor();
      assert.deepEqual([await view.getByRole("radio").count(), await button(view, q.send).count()], [0, 0]);
      await shot(page, `customers-${name}-price`);
      await expectAccessible(page, `a price for a colleague, ${name}`);
      await fits(page);
      assert.deepEqual(errors, []);
      for (const id of [askId, price]) await convex.mutation(api.asks.withdraw, { token: seed.sessions[0], id }).catch(() => undefined);
    } finally { await context.close(); }
  }
});

test("customers: the Owner reads what stays before a person moves, and finds people by username and when disabled", { timeout: 180_000 }, async () => {
  const f = await project(), c = customersCopy.en;
  const one = await f.issue(f.som.username, "Drawer sticks", "It opens halfway."), two = await f.issue(f.som.username, "Scanner beeps", "All the time.");
  await convex.mutation(api.conversations.send, { token: await f.tokenOf(f.nok.username), id: one.id, body: "Mine too", requestId: crypto.randomUUID() });
  // The search shows once there are more than a few.
  for (let at = 1; at <= 8; at++) await convex.mutation(api.businesses.create, { token: seed.sessions[0], projectId: f.projectId, name: `Café Nine ${f.mark} ${at}` });
  for (const [name, device] of [["computer", { viewport: { width: 1280, height: 800 } }], ["tablet", { viewport: { width: 820, height: 1180 } }]] as const) {
    const { page, context, errors } = await open(await browsers.get(), "staff", "en", undefined, device);
    try {
      await page.goto(`${baseURL}/staff?project=${f.key}&view=table`);
      await openCustomers(page, "en", name === "tablet");
      const list = page.getByRole("dialog"), search = list.getByRole("searchbox", { name: c.find });
      await search.fill(f.som.username);
      // On the tablet Som has moved already.
      const [theirs, others] = name === "computer" ? [f.clinic, f.dental] : [f.dental, f.clinic];
      const found = list.getByRole("button", { name: new RegExp(`^${theirs.name}`) });
      await found.waitFor();
      assert.equal(await list.getByRole("button", { name: new RegExp(`^${others.name}`) }).count(), 0);
      await shot(page, `customers-${name}-by-username`);
      await expectAccessible(page, `customers found by a username, ${name}`);
      await fits(page);
      await found.click();
      if (name === "tablet") {
        await button(list, c.forPerson("Som")).waitFor();
        await shot(page, `customers-${name}-one`);
        continue;
      }
      await button(list, c.forPerson("Som")).click();
      await page.getByRole("menuitem", { name: c.move, exact: true }).click();
      const move = page.getByRole("dialog", { name: c.moveTitle("Som"), exact: true });
      // Words that are nobody yet do not move anybody either.
      await move.getByRole("combobox", { name: c.moveTo, exact: true }).fill("rim");
      // The open list lies over the button here, so it is closed first.
      await move.getByText(f.clinic.name, { exact: true }).click();
      await button(move, c.moveNow).click();
      await held(move, c.moveTo, "rim", c.chooseOrClear);
      await choose(move, page, c.moveTo, "rim nam", new RegExp(`^${f.dental.name}`));
      await move.getByLabel(c.bring, { exact: true }).check();
      await move.getByText(c.bringStays(1, false, f.clinic.name), { exact: false }).waitFor();
      await move.getByText(c.reportsStay(f.clinic.name), { exact: false }).waitFor();
      await shot(page, `customers-${name}-move`);
      await expectAccessible(page, "moving a person whose Ticket stays");
      await button(move, c.moveNow).click();
      await move.waitFor({ state: "detached" });
      await until(async () => (await f.read(two.id)).customer?.name === f.dental.name, "the Ticket that goes along");
      assert.equal((await f.read(one.id)).customer?.name, f.clinic.name);
      // A disabled person is still found, so that the Owner can turn them on again.
      const { personId } = (await convex.query(api.businesses.list, { token: seed.sessions[0], projectId: f.projectId })).customers.find(row => row.businessId === f.dental.businessId)!.people.find(person => person.name === "Ploy")!;
      await convex.mutation(api.identity.setCustomerAccess, { token: seed.sessions[0], customerId: personId, status: "disabled" });
      await page.goto(`${baseURL}/staff?project=${f.key}&view=table`);
      await openCustomers(page, "en");
      await search.fill("ploy");
      await list.getByRole("button", { name: new RegExp(`^${f.dental.name}`) }).waitFor();
      await shot(page, `customers-${name}-disabled`);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
});

test("customers: two long names that differ at the end can be told apart in the table", { timeout: 120_000 }, async () => {
  const f = await project(), token = seed.sessions[0];
  const names = ["North", "South"].map(end => `Baan Suan Dental Clinic and Laboratory ${f.mark}, Branch ${end}`);
  for (const name of names) {
    const { businessId } = await convex.mutation(api.businesses.create, { token, projectId: f.projectId, name });
    await convex.mutation(api.tickets.createTicket, { token, projectId: f.projectId, title: `Printer of ${name.slice(-5)}`, description: "", media: [], customer: { businessId }, requestId: crypto.randomUUID() });
  }
  for (const [name, viewport] of [["computer", { width: 1280, height: 800 }], ["wide", { width: 1600, height: 900 }], ["tablet", { width: 820, height: 1180 }]] as const) {
    const { page, context, errors } = await open(await browsers.get(), "staff", "en", undefined, { viewport });
    try {
      await page.goto(`${baseURL}/staff?project=${f.key}&view=table`);
      for (const whole of names) {
        const cell = page.locator("#staff-ticket-results").getByTitle(whole, { exact: true }).filter({ visible: true }).first();
        await cell.waitFor();
        assert.equal(await cell.innerText(), whole);
        assert.equal(await cell.evaluate(element => element.scrollHeight <= element.clientHeight + 1 && element.scrollWidth <= element.clientWidth + 1), true, `${whole} is cut at ${viewport.width}`);
      }
      await shot(page, `customers-${name}-table`);
      await fits(page);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
});
