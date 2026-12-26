import assert from "node:assert/strict";
import { after } from "node:test";
import { api } from "../../convex/_generated/api";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { baseURL, convex, copy, open as openWith, projectSwitcher, seed, suiteBrowser, workflowTest as test, type Language } from "./harness";
import { touchBox } from "./touch";

const browsers = suiteBrowser();
after(() => browsers.close());
const open = async (language?: Language) => openWith(await browsers.get(), "customer", language);

for (const language of ["en", "th"] as const) test(`customer ${language}: Ticket header fits in one phone row`, async () => {
  const { page, context } = await open(language);
  try {
    await page.goto(`${baseURL}/customer?project=POS&ticket=${seed.tickets[1]}`);
    await page.getByRole("button", { name: copy(language, "detailBack", {}, "customer"), exact: true }).waitFor();
    const header = page.locator("main > header");
    const wordmark = header.getByText(copy(language, "appName"), { exact: true });
    const project = projectSwitcher(page, language);
    // Unread news sits on the rows now, so the header has no inbox.
    assert.equal(await header.getByRole("button", { name: copy(language, "ticketInbox", {}, "customer"), exact: true }).count(), 0);
    const account = header.getByRole("button", { name: copy(language, "customerQueueMore"), exact: true });
    const create = header.getByRole("button", { name: copy(language, "newTicket", {}, "customer"), exact: true });
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      // An open issue brings its own bar, and nothing under it moves the page.
      const back = page.getByRole("button", { name: copy(language, "detailBack", {}, "customer"), exact: true });
      const bar = page.locator("#customer-ticket-detail > nav");
      assert.equal(await header.isVisible(), false);
      assert.ok((await bar.boundingBox())!.height <= 56);
      await page.evaluate(() => scrollTo({ top: 600, behavior: "instant" }));
      assert.equal(await page.evaluate(() => scrollY), 0);
      assert.equal(Math.round((await bar.boundingBox())!.y), 0);
      await back.click();
      await header.waitFor();
      assert.equal(await wordmark.isVisible(), false);
      const projectKey = project.getByText("POS", { exact: true });
      await projectKey.waitFor();
      assert.equal(await project.innerText(), "POS");
      assert.ok(await projectKey.evaluate(el => el.scrollWidth <= el.clientWidth + 1), "Project key is readable without clipping");
      const toolbar = await header.boundingBox();
      assert.ok(toolbar && toolbar.height <= 56, `Header height at ${width}px: ${toolbar?.height}`);
      for (const control of [project, create, account]) {
        const box = await touchBox(control);
        assert.ok(box && box.height >= 44 && box.width >= 44 && box.x >= 0 && box.x + box.width <= width);
        assert.ok(Math.abs(box.y + box.height / 2 - (toolbar.y + toolbar.height / 2)) <= 1);
      }
      await page.goto(`${baseURL}/customer?project=POS&ticket=${seed.tickets[1]}`);
      await back.waitFor();
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    assert.equal(await wordmark.count(), 0);
    await project.getByText(/\(POS\)/).waitFor();
    assert.match(await project.innerText(), /\(POS\)/);
  } finally { await context.close(); }
});

test("customer opening viewport keeps the first Ticket below one sticky toolbar", async () => {
  const { page, context } = await open();
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${baseURL}/customer?project=POS`);
    const toolbar = page.locator("main > header");
    const first = page.locator("button[data-ticket-id]").first();
    await first.waitFor();
    const bounds = await first.boundingBox();
    assert.ok(bounds && bounds.y <= 608 && bounds.y + bounds.height <= 844);
    assert.equal(await page.getByRole("button", { name: copy("en", "newTicket", {}, "customer"), exact: true }).count(), 1);
    await page.evaluate(() => window.scrollTo(0, 300));
    await page.waitForFunction(() => window.scrollY > 0);
    const sticky = await toolbar.boundingBox();
    assert.ok(sticky && sticky.y >= 0 && sticky.y <= 4 && sticky.height <= 56);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  } finally { await context.close(); }
});

for (const language of ["en", "th"] as const) test(`customer ${language}: an old filter link is harmless and Back keeps the search`, async () => {
  const { page, context, errors } = await open(language);
  try {
    await page.setViewportSize({ width: 320, height: 740 });
    await page.goto(`${baseURL}/customer?project=POS&filter=waiting&q=Printer`);
    const query = page.getByLabel(copy(language, "customerQueueSearch", {}, "customer"), { exact: true });
    await page.locator("button[data-ticket-id]").first().waitFor();
    await projectSwitcher(page, language).getByText("POS", { exact: true }).waitFor();
    assert.equal(await query.inputValue(), "Printer");
    assert.equal(await page.getByRole("group", { name: copy(language, "filterTickets", {}, "customer") }).count(), 0);
    // The old status does not narrow the search. Rows on this phone come first, the server adds the others.
    await page.getByRole("status").filter({ hasText: /\d/ }).first().waitFor();
    const states = new Set((await page.locator("[data-status-label]").allInnerTexts()).map(text => text.trim()));
    assert.ok(states.size > 1, `search covers every state: ${[...states]}`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
    const first = page.locator("button[data-ticket-id]").first();
    const id = await first.getAttribute("data-ticket-id");
    await first.press("Enter");
    await page.waitForURL(url => url.searchParams.get("ticket") === id && url.searchParams.get("q") === "Printer");
    await page.getByRole("button", { name: copy(language, "detailBack", {}, "customer"), exact: true }).waitFor();
    await page.locator("#customer-ticket-detail h2").first().waitFor();
    await page.goBack();
    await page.waitForURL(url => !url.searchParams.has("ticket") && url.searchParams.get("q") === "Printer");
    await page.waitForFunction(ticket => document.activeElement?.getAttribute("data-ticket-id") === ticket, id);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer home follows the window beside an open Ticket", async () => {
  const { page, context } = await open();
  try {
    await page.getByRole("button", { name: copy("en", "closeDialog"), exact: true }).click();
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.locator("button[data-ticket-id]").first().click();
    await page.waitForURL(url => url.searchParams.has("ticket"));
    const search = page.getByLabel(copy("en", "customerQueueSearch", {}, "customer"), { exact: true });
    const turn = page.getByRole("heading", { name: new RegExp("^" + copy("en", "customerStateYourTurn", {}, "customer")) });
    await search.waitFor();
    await turn.waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await search.waitFor({ state: "hidden" });
    await turn.waitFor({ state: "hidden" });
    await page.setViewportSize({ width: 1280, height: 800 });
    await search.waitFor();
    await turn.waitFor();
  } finally { await context.close(); }
});

test("customer search finds older and resolved Tickets", async () => {
  const { page, context, token, errors } = await open();
  try {
    await page.getByRole("button", { name: copy("en", "closeDialog"), exact: true }).click();
    const query = page.getByLabel(copy("en", "customerQueueSearch", {}, "customer"), { exact: true });
    const older = page.getByRole("button", { name: copy("en", "loadOlder", {}, "customer"), exact: true });
    const rows = page.locator("button[data-ticket-id]");
    const working = page.locator('[data-home-section="working"] button[data-ticket-id]');
    const projectId = seed.projects.find(project => project.key === "POS")!.id;
    const scope = { projectId, lifecycle: "active" as const };
    // The oldest of Alice's seeded In progress Tickets lies beyond the first page of "We're on it".
    const found = await convex.query(api.tickets.searchTickets, { ...scope, token, status: "in_progress", search: "Printer queue fixture" });
    const target = found.matches.find(ticket => ticket.title === "Printer queue fixture 7");
    assert.ok(target, "seeded older active Ticket");
    const reference = formatTicketNumber(target.ticketNumber, target.projectKey);
    const targetRow = page.locator(`button[data-ticket-id="${target._id}"]`);
    const [fixed] = (await convex.query(api.tickets.searchTickets, { ...scope, token, status: "done", search: "Printer queue fixture 4" })).matches
      .filter(ticket => ticket.title === "Printer queue fixture 4");
    assert.ok(fixed, "seeded resolved Ticket");

    await older.waitFor();
    assert.equal(await targetRow.count(), 0, "the older Ticket is beyond the first page");
    await query.fill("quartz");
    await rows.filter({ hasText: "Printer calibration" }).waitFor();
    assert.equal(await rows.filter({ hasText: "quartz calibration" }).count(), 0, "the other customer's Ticket stays hidden");
    assert.equal(await older.count(), 0, "search has its own result cap");
    await query.fill("Printer queue fixture");
    await rows.nth(1).waitFor();
    const nextId = await rows.nth(1).getAttribute("data-ticket-id");
    await rows.nth(1).click();
    await page.waitForFunction(id => new URL(location.href).searchParams.get("ticket") === id, nextId);
    // On a computer the list stands beside the issue, and Back is there for the keyboard.
    await page.getByRole("button", { name: copy("en", "detailBack", {}, "customer"), exact: true }).press("Enter");

    // One query reaches every state: a resolved Ticket needs no second step.
    await query.fill(formatTicketNumber(fixed.ticketNumber, fixed.projectKey));
    await page.locator(`button[data-ticket-id="${fixed._id}"]`).waitFor();
    await query.fill(reference);
    await targetRow.waitFor();
    assert.equal(await query.inputValue(), reference);
    await targetRow.click();
    await page.getByRole("heading", { name: target.title, exact: true }).waitFor();
    await page.goBack();
    await page.waitForFunction(id => document.activeElement?.getAttribute("data-ticket-id") === id, target._id);
    assert.equal(await query.inputValue(), reference);

    const clear = page.getByRole("button", { name: copy("en", "clearSearch"), exact: true });
    // Compact with a mouse, 44 px to touch on phones.
    for (const [width, min] of [[390, 44], [1280, 24]] as const) {
      await page.setViewportSize({ width, height: 844 });
      const clearSize = await touchBox(clear);
      assert.ok(clearSize && clearSize.width >= min && clearSize.height >= min, `${width}px: ${JSON.stringify(clearSize)}`);
    }
    await clear.press("Enter");
    await page.waitForURL(url => !url.searchParams.has("q"));
    assert.equal(await query.inputValue(), "");
    assert.equal(await query.evaluate(input => input === document.activeElement), true);
    await clear.waitFor({ state: "hidden" });
    await older.waitFor();
    const firstPage = await working.count();
    assert.ok(firstPage > 0 && firstPage <= 20, `clearing search restores the first browse page: ${firstPage}`);
    await older.click();
    await page.waitForFunction(count => document.querySelectorAll('[data-home-section="working"] button[data-ticket-id]').length > count, firstPage);
    const loaded = await working.count();
    await query.fill(reference);
    await targetRow.waitFor();
    await clear.click();
    await working.nth(loaded - 1).waitFor();
    assert.equal(await working.count(), loaded, "clearing search restores the loaded browse pages");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer who comes back reads the last list before the server answers; it goes with the session", async () => {
  const { page, context, refreshToken, errors } = await open();
  const kept = () => page.evaluate(() => Object.keys(sessionStorage).filter(key => key.startsWith("track-ease.last.")).length);
  try {
    await page.goto(`${baseURL}/customer?project=POS`);
    const rows = page.locator("button[data-ticket-id]");
    await rows.first().waitFor();
    await page.waitForFunction(() => Object.keys(sessionStorage).filter(key => key.startsWith("track-ease.last.tickets.")).length === 3);
    const before = await rows.first().getAttribute("data-ticket-id");

    let silent = true;
    await page.routeWebSocket(url => url.pathname.endsWith("/sync"), socket => { if (!silent) socket.connectToServer(); });
    await page.reload();
    await rows.first().waitFor();
    assert.equal(await rows.first().getAttribute("data-ticket-id"), before);
    // An issue opened meanwhile waits for the server; it does not fail.
    await rows.first().click();
    await page.getByRole("button", { name: copy("en", "detailBack", {}, "customer"), exact: true }).waitFor();
    await page.goto(`${baseURL}/customer?project=POS`);
    await rows.first().waitFor();

    // The session ended elsewhere: the server says so, and nothing stays behind.
    silent = false;
    await convex.mutation(api.auth.signOut, { refreshToken });
    await page.reload();
    await page.waitForURL(url => url.pathname === "/customer/login");
    await page.getByRole("heading", { name: copy("en", "customerSignIn", {}, "customer"), exact: true }).waitFor();
    assert.equal(await kept(), 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer who signs out leaves no list in the tab", async () => {
  const { page, context } = await open();
  try {
    await page.goto(`${baseURL}/customer?project=POS`);
    await page.waitForFunction(() => Object.keys(sessionStorage).some(key => key.startsWith("track-ease.last.tickets.")));
    await page.locator("main > header").getByRole("button", { name: copy("en", "customerQueueMore"), exact: true }).click();
    await page.getByRole("menuitem", { name: copy("en", "signOut"), exact: true }).click();
    await page.waitForURL(url => url.pathname === "/customer/login");
    assert.deepEqual(await page.evaluate(() => Object.keys(sessionStorage).filter(key => key.startsWith("track-ease.last."))), []);
  } finally { await context.close(); }
});
