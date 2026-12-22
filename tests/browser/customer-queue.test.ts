import assert from "node:assert/strict";
import { after } from "node:test";
import { api } from "../../convex/_generated/api";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { baseURL, convex, copy, open as openWith, projectSwitcher, seed, suiteBrowser, workflowTest as test, type Language } from "./harness";

const browsers = suiteBrowser();
after(() => browsers.close());
const open = async (language?: Language) => openWith(await browsers.get(), "customer", language);

for (const language of ["en", "th"] as const) test(`customer ${language}: Ticket header fits in one phone row`, async () => {
  const { page, context } = await open(language);
  try {
    await page.goto(`${baseURL}/customer?project=POS&ticket=${seed.tickets[1]}`);
    await page.getByRole("button", { name: copy(language, "detailBack"), exact: true }).waitFor();
    const header = page.locator("main > header");
    const wordmark = header.getByText(copy(language, "appName"), { exact: true });
    const project = projectSwitcher(page, language);
    const inbox = header.getByRole("button", { name: copy(language, "ticketInbox"), exact: true });
    const account = header.getByRole("button", { name: copy(language, "customerQueueMore"), exact: true });
    const create = header.getByRole("button", { name: copy(language, "newTicket"), exact: true });
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      assert.equal(await wordmark.isVisible(), false);
      const projectKey = project.getByText("POS", { exact: true });
      await projectKey.waitFor();
      assert.equal(await project.innerText(), "POS");
      assert.ok(await projectKey.evaluate(el => el.scrollWidth <= el.clientWidth + 1), "Project key is readable without clipping");
      const toolbar = await header.boundingBox();
      assert.ok(toolbar && toolbar.height <= 56, `Header height at ${width}px: ${toolbar?.height}`);
      for (const control of [project, create, inbox, account]) {
        const box = await control.boundingBox();
        assert.ok(box && box.height >= 44 && box.width >= 44 && box.x >= 0 && box.x + box.width <= width);
        assert.ok(Math.abs(box.y + box.height / 2 - (toolbar.y + toolbar.height / 2)) <= 1);
      }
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
    assert.equal(await page.getByRole("button", { name: copy("en", "newTicket"), exact: true }).count(), 1);
    await page.evaluate(() => window.scrollTo(0, 300));
    await page.waitForFunction(() => window.scrollY > 0);
    const sticky = await toolbar.boundingBox();
    assert.ok(sticky && sticky.y >= 0 && sticky.y <= 4 && sticky.height <= 56);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  } finally { await context.close(); }
});

for (const language of ["en", "th"] as const) test(`customer ${language}: phone filters preserve search and restore the linked status on Back`, async () => {
  const { page, context } = await open(language);
  try {
    await page.setViewportSize({ width: 320, height: 740 });
    await page.goto(`${baseURL}/customer?project=POS&filter=waiting&q=Printer`);
    const filters = page.getByRole("group", { name: copy(language, "filterTickets") });
    const waiting = filters.getByRole("button", { name: copy(language, "customerQueueWaiting"), exact: true });
    const resolved = filters.getByRole("button", { name: copy(language, "resolvedTickets"), exact: true });
    const active = filters.getByRole("button", { name: copy(language, "customerQueueAllActive"), exact: true });
    assert.equal(await waiting.getAttribute("aria-pressed"), "true");
    await projectSwitcher(page, language).getByText("POS", { exact: true }).waitFor();
    const targets = await filters.getByRole("button").evaluateAll(buttons => buttons.map(button => {
      const { left, right, width, height } = button.getBoundingClientRect();
      return { label: button.textContent, left, right, width, height };
    }));
    assert.equal(targets.length, 4);
    for (const target of targets) {
      assert.ok(target.left >= 0 && target.right <= 320 && target.width >= 44 && target.height >= 44, JSON.stringify(target));
    }
    await resolved.press("Enter");
    await page.waitForURL(url => url.searchParams.get("filter") === "done");
    await page.waitForFunction(() => document.activeElement?.id === "customer-results-heading");
    await active.click();
    await page.waitForURL(url => !url.searchParams.has("filter") && url.searchParams.get("q") === "Printer");
    await page.goBack();
    await page.waitForURL(url => url.searchParams.get("filter") === "done" && url.searchParams.get("q") === "Printer");
    assert.equal(await resolved.getAttribute("aria-pressed"), "true");
  } finally { await context.close(); }
});

test("customer status group follows the list when resizing beside an open Ticket", async () => {
  const { page, context } = await open();
  try {
    await page.getByRole("button", { name: copy("en", "closeDialog"), exact: true }).click();
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.locator("button[data-ticket-id]").first().click();
    await page.waitForURL(url => url.searchParams.has("ticket"));
    const filters = page.getByRole("group", { name: copy("en", "filterTickets") });
    await filters.waitFor();
    await page.setViewportSize({ width: 390, height: 844 });
    await filters.waitFor({ state: "hidden" });
    await page.setViewportSize({ width: 1280, height: 800 });
    await filters.waitFor();
    assert.equal(await filters.getByRole("button").count(), 4);
  } finally { await context.close(); }
});

test("customer search finds older Tickets and can include resolved Tickets", async () => {
  const { page, context, token, errors } = await open();
  try {
    await page.getByRole("button", { name: copy("en", "closeDialog"), exact: true }).click();
    const query = page.getByLabel(copy("en", "customerQueueSearch"), { exact: true });
    const filters = page.getByRole("group", { name: copy("en", "filterTickets") });
    const setStatus = async (key: "allTickets" | "customerQueueAllActive") => {
      await filters.getByRole("button", { name: new RegExp("^" + copy("en", key)) }).click();
    };
    const older = page.getByRole("button", { name: copy("en", "loadOlder"), exact: true });
    const rows = page.locator("button[data-ticket-id]");
    const projectId = seed.projects.find(project => project.key === "POS")!.id;
    const scope = { projectId, lifecycle: "active" as const };
    const resolved = await convex.query(api.tickets.searchTickets, { ...scope, token, status: "done", search: "Printer queue fixture" });
    const target = resolved.matches.find(ticket => ticket.title === "Printer queue fixture 4");
    assert.ok(target, "seeded older resolved Ticket");
    const reference = formatTicketNumber(target.ticketNumber, target.projectKey);
    const targetRow = page.locator(`button[data-ticket-id="${target._id}"]`);
    const noMatches = page.getByText(copy("en", "customerQueueSearchEmpty"), { exact: true });

    await setStatus("allTickets");
    await older.waitFor();
    assert.equal(await targetRow.count(), 0, "the resolved Ticket lies beyond the first page");
    await setStatus("customerQueueAllActive");
    await query.fill("quartz");
    await rows.filter({ hasText: "Printer calibration" }).waitFor();
    assert.equal(await rows.filter({ hasText: "quartz calibration" }).count(), 0, "the other customer's Ticket stays hidden");
    assert.equal(await older.count(), 0, "search has its own result cap");
    await query.fill("Printer queue fixture");
    await rows.nth(1).waitFor();
    const nextId = await rows.nth(1).getAttribute("data-ticket-id");
    await rows.first().click();
    await page.getByRole("button", { name: copy("en", "detailNext"), exact: true }).click();
    await page.waitForFunction(id => new URL(location.href).searchParams.get("ticket") === id, nextId);
    await page.getByRole("button", { name: copy("en", "detailBack"), exact: true }).click();

    await query.fill(reference);
    await noMatches.waitFor();
    await page.getByRole("button", { name: copy("en", "customerQueueSearchAllStatuses"), exact: true }).click();
    await targetRow.waitFor();
    assert.equal(await filters.getByRole("button", { name: copy("en", "allTickets"), exact: true }).getAttribute("aria-pressed"), "true");
    await page.waitForFunction(() => document.activeElement?.id === "customer-results-heading");
    assert.equal(new URL(page.url()).searchParams.get("filter"), "all");
    assert.equal(await query.inputValue(), reference);
    await targetRow.click();
    await page.getByRole("heading", { name: target.title, exact: true }).waitFor();
    await page.goBack();
    await page.waitForFunction(id => document.activeElement?.getAttribute("data-ticket-id") === id, target._id);
    assert.equal(await query.inputValue(), reference);

    const clear = page.getByRole("button", { name: copy("en", "clearSearch"), exact: true });
    // Compact with a mouse, 44 px on phones.
    for (const [width, min] of [[390, 44], [1280, 32]] as const) {
      await page.setViewportSize({ width, height: 844 });
      const clearSize = await clear.boundingBox();
      assert.ok(clearSize && clearSize.width >= min && clearSize.height >= min, `${width}px: ${JSON.stringify(clearSize)}`);
    }
    await clear.press("Enter");
    await page.waitForURL(url => !url.searchParams.has("q"));
    assert.equal(await query.inputValue(), "");
    assert.equal(new URL(page.url()).searchParams.get("filter"), "all");
    assert.equal(await query.evaluate(input => input === document.activeElement), true);
    await clear.waitFor({ state: "hidden" });
    await older.waitFor();
    assert.equal(await rows.count(), 20, "clearing search restores the first browse page");
    await older.click();
    await page.waitForFunction(() => document.querySelectorAll("button[data-ticket-id]").length === 40);
    assert.equal(await targetRow.count(), 0, "the resolved Ticket lies beyond the first 40 rows");

    await query.fill(reference);
    await targetRow.waitFor();
    await clear.click();
    await older.waitFor();
    assert.equal(await rows.count(), 40, "clearing search restores the loaded browse pages");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});
