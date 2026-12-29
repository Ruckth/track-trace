import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after } from "node:test";
import type { Page } from "playwright";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { chatCopy } from "../../src/features/tickets/chat/chat-copy";
import { questionCopy } from "../../src/features/questions/question-copy";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { baseURL, convex, copy, open as openWith, openDetails, picture, projectSwitcher, seed, suiteBrowser, workflowTest as test, type Language } from "./harness";
import { touchBox } from "./touch";

const browsers = suiteBrowser();
const [staff, alice] = seed.sessions, posProject = seed.projects.find(project => project.key === "POS")!.id;
const made: Id<"tickets">[] = [];
after(async () => {
  await browsers.close();
  // The suites after this one read Alice's list, where these would push the older issues off the first page.
  for (const id of made) {
    const ticket = await convex.query(api.tickets.getTicket, { token: staff, id });
    if (ticket && ticket.archivedAt === undefined) await convex.mutation(api.tickets.archiveTicket, { token: staff, id, expectedVersion: ticket.version });
  }
});
const open = async (language?: Language) => openWith(await browsers.get(), "customer", language);

for (const language of ["en", "th"] as const) test(`customer ${language}: Ticket header fits in one phone row`, async () => {
  const { page, context } = await open(language);
  try {
    await page.goto(`${baseURL}/customer?project=POS&ticket=${seed.tickets[1]}`);
    await page.getByRole("button", { name: copy(language, "detailBack", {}, "customer"), exact: true }).waitFor();
    const header = page.locator("#customer-list > header");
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
    const toolbar = page.locator("#customer-list > header");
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
    await page.locator("#customer-list > header").getByRole("button", { name: copy("en", "customerQueueMore"), exact: true }).click();
    await page.getByRole("menuitem", { name: copy("en", "signOut"), exact: true }).click();
    await page.waitForURL(url => url.pathname === "/customer/login");
    assert.deepEqual(await page.evaluate(() => Object.keys(sessionStorage).filter(key => key.startsWith("track-ease.last."))), []);
  } finally { await context.close(); }
});

/** Issues that nobody answered yet, the last one on top. */
async function makeIssues(...names: string[]) {
  const ids: Id<"tickets">[] = [];
  for (const name of names) ids.push(await convex.mutation(api.tickets.createTicket, { token: alice, projectId: posProject, requestId: crypto.randomUUID(),
    title: `${name} ${crypto.randomUUID().slice(0, 8)}`, description: `${name}: it stops after the second copy.`, media: [], annotations: [] }) as Id<"tickets">);
  made.push(...ids);
  return ids;
}
const teamSays = (id: Id<"tickets">, body: string) => convex.mutation(api.conversations.send, { token: staff, id, body, requestReply: false, requestId: crypto.randomUUID() });
const rowOf = (page: Page, id: string) => page.locator(`[data-ticket-row="${id}"]`);
const chatOf = (page: Page) => page.locator("#customer-ticket-detail");
const openIssue = (page: Page) => new URL(page.url()).searchParams.get("ticket");
const listWidth = (page: Page) => page.locator("#customer-list").evaluate(list => Math.round(list.getBoundingClientRect().width));
/** Straight to an address, past the form that `open` leaves open. */
async function openAt(id?: string, width = 1280, height = 800) {
  const opened = await open();
  await opened.page.setViewportSize({ width, height });
  await opened.page.goto(`${baseURL}/customer?project=POS${id ? `&ticket=${id}` : ""}`);
  await opened.page.locator("[data-ticket-row]").first().waitFor({ state: "attached" });
  if (id) await chatOf(opened.page).locator('[data-slot="bubble"]').first().waitFor();
  return opened;
}

test("customer list and chat stand side by side from 1024 pixels, and each scrolls on its own", async () => {
  const [id] = await makeIssues("Side by side");
  for (let index = 0; index < 14; index++) await teamSays(id, `Message ${index + 1} of the team`);
  const { page, context, errors } = await openAt();
  try {
    // Nothing opens by itself: that would mark it as read.
    await page.getByText(copy("en", "chooseIssue", {}, "customer"), { exact: true }).waitFor();
    assert.equal(openIssue(page), null);
    await rowOf(page, id).getByRole("button").first().click();
    await chatOf(page).locator('[data-slot="bubble"]').first().waitFor();
    const list = page.locator("#customer-list"), chat = page.locator('[data-slot="chat-scroll"]');
    const tops = () => page.evaluate(() => [scrollY, document.querySelector("#customer-list")!.scrollTop, document.querySelector('[data-slot="chat-scroll"]')!.scrollTop]);
    for (const width of [1280, 1024]) {
      await page.setViewportSize({ width, height: 800 });
      await list.evaluate(element => { element.scrollTop = 120; });
      await chat.evaluate(element => { element.scrollTop = 0; });
      assert.equal(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight && document.documentElement.scrollWidth <= innerWidth), true, `the page is as large as the window at ${width}`);
      const over = async (part: typeof list, by: number) => { const box = (await part.boundingBox())!; await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.wheel(0, by); await page.waitForTimeout(250); };
      const [, before] = await tops();
      assert.equal(before, 120);
      await over(chat, -400);
      const moved = await tops();
      assert.deepEqual(moved.slice(0, 2), [0, 120], "the list stays where it was");
      assert.ok(moved[2] < 0);
      await over(list, 200);
      const after = await tops();
      assert.ok(after[1] > 120 && after[0] === 0);
      assert.equal(after[2], moved[2], "the chat stays where it was");
      const bars = await page.evaluate(() => [document.querySelector("#customer-list > header")!, document.querySelector("#customer-ticket-detail > nav")!].map(bar => Math.round(bar.getBoundingClientRect().bottom)));
      assert.equal(bars[0], bars[1], "one line runs under both bars");
    }
    // One pixel less and the chat fills the window. The address stays.
    await page.setViewportSize({ width: 1023, height: 800 });
    await list.waitFor({ state: "hidden" });
    assert.deepEqual(await chatOf(page).evaluate(panel => { const box = panel.getBoundingClientRect(); return [box.x, box.y, box.width, box.height]; }), [0, 0, 1023, 800]);
    assert.equal(openIssue(page), id);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: another issue takes the place of this one and its details, so Back goes to the list", async () => {
  const [first, second] = await makeIssues("With details open", "Chosen next");
  const { page, context, errors } = await openAt();
  try {
    await rowOf(page, first).getByRole("button").first().click();
    await chatOf(page).locator('[data-slot="bubble"]').first().waitFor();
    await openDetails(page);
    await rowOf(page, second).getByRole("button").first().click();
    await page.waitForFunction(id => new URL(location.href).searchParams.get("ticket") === id, second);
    await page.locator('[data-slot="chat-layer"]').waitFor({ state: "detached" });
    await page.goBack();
    await page.getByText(copy("en", "chooseIssue", {}, "customer"), { exact: true }).waitFor();
    assert.equal(openIssue(page), null);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: on a phone Back returns to the same place in the list, with the focus on that issue", async () => {
  const ids = await makeIssues(...Array.from({ length: 12 }, (_, index) => `Long list ${index + 1}`));
  const { page, context, errors } = await openAt(undefined, 390, 844);
  try {
    // Each group of the list comes by itself.
    await page.waitForFunction(() => Object.keys(sessionStorage).filter(key => key.startsWith("track-ease.last.tickets.")).length === 3);
    const row = page.locator(`button[data-ticket-id="${ids[4]}"]`);
    await row.evaluate(element => element.scrollIntoView({ block: "center" }));
    // What loads above the row moves the page, and the row stays where it is.
    const place = () => row.evaluate(element => Math.round(element.getBoundingClientRect().top)), before = await place();
    assert.ok(await page.evaluate(() => scrollY) > 100, "the list is moved");
    await row.click();
    await chatOf(page).locator('[data-slot="bubble"]').first().waitFor();
    // Meanwhile the team asks about another issue, which then stands above.
    const asked = await convex.query(api.tickets.getTicket, { token: staff, id: ids[0] });
    await convex.mutation(api.tickets.updateTicketStatus, { token: staff, id: ids[0], status: "waiting", expectedVersion: asked!.version });
    await page.locator('[data-home-section="your-turn"]').locator(rowOf(page, ids[0])).waitFor({ state: "attached" });
    await page.goBack();
    await row.and(page.locator(":focus")).waitFor();
    assert.ok(Math.abs(await place() - before) <= 1, `${await place()} and ${before}`);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: where a tapped button gets no focus, as in Safari, closing the form goes back to its button and shows no hidden link", async () => {
  const { page, context, errors } = await openAt(undefined, 390, 844);
  try {
    await page.evaluate(() => document.addEventListener("click", () => (document.activeElement as HTMLElement | null)?.blur(), true));
    const button = page.locator("#customer-new-ticket"), form = page.getByRole("dialog");
    await button.click();
    await form.locator("#customer-ticket-description").waitFor();
    await form.getByRole("button", { name: copy("en", "closeDialog"), exact: true }).click();
    await form.waitFor({ state: "detached" });
    await page.waitForFunction(() => document.activeElement?.id === "customer-new-ticket");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: on paper an issue is whole and the list stays behind", async () => {
  const [id] = await makeIssues("On paper");
  for (let index = 0; index < 14; index++) await teamSays(id, `Printed message ${index + 1}\nwith a second line`);
  const { page, context } = await openAt(id);
  try {
    for (const width of [1280, 794]) {
      await page.emulateMedia({ media: "print" });
      await page.setViewportSize({ width, height: 800 });
      assert.equal(await page.locator("#customer-list").isVisible(), false);
      assert.equal(await page.locator('[data-slot="reply-dock"]').isVisible(), false);
      assert.deepEqual(await page.evaluate(() => {
        const chat = document.querySelector('[data-slot="chat-scroll"]')!, last = [...chat.querySelectorAll("[data-message-id]")].at(-1)!;
        return { cut: chat.scrollHeight > chat.clientHeight + 1, long: document.documentElement.scrollHeight > 1000, inside: last.getBoundingClientRect().bottom + scrollY <= document.documentElement.scrollHeight + 1 };
      }), { cut: false, long: true, inside: true });
      await page.emulateMedia({ media: null });
    }
  } finally { await context.close(); }
});

test("customer: the list takes the width it is given, by mouse and by keys, and keeps it", async () => {
  const [id] = await makeIssues("Width");
  const { page, context, errors } = await openAt(id);
  try {
    const line = page.getByRole("separator", { name: copy("en", "listWidth"), exact: true });
    const usual = await listWidth(page);
    assert.equal(usual, Math.round(1280 * .37));
    assert.deepEqual(await line.evaluate(element => ["aria-valuemin", "aria-valuenow", "aria-valuemax", "aria-controls"].map(name => element.getAttribute(name))), ["280", String(usual), "640", "customer-list"]);
    const box = (await line.boundingBox())!;
    // A mouse finds it up to 24 pixels into the chat.
    await page.mouse.move(box.x + 12, 400);
    await page.mouse.down();
    await page.mouse.move(box.x + 14, 400);
    assert.equal(await listWidth(page), usual, "a hand that shakes moves nothing");
    await page.mouse.move(box.x + 12 - 100, 400, { steps: 5 });
    await page.mouse.up();
    assert.equal(await listWidth(page), usual - 100);
    await page.reload();
    await chatOf(page).locator('[data-slot="bubble"]').first().waitFor();
    assert.equal(await listWidth(page), usual - 100, "also after a reload");
    await line.focus();
    for (const [key, width] of [["ArrowRight", usual - 76], ["ArrowLeft", usual - 100], ["Home", 280], ["End", 640], ["Enter", usual], ["Enter", Math.round(1280 * .46)], [" ", usual]] as const) {
      await page.keyboard.press(key);
      assert.equal(await listWidth(page), width, key);
      assert.equal(await line.getAttribute("aria-valuenow"), String(width));
    }
    const at = (await line.boundingBox())!;
    await page.mouse.click(at.x + 10, 300);
    assert.equal(await listWidth(page), Math.round(1280 * .46), "a click makes it wide");
    // A width chosen on a large screen leaves half of a small one for the chat.
    await page.setViewportSize({ width: 1024, height: 800 });
    await page.keyboard.press("End");
    await page.setViewportSize({ width: 1680, height: 800 });
    await page.keyboard.press("End");
    assert.equal(await listWidth(page), 840);
    await page.setViewportSize({ width: 1100, height: 800 });
    await page.waitForFunction(() => document.querySelector("[role=separator]")?.getAttribute("aria-valuenow") === "550");
    assert.equal(await listWidth(page), 550);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: Alt with an arrow goes from issue to issue, and one that was only passed stays new", async () => {
  const [first, passed, last, third] = await makeIssues("Opened", "Passed", "Last", "Third");
  // News puts them on top, the newest first.
  await teamSays(passed, "Please read this");
  await teamSays(first, "And this");
  const { page, context, errors } = await openAt();
  try {
    const isNew = (id: string) => rowOf(page, id).getByText(questionCopy.en.newReply, { exact: true });
    const current = (id: string) => page.locator(`button[data-ticket-id="${id}"][aria-current="true"]`).waitFor();
    await isNew(first).waitFor();
    assert.deepEqual(await page.locator('[data-home-section="sent"] button[data-ticket-id]').evaluateAll(rows => rows.slice(0, 4).map(row => (row as HTMLElement).dataset.ticketId)), [first, passed, third, last]);
    await rowOf(page, first).getByRole("button").first().click();
    await chatOf(page).locator('[data-slot="bubble"]').first().waitFor();
    for (const next of [passed, third, last]) {
      await page.keyboard.press("Alt+ArrowDown");
      await current(next);
    }
    assert.equal(openIssue(page), last);
    await page.waitForTimeout(1500);
    assert.equal(await isNew(passed).count(), 1);
    await page.keyboard.press("Alt+ArrowUp");
    await current(third);
    // With another key, or in a menu, they are somebody else's.
    await page.keyboard.press("Alt+Shift+ArrowDown");
    await page.keyboard.press("Control+Alt+ArrowDown");
    await page.locator("#customer-list > header").getByRole("button", { name: copy("en", "customerQueueMore"), exact: true }).click();
    await page.getByRole("menu").waitFor();
    await page.keyboard.press("Alt+ArrowDown");
    await page.waitForTimeout(150);
    assert.equal(openIssue(page), third);
    await page.keyboard.press("Escape");
    await page.getByRole("menu").waitFor({ state: "detached" });
    // All of it is one step back.
    await page.goBack();
    await page.getByText(copy("en", "chooseIssue", {}, "customer"), { exact: true }).waitFor();
    assert.equal(openIssue(page), null);
    // Somebody who stays has read it.
    await rowOf(page, passed).getByRole("button").first().click();
    await isNew(passed).waitFor({ state: "detached" });
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: the slash key looks for a word only while the chat has the focus", async () => {
  const [id] = await makeIssues("Slash");
  const { page, context } = await openAt(id);
  try {
    const box = chatOf(page).locator("form textarea"), find = chatOf(page).getByRole("textbox", { name: chatCopy.en.find, exact: true });
    await box.click();
    await page.keyboard.type("1/2 ฝา");
    assert.equal(await box.inputValue(), "1/2 ฝา");
    assert.equal(await find.count(), 0);
    await box.fill("");
    for (const key of ["/", "ฝ"]) {
      await page.locator('[data-slot="chat-scroll"]').focus();
      // Playwright has no Thai keyboard.
      if (key === "/") await page.keyboard.press(key);
      else await page.evaluate(key => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); }, key);
      await find.waitFor();
      assert.equal(await find.inputValue(), "", "the key itself is not looked for");
      await page.keyboard.press("Escape");
      await find.waitFor({ state: "detached" });
    }
    await page.locator("#customer-tickets-heading").focus();
    await page.keyboard.press("/");
    await page.waitForTimeout(150);
    assert.equal(await find.count(), 0, "not from the list");
    // The menu tells what the keys do.
    await page.locator("#customer-list > header").getByRole("button", { name: copy("en", "customerQueueMore"), exact: true }).click();
    await page.getByRole("menu").getByText(copy("en", "keyNextIssue", {}, "customer"), { exact: true }).waitFor();
  } finally { await context.close(); }
});

test("customer: words that were not sent stand on their row until they are", async () => {
  const [first, second] = await makeIssues("Unsent words", "Another one");
  const { page, context, errors } = await openAt(first);
  try {
    const box = chatOf(page).locator("form textarea");
    await box.fill("The paper is new");
    const unsent = rowOf(page, first).getByText(copy("en", "notSentYet"), { exact: true });
    assert.equal(await unsent.count(), 0, "the open one shows them in its box");
    await rowOf(page, second).getByRole("button").first().click();
    await unsent.waitFor();
    assert.match(await rowOf(page, first).innerText(), /Not sent: The paper is new/);
    await page.reload();
    await unsent.waitFor();
    await rowOf(page, first).getByRole("button").first().click();
    await unsent.waitFor({ state: "detached" });
    await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>("#customer-ticket-detail form textarea")?.value === "The paper is new");
    await chatOf(page).getByRole("button", { name: copy("en", "sendReply"), exact: true }).click();
    await chatOf(page).locator("[data-message-id]").filter({ hasText: "The paper is new" }).waitFor();
    await rowOf(page, second).getByRole("button").first().click();
    await rowOf(page, first).getByText(/^You: The paper is new/).waitFor();
    assert.equal(await unsent.count(), 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: files dropped on an issue wait in its reply box, and on top of the list they begin a new one", async () => {
  const [first, second, closed] = await makeIssues("Keeps its words", "Takes the photo", "Finished one");
  await convex.mutation(api.tickets.updateTicketStatus, { token: staff, id: closed, status: "done", expectedVersion: (await convex.query(api.tickets.getTicket, { token: staff, id: closed }))!.version });
  const folder = mkdtempSync(path.join(tmpdir(), "ticket-row-drop-"));
  const { page, context, errors } = await openAt(first);
  try {
    const photo = path.join(folder, "receipt.png");
    writeFileSync(photo, Buffer.from(await picture.arrayBuffer()));
    await page.locator('[data-slot="file-drop"]').waitFor({ state: "attached" });
    const session = await context.newCDPSession(page);
    const drag = async (part: ReturnType<typeof rowOf>, ...types: ("dragEnter" | "dragOver" | "drop" | "dragCancel")[]) => {
      await part.scrollIntoViewIfNeeded();
      const box = (await part.boundingBox())!, x = box.x + box.width / 3, y = box.y + box.height / 2;
      for (const type of types) await session.send("Input.dispatchDragEvent", { type, x, y, data: { items: [], files: [photo], dragOperationsMask: 1 } });
    };
    const box = chatOf(page).locator("form textarea");
    await box.fill("Words of the first one");
    await drag(rowOf(page, second), "dragEnter", "dragOver", "drop");
    await page.waitForFunction(id => new URL(location.href).searchParams.get("ticket") === id, second);
    const remove = page.getByRole("button", { name: copy("en", "removeFile", { name: "receipt.png" }), exact: true });
    await chatOf(page).locator("[data-photo]").waitFor();
    assert.equal(await box.inputValue(), "");
    assert.equal((await convex.query(api.conversations.page, { token: alice, id: second, paginationOpts: { numItems: 5, cursor: null } })).page.length, 0, "nothing is sent");
    await rowOf(page, first).getByText(/^Not sent: Words of the first one/).waitFor();
    await rowOf(page, first).getByRole("button").first().click();
    await page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>("#customer-ticket-detail form textarea")?.value === "Words of the first one");
    assert.equal(await chatOf(page).locator("[data-photo]").count(), 0);
    await rowOf(page, second).getByText(/^Not sent: 1 photo/).waitFor();
    // The top of the list begins a new issue with them.
    await drag(page.locator("#customer-list > header"), "dragEnter", "dragOver", "drop");
    const form = page.getByRole("dialog", { name: copy("en", "newTicket", {}, "customer"), exact: true });
    await form.locator("[data-photo]").waitFor();
    assert.equal(await form.locator("[data-photo]").count(), 1);
    assert.equal(openIssue(page), first);
    assert.ok(await remove.count() >= 1);
    // The last step of the guide has no place for files: it goes back to the one that has.
    await form.getByRole("button", { name: "Step by step", exact: true }).click();
    const next = form.getByRole("button", { name: copy("en", "next"), exact: true });
    await next.click();
    await next.click();
    await form.getByRole("heading", { name: /^Step 3 of 3/ }).waitFor();
    await drag(page.locator("#customer-list > header"), "dragEnter", "dragOver", "drop");
    await form.getByRole("heading", { name: /^Step 2 of 3/ }).waitFor();
    await form.locator("[data-photo]").nth(1).waitFor();
    assert.equal(await form.locator("[data-photo]").count(), 2);
    // On the open issue itself, what lies over its chat makes way.
    await page.goBack();
    await form.waitFor({ state: "detached" });
    await openDetails(page);
    await drag(rowOf(page, first), "dragEnter", "dragOver", "drop");
    await page.locator('[data-slot="chat-layer"]').waitFor({ state: "detached" });
    await chatOf(page).locator("[data-photo]").waitFor();
    assert.equal(await box.inputValue(), "Words of the first one");
    assert.deepEqual(errors, []);
  } finally { rmSync(folder, { recursive: true, force: true }); await context.close(); }
});
