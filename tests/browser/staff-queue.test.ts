// The staff queue and the open Ticket keep a person's place: order, focus, unsaved work and Undo.
// Adds Projects of its own, so it runs after the other suites.
import assert from "node:assert/strict";
import { after } from "node:test";
import type { BrowserContextOptions, Page } from "playwright";
import { api } from "../../convex/_generated/api";
import type { TicketStatus } from "../../src/lib/types";
import { staffCopy } from "../../src/lib/staff-copy";
import { tickCopy } from "../../src/features/tickets/tick-copy";
import { todayCopy } from "../../src/features/tickets/today-copy";
import { explorerCopy } from "../../src/lib/explorer-copy";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { expectAccessible } from "./a11y";
import { answer, baseURL, convex, copy, open, seed, suiteBrowser, workflowTest as test } from "./harness";

const browsers = suiteBrowser();
after(() => browsers.close());
const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

/** The owner in a new Project, so nothing else moves in the list. */
async function workspace(device?: Pick<BrowserContextOptions, "viewport" | "hasTouch" | "isMobile">) {
  const f = await open(await browsers.get(), "staff", "en", undefined, device);
  const key = `Q${crypto.randomUUID().slice(0, 7)}`.toUpperCase();
  await convex.mutation(api.projects.createProject, { token: f.token, key, name: `Queue ${key}` });
  async function add(title: string, urgencyScore?: number, status?: TicketStatus) {
    const { ticket } = await convex.mutation(api.tickets.createTextTicket, { token: f.token, projectKey: key, title, description: "Fixture", requestId: crypto.randomUUID() });
    let version = ticket.version;
    if (urgencyScore) ({ version } = await convex.mutation(api.tickets.updateUrgencyScore, { token: f.token, id: ticket._id, expectedVersion: version, urgencyScore }));
    if (status) await convex.mutation(api.tickets.updateTicketStatus, { token: f.token, id: ticket._id, expectedVersion: version, status, seenAsks: [] });
    return { id: ticket._id, reference: formatTicketNumber(ticket.ticketNumber, key), title };
  }
  const read = async (id: Awaited<ReturnType<typeof add>>["id"]) => (await convex.query(api.tickets.getTicket, { token: f.token, id }))!;
  const go = (search: string) => f.page.goto(`${baseURL}/staff?project=${key}&${search}`);
  return { ...f, key, add, read, go };
}
const titles = (page: Page) => page.locator("#staff-ticket-results button[data-ticket-id]").filter({ visible: true }).allInnerTexts();
const until = (page: Page, expected: string[]) => page.waitForFunction(expected => {
  const shown = [...document.querySelectorAll<HTMLElement>("#staff-ticket-results button[data-ticket-id]")].filter(row => row.getClientRects().length > 0).map(row => row.innerText);
  return JSON.stringify(shown) === JSON.stringify(expected);
}, expected);
const focusIs = (page: Page, id: string) => page.waitForFunction(id => document.activeElement?.getAttribute("data-ticket-id") === id, id);
const detail = (page: Page) => page.locator("#staff-ticket-detail");
const notices = (page: Page, reference: string) => page.locator('[data-sonner-toast]:not([data-removed="true"])').filter({ hasText: reference });

test("a new urgent Ticket waits at the end of the queue, is announced, and moves up when the order is refreshed", async () => {
  const { page, context, add, go, errors } = await workspace();
  try {
    await add("Second", 40);
    await add("First", 60);
    await go("view=queue");
    await until(page, ["First", "Second"]);
    const news = page.getByRole("status").filter({ hasText: staffCopy.en.newTickets(1) });
    assert.equal(await news.count(), 0);
    await add("Till is on fire", 99);
    await until(page, ["First", "Second", "Till is on fire"]);
    await news.filter({ hasText: "Critical" }).waitFor();
    await expectAccessible(page, "queue with a new Ticket");
    await page.getByRole("button", { name: copy("en", "queueRefresh"), exact: true }).click();
    await until(page, ["Till is on fire", "First", "Second"]);
    assert.equal(await news.count(), 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("resolving from the queue moves the keyboard to the next row, and Undo brings the row back to its place", async () => {
  const { page, context, add, read, go, errors } = await workspace();
  try {
    const a = await add("Alpha", 90, "in_progress"), b = await add("Bravo", 50, "in_progress"), c = await add("Charlie", 10, "in_progress");
    await go("view=queue");
    await until(page, ["Alpha", "Bravo", "Charlie"]);
    const resolve = (reference: string) => page.getByRole("button", { name: `Resolve · ${reference} (Resolved)`, exact: true });
    await resolve(b.reference).press("Enter");
    await until(page, ["Alpha", "Charlie"]);
    await focusIs(page, c.id);
    const notice = notices(page, b.reference);
    await notice.getByText(`${b.reference} · Resolved`, { exact: true }).waitFor();
    await notice.getByRole("button", { name: copy("en", "undo"), exact: true }).click();
    await until(page, ["Alpha", "Bravo", "Charlie"]);
    // The last row has no next one: the one before it takes over.
    await resolve(c.reference).press("Enter");
    await until(page, ["Alpha", "Bravo"]);
    await focusIs(page, b.id);
    // Two quick changes of one Ticket leave one notice, and its Undo works.
    const moveAlpha = page.getByRole("button", { name: staffCopy.en.moveToLabel(a.reference), exact: true });
    await moveAlpha.press("Enter");
    await page.getByRole("menuitemradio", { name: copy("en", "waiting"), exact: true }).press("Enter");
    await notices(page, a.reference).getByText(`${a.reference} · ${copy("en", "waiting")}`, { exact: true }).waitFor();
    await moveAlpha.press("Enter");
    await page.getByRole("menuitemradio", { name: copy("en", "acknowledged"), exact: true }).press("Enter");
    await notices(page, a.reference).getByText(`${a.reference} · Acknowledged`, { exact: true }).waitFor();
    await page.waitForFunction(reference => [...document.querySelectorAll('[data-sonner-toast]:not([data-removed="true"])')].filter(toast => toast.textContent!.includes(reference)).length === 1, a.reference);
    await notices(page, a.reference).getByRole("button", { name: copy("en", "undo"), exact: true }).click();
    await page.waitForFunction(reference => [...document.querySelectorAll('[data-sonner-toast]:not([data-removed="true"])')].filter(toast => toast.textContent!.includes(reference)).length === 0, a.reference);
    await page.locator(`[data-ticket-row="${a.id}"]`).getByText(copy("en", "waiting"), { exact: true }).first().waitFor();
    assert.equal((await read(a.id)).status, "waiting");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("the Board folds finished Tickets away, keeps the one just resolved in its place, and a filter shows them all", async () => {
  const { page, context, add, go, errors } = await workspace();
  try {
    const old = await add("Finished before", undefined, "done"), now = await add("Resolve me", undefined, "in_progress");
    await go("view=board");
    const lane = page.locator('[data-slot="kanban-column"][data-value="done"]');
    const card = (id: string) => lane.locator(`button[data-ticket-id="${id}"]`);
    const fold = lane.locator("summary").filter({ hasText: staffCopy.en.finished });
    await fold.waitFor();
    assert.equal(await card(old.id).count(), 0);
    await page.getByRole("button", { name: `Resolve · ${now.reference} (Resolved)`, exact: true }).click();
    await card(now.id).waitFor();
    assert.equal(await card(old.id).count(), 0);
    // The row is faded while the change is being written; the notice says it is done.
    await notices(page, now.reference).getByText(`${now.reference} · Resolved`, { exact: true }).waitFor();
    await expectAccessible(page, "Board with finished Tickets folded");
    await fold.click();
    await card(old.id).waitFor();
    await go("view=board");
    await fold.waitFor();
    assert.equal(await lane.locator("button[data-ticket-id]").count(), 0);
    await go("view=board&filter=done");
    await until(page, ["Resolve me", "Finished before"]);
    assert.equal(await fold.count(), 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("a resolved Ticket stays on the Board until the customer has confirmed the fix", async () => {
  const { page, context, errors } = await open(await browsers.get(), "staff");
  const project = seed.projects.find(item => item.key === "APP")!, alice = seed.sessions[1];
  try {
    const id = await convex.mutation(api.tickets.createTicket, { token: alice, projectId: project.id, requestId: crypto.randomUUID(), title: `Check ${crypto.randomUUID().slice(0, 8)}`, description: "", media: [], annotations: [] });
    const { version } = (await convex.query(api.tickets.getTicket, { token: alice, id }))!;
    const { version: resolved } = await convex.mutation(api.tickets.updateTicketStatus, { token: seed.sessions[0], id, status: "done", expectedVersion: version });
    await page.goto(`${baseURL}/staff?project=APP&view=board`);
    const card = page.locator(`[data-slot="kanban-column"][data-value="done"] button[data-ticket-id="${id}"]`);
    await card.waitFor();
    await convex.mutation(api.asks.confirmFixed, { token: alice, ticketId: id, fixed: true, expectedVersion: resolved });
    await card.waitFor({ state: "detached" });
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("Tickets that arrive at once push the Board rows down and none stays on top of another", async () => {
  const { page, context, add, go, errors } = await workspace();
  try {
    const first = await add("Was here first");
    await go("view=board");
    const row = (id: string) => page.locator(`[data-slot="kanban-item"][data-value="${id}"]`);
    await row(first.id).waitFor();
    const arrived = await Promise.all(["Arrives one", "Arrives two", "Arrives three"].map(title => add(title)));
    await add("Arrives last").then(last => arrived.push(last));
    for (const { id } of arrived) await row(id).waitFor();
    // Every glide has ended once nothing on the Board moves for a moment.
    await page.waitForFunction(() => new Promise<boolean>(done => {
      const places = () => [...document.querySelectorAll('[data-slot="kanban-item"]')].map(item => item.getBoundingClientRect().top).join();
      const before = places();
      setTimeout(() => done(before === places()), 300);
    }));
    const boxes = await page.locator('[data-slot="kanban-item"]').evaluateAll(items => items.map(item => {
      const { top, bottom } = item.getBoundingClientRect();
      return { top, bottom, solid: !["transparent", "rgba(0, 0, 0, 0)"].includes(getComputedStyle(item).backgroundColor) };
    }));
    assert.equal(boxes.length, 5);
    assert.ok(boxes.every(box => box.solid), "A gliding row hides what is under it.");
    boxes.slice(1).forEach((box, at) => assert.ok(box.top >= boxes[at].bottom - 1, `Row ${at + 2} starts at ${box.top}, above the end of the row before it at ${boxes[at].bottom}.`));
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("a Board move leaves the keyboard in the lane, on the card that takes the place", async () => {
  const { page, context, add, go, errors } = await workspace(phone);
  try {
    const old = await add("Older card"), middle = await add("Middle card"), last = await add("Newest card");
    await go("view=board");
    const card = (id: string) => page.locator(`button[data-ticket-id="${id}"]`).filter({ visible: true });
    await card(old.id).waitFor();
    const order = [last, middle, old];
    await page.getByRole("button", { name: `Move ${order[1].reference} to In progress`, exact: true }).press("Enter");
    await focusIs(page, order[2].id);
    // Somebody who has gone on to something else keeps their place.
    await page.getByRole("button", { name: `Move ${order[0].reference} to In progress`, exact: true }).click();
    const other = page.getByRole("button", { name: copy("en", "newTicket"), exact: true }).filter({ visible: true }).first();
    await other.focus();
    await notices(page, order[0].reference).waitFor();
    await page.waitForTimeout(300);
    assert.equal(await other.evaluate(button => button === document.activeElement), true);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("a new status is no conflict for an open text or urgency form, and another score is", async () => {
  const { page, context, token, add, read, go, errors } = await workspace();
  try {
    const { id, reference } = await add("Printer offline", 40);
    await go(`view=queue&ticket=${id}`);
    await detail(page).getByRole("button", { name: copy("en", "edit"), exact: true }).click();
    await detail(page).getByRole("textbox", { name: copy("en", "topic"), exact: true }).fill("Printer offline in Lamai");
    await detail(page).getByRole("button", { name: `Acknowledge · ${reference}`, exact: true }).click();
    await detail(page).getByRole("button", { name: `Start work · ${reference}`, exact: true }).waitFor();
    await detail(page).getByRole("button", { name: copy("en", "save"), exact: true }).click();
    await detail(page).getByRole("heading", { name: "Printer offline in Lamai", exact: true }).waitFor();
    assert.deepEqual([(await read(id)).title, (await read(id)).status], ["Printer offline in Lamai", "acknowledged"]);

    const urgency = detail(page).getByRole("button", { name: new RegExp(`^${copy("en", "detailUrgency")} ·`) });
    const score = detail(page).getByRole("spinbutton", { name: copy("en", "urgencyScore") });
    const save = detail(page).getByRole("button", { name: copy("en", "saveUrgency"), exact: true });
    await urgency.click();
    await score.fill("70");
    await detail(page).getByRole("button", { name: new RegExp(`^${copy("en", "queueStart")} ·`) }).click();
    await detail(page).getByRole("button", { name: new RegExp(`^${copy("en", "queueResolve")} ·`) }).waitFor();
    await save.click();
    await score.waitFor({ state: "hidden" });
    assert.equal((await read(id)).urgencyScore, 70);

    // Somebody else sets another score meanwhile: the server refuses, and the typed score can be kept.
    await urgency.click();
    await score.fill("88");
    await convex.mutation(api.tickets.updateUrgencyScore, { token, id, expectedVersion: (await read(id)).version, urgencyScore: 20 });
    await detail(page).getByRole("button", { name: /20/ }).first().waitFor();
    await save.click();
    const keep = detail(page).getByRole("button", { name: staffCopy.en.keepScore, exact: true });
    await keep.click();
    assert.equal(await score.inputValue(), "88");
    await save.click();
    await score.waitFor({ state: "hidden" });
    assert.equal((await read(id)).urgencyScore, 88);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("a typed urgency score is asked about before it is lost", async () => {
  const { page, context, add, go, errors } = await workspace();
  try {
    const first = await add("Top row", 90), second = await add("Second row", 50);
    await go(`view=queue&ticket=${first.id}`);
    const urgency = detail(page).getByRole("button", { name: new RegExp(`^${copy("en", "detailUrgency")} ·`) });
    const score = detail(page).getByRole("spinbutton", { name: copy("en", "urgencyScore") });
    await urgency.click();
    await score.press("Escape");
    await score.waitFor({ state: "hidden" });
    await urgency.click();
    await score.fill("77");
    const kept = async (leave: () => Promise<unknown>) => {
      await leave();
      await answer(page, copy("en", "discardTicketEdits"), "cancel");
      assert.equal(await score.inputValue(), "77");
    };
    await kept(() => score.press("Escape"));
    await kept(() => urgency.click());
    await kept(() => detail(page).getByRole("button", { name: copy("en", "edit"), exact: true }).click());
    await kept(() => detail(page).getByRole("button", { name: copy("en", "detailNext"), exact: true }).click());
    await kept(() => page.locator(`#staff-ticket-results button[data-ticket-id="${second.id}"]`).click());
    await detail(page).getByRole("button", { name: copy("en", "detailNext"), exact: true }).click();
    await answer(page, copy("en", "discardTicketEdits"), "confirm");
    await detail(page).getByRole("heading", { name: "Second row", exact: true }).waitFor();
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("after Resolve a second Enter goes to the next Ticket and never reopens the first", async () => {
  const { page, context, add, read, go, errors } = await workspace();
  try {
    const first = await add("Top row", 90, "in_progress"), second = await add("Second row", 50, "in_progress");
    await go(`view=queue&ticket=${first.id}`);
    await detail(page).getByText(new RegExp(`^${staffCopy.en.origin.staff} `)).waitFor();
    await detail(page).getByRole("button", { name: `Resolve · ${first.reference}`, exact: true }).press("Enter");
    await detail(page).getByRole("button", { name: `Reopen · ${first.reference}`, exact: true }).waitFor();
    await page.keyboard.press("Enter");
    await detail(page).getByRole("heading", { name: "Second row", exact: true }).waitFor();
    assert.equal((await read(first.id)).status, "done");
    // The last one has no next Ticket: the title takes the focus, and Enter does nothing.
    await detail(page).getByRole("button", { name: `Resolve · ${second.reference}`, exact: true }).press("Enter");
    await page.waitForFunction(() => document.activeElement?.tagName === "H2" && document.activeElement.textContent === "Second row");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(300);
    assert.equal((await read(second.id)).status, "done");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("empty lists name what was asked and offer the way out, and a new Project offers its first steps", async () => {
  const { page, context, add, go, errors } = await workspace(phone);
  try {
    const results = page.locator("#staff-ticket-results");
    for (const view of ["queue", "table", "board"]) {
      await go(`view=${view}`);
      await results.getByText(staffCopy.en.noTickets, { exact: true }).waitFor();
      await results.getByRole("button", { name: copy("en", "newTicket"), exact: true }).waitFor();
      assert.equal(await page.getByRole("button", { name: copy("en", "queueRefresh"), exact: true }).count(), 0);
      await results.getByRole("button", { name: staffCopy.en.inviteCustomer, exact: true }).tap();
      await page.getByRole("dialog", { name: new RegExp(copy("en", "projectMembers")) }).waitFor();
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "detached" });
    }
    await expectAccessible(page, "new Project");

    await add("Printer offline");
    await go("view=queue&q=zebra&filter=waiting");
    await results.getByText(staffCopy.en.searchEmpty("zebra", true), { exact: true }).waitFor();
    await results.getByRole("button", { name: copy("en", "ticketFiltersClear"), exact: true }).tap();
    await results.getByText(staffCopy.en.searchEmpty("zebra", false), { exact: true }).waitFor();
    assert.equal(await results.getByRole("button", { name: copy("en", "ticketFiltersClear"), exact: true }).count(), 0);
    await results.getByRole("button", { name: copy("en", "clearSearch"), exact: true }).tap();
    await until(page, ["Printer offline"]);
    assert.equal(await page.evaluate(() => document.activeElement?.id), "staff-results-heading");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("Today shows what needs you and what the team has, and ticked Tickets change together with one Undo", async () => {
  const { page, context, add, read, go, key, errors } = await workspace();
  try {
    await add("Printer is slow", 40);
    await add("Till is on fire", 99);
    // No view in the address: Today opens.
    await page.goto(`${baseURL}/staff?project=${key}`, { waitUntil: "domcontentloaded", timeout: 30_000 });
    await page.getByRole("heading", { level: 1, name: staffCopy.en.today }).waitFor({ timeout: 30_000 });
    // The owner is not on this Project's intake team, so what nobody has is the team's, not "Me".
    await page.getByText(todayCopy.en.empty, { exact: true }).waitFor();
    await expectAccessible(page, "Today with nothing for me");
    await page.getByRole("button", { name: todayCopy.en.team, exact: true }).click();
    const nobody = page.locator('[data-today-group="nobody"]');
    await nobody.waitFor();
    await until(page, ["Till is on fire", "Printer is slow"]);
    assert.equal((await nobody.getByRole("heading").innerText()).replace(/\s+/g, " "), `${todayCopy.en.groups.nobody} 2`);
    await expectAccessible(page, "Today for the team");
    const people = page.getByRole("list", { name: todayCopy.en.team, exact: true });
    // A row of the team opens that person's list, which holds as many as the row says.
    const unowned = people.getByRole("button", { name: new RegExp(`^${todayCopy.en.nobody}`) });
    assert.match(await unowned.innerText(), new RegExp(todayCopy.en.openCount("2")));
    await unowned.click();
    await page.waitForURL(url => url.searchParams.get("view") === "queue" && url.searchParams.get("assignment") === "unassigned");
    await until(page, ["Till is on fire", "Printer is slow"]);

    await go("view=queue");
    const first = await add("Scanner beeps", 30);
    const tick = (title: string) => page.getByRole("listitem").filter({ has: page.getByText(title, { exact: true }) }).getByRole("checkbox");
    await tick("Scanner beeps").check();
    await tick("Till is on fire").check();
    const bar = page.getByRole("group", { name: tickCopy.en.together, exact: true });
    await bar.getByText(tickCopy.en.ticked(2), { exact: true }).waitFor();
    await bar.getByRole("button", { name: tickCopy.en.status, exact: true }).waitFor();
    await expectAccessible(page, "queue with ticked Tickets");
    await bar.getByRole("button", { name: tickCopy.en.status, exact: true }).click();
    await page.getByRole("menuitem", { name: copy("en", "in_progress"), exact: true }).click();
    const toast = page.locator('[data-sonner-toast]:not([data-removed="true"])').filter({ hasText: tickCopy.en.changed(2) });
    await toast.waitFor();
    assert.equal((await read(first.id)).status, "in_progress");
    assert.equal(await bar.count(), 0, "the ticks are cleared");
    await toast.getByRole("button", { name: tickCopy.en.undo, exact: true }).click();
    await page.getByText(tickCopy.en.undone, { exact: true }).waitFor();
    assert.equal((await read(first.id)).status, "new");

    // The Table ticks the same way.
    await go("view=table");
    await tick("Scanner beeps").or(page.getByRole("row").filter({ hasText: "Scanner beeps" }).getByRole("checkbox")).first().check();
    await bar.getByRole("button", { name: tickCopy.en.clear, exact: true }).click();
    assert.equal(await bar.count(), 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("Today announces a new urgent Ticket and Refresh order brings it up", async () => {
  const { page, context, add, go, errors } = await workspace();
  try {
    for (const number of [1, 2, 3, 4, 5]) await add(`Waiting ${number}`, 40);
    await go("view=today");
    await page.getByRole("button", { name: todayCopy.en.team, exact: true }).click();
    await until(page, ["Waiting 1", "Waiting 2", "Waiting 3", "Waiting 4", "Waiting 5"]);
    const refresh = page.getByRole("button", { name: copy("en", "queueRefresh"), exact: true });
    assert.equal(await refresh.count(), 0);
    await add("Till is on fire", 99);
    // It waits behind "Show all" until the order is refreshed, and says so.
    await page.getByRole("status").filter({ hasText: staffCopy.en.newTickets(1) }).filter({ hasText: "Critical" }).waitFor();
    await refresh.click();
    await until(page, ["Till is on fire", "Waiting 1", "Waiting 2", "Waiting 3", "Waiting 4"]);
    assert.equal(await refresh.count(), 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("the Table's Next skips no Ticket, and ticks do not outlive a filter", async () => {
  const { page, context, add, go, errors } = await workspace();
  try {
    for (let number = 1; number <= 30; number++) await add(`Ticket ${String(number).padStart(2, "0")}`);
    await go("view=table");
    const rows = page.locator("#staff-ticket-results button[data-ticket-id]").filter({ visible: true });
    const shown = (count: number) => page.waitForFunction(count => document.querySelectorAll("#staff-ticket-results button[data-ticket-id]").length === count, count);
    await shown(25);
    const seen = new Set(await rows.allInnerTexts());
    await page.getByRole("button", { name: explorerCopy.en.next, exact: true }).click();
    await shown(5);
    for (const title of await rows.allInnerTexts()) seen.add(title);
    assert.equal(seen.size, 30);

    await page.getByRole("checkbox").first().check();
    const bar = page.getByRole("group", { name: tickCopy.en.together, exact: true });
    await bar.waitFor();
    // Nothing here is urgent, so the filter leaves no row; nothing stays ticked behind it.
    await page.getByRole("button", { name: new RegExp(`^${copy("en", "ticketFilters")}`) }).click();
    await page.getByRole("button", { name: explorerCopy.en.highOrCritical, exact: true }).click();
    await shown(0);
    await bar.waitFor({ state: "detached" });
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});
