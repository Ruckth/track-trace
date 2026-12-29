// The look of the app's own screens: the lanes of the Board, and what may be filled.
import assert from "node:assert/strict";
import { after } from "node:test";
import AxeBuilder from "@axe-core/playwright";
import type { Page } from "playwright";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { parsePlanFile } from "../../shared/ticket-steps";
import { newContext } from "../../scripts/browser-evidence";
import { chatCopy } from "../../src/features/tickets/chat/chat-copy";
import { expectAccessible } from "./a11y";
import { baseURL, closeDetails, closePhotos, convex, copy, files, open, openDetails, photoDialog, picture, seed, stored, suiteBrowser, workflowTest as test } from "./harness";
import { filledBoxes, formatBoxes } from "./plain-app";

const browsers = suiteBrowser();
after(() => browsers.close());
const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };

async function staffTicket(token: string, title: string) {
  const { ticket } = await convex.mutation(api.tickets.createTextTicket, { token, projectKey: "POS", title, description: "The drawer stays locked.", requestId: crypto.randomUUID() });
  return { id: ticket._id, reference: formatTicketNumber(ticket.ticketNumber, ticket.projectKey) };
}
const lanes = (page: Page) => page.locator('[data-slot="kanban-column"]').evaluateAll(columns => columns.map(column => {
  const { left, right, top } = column.getBoundingClientRect();
  return { left: Math.round(left), right: Math.round(right), top: Math.round(top) };
}));

test("the staff Board puts its five lanes side by side, and one full lane on a narrow screen", async () => {
  const { page, context, token } = await open(await browsers.get(), "staff");
  try {
    const ticket = await staffTicket(token, `Lane check ${crypto.randomUUID().slice(0, 8)}`);
    await page.goto(`${baseURL}/staff?project=POS&view=board`);
    for (const width of [1280, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForFunction(() => document.querySelectorAll('[data-slot="kanban-column"]').length === 5);
      const row = await lanes(page);
      assert.equal(new Set(row.map(lane => lane.top)).size, 1, `all lanes share one top position at ${width}: ${JSON.stringify(row)}`);
      assert.ok(row.every((lane, index) => lane.right <= (row[index + 1]?.left ?? width)), `no lane covers the next one at ${width}`);
    }
    const lane = (status: string) => page.locator(`[data-slot="kanban-column"][data-value="${status}"]`);
    const card = (status: string) => lane(status).locator(`button[data-ticket-id="${ticket.id}"]`);
    await card("new").waitFor();
    for (const [from, to] of [["new", "waiting"], ["waiting", "done"]]) {
      // The handle rests while the last move is saved.
      const handle = await lane(from).getByRole("button", { name: `Drag ticket ${ticket.reference}`, exact: true }).and(page.locator(":not([aria-disabled])")).boundingBox();
      const target = await lane(to).boundingBox();
      assert.ok(handle && target);
      await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
      await page.mouse.down();
      await page.mouse.move(target.x + target.width / 2, target.y + 72, { steps: 20 });
      await page.mouse.up();
      await card(to).waitFor();
      assert.equal(await card(from).count(), 0);
    }
    for (const width of [744, 1024]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForFunction(() => document.querySelectorAll('[data-slot="kanban-column"]').length === 1);
      const [only] = await lanes(page);
      assert.ok(only.right - only.left > width * .9, `the lane has the full width at ${width}: ${JSON.stringify(only)}`);
    }
  } finally { await context.close(); }
});

test("a status tab of the phone Board is named by the words it shows", async () => {
  for (const language of ["en", "th"] as const) {
    const { page, context } = await open(await browsers.get(), "staff", language, undefined, phone);
    try {
      await page.goto(`${baseURL}/staff?project=POS&view=board`);
      const tabs = page.getByRole("group", { name: copy(language, "boardStatusTabs"), exact: true });
      await tabs.waitFor();
      // Axe leaves this rule out unless it is asked for.
      const { violations } = await new AxeBuilder({ page }).include('[data-slot="board-bar"]').options({ runOnly: ["label-content-name-mismatch"] }).analyze();
      assert.deepEqual(violations.flatMap(violation => violation.nodes.map(node => node.html)), []);
      // The bar is part of the page until the page scrolls under it.
      const bar = page.locator('[data-slot="board-bar"]');
      const fill = () => bar.evaluate(element => getComputedStyle(element).backgroundColor);
      assert.equal(await fill(), "rgba(0, 0, 0, 0)");
      await page.locator("button[data-ticket-id]").nth(4).scrollIntoViewIfNeeded();
      await page.mouse.wheel(0, 900);
      await bar.and(page.locator("[data-stuck=true]")).waitFor();
      assert.notEqual(await fill(), "rgba(0, 0, 0, 0)");
    } finally { await context.close(); }
  }
});

test("the app's own screens fill only what does something", { timeout: 240_000 }, async () => {
  const left: { screen: string; boxes: string[] }[] = [];
  const check = async (page: Page, screen: string) => { const boxes = await filledBoxes(page); if (boxes.length) left.push({ screen, boxes }); };
  const token = seed.sessions[0];
  const ticket = await staffTicket(token, `Plain look ${crypto.randomUUID().slice(0, 8)}`);
  await convex.mutation(api.steps.savePlan, { token, ticket: ticket.reference, ...parsePlanFile({ screens: { parts: { Receipt: ["Live"], "Split bill": [] } } }) });
  await convex.mutation(api.steps.approve, { token, id: ticket.id, revision: (await convex.query(api.steps.forTicket, { token, id: ticket.id }))!.revision });
  await convex.mutation(api.steps.update, { token, ticket: ticket.reference, updates: [{ target: "screens.design", state: "done" }, { target: "receipt.build", state: "in_progress" }] });
  await convex.mutation(api.steps.update, { token, ticket: ticket.reference, updates: [{ target: "receipt.test", state: "check" }], say: "Each guest gets a total." });
  await convex.mutation(api.steps.update, { token, ticket: ticket.reference, updates: [{ target: "split-bill.build", state: "stuck" }], question: "Is tax inside the price?" });

  for (const [device, options] of [["desktop", {}], ["phone", phone]] as const) {
    const staff = await open(await browsers.get(), "staff", "en", undefined, options);
    try {
      const { page } = staff;
      const visit = async (address: string) => {
        await page.goto(`${baseURL}/staff?project=POS&${address}`);
        await page.locator("button[data-ticket-id]:visible, #staff-ticket-detail h2").first().waitFor();
        // Grey rows hold the place of what still loads.
        await page.waitForFunction(() => !document.querySelector('[class*="animate-pulse"], [aria-busy="true"]'));
      };
      for (const view of ["queue", "board", "table"]) { await visit(`view=${view}`); await check(page, `${device} ${view}`); }
      await visit(`view=queue&ticket=${ticket.id}`);
      const steps = page.locator('[data-slot="ticket-steps"]');
      await steps.getByRole("heading").first().waitFor();
      await check(page, `${device} open Ticket and a step to check`);
      await steps.getByRole("button", { name: "All steps" }).click();
      await steps.locator('[data-cell="receipt.test"]').waitFor();
      await check(page, `${device} step map`);
      await page.goto(`${baseURL}/staff?project=POS&panel=health`);
      const dialog = page.getByRole("dialog");
      await dialog.locator("details, [role=group] button").first().waitFor();
      await check(page, `${device} health`);
      if (device === "desktop") {
        await visit("view=queue");
        await page.getByRole("button", { name: "Manage Project", exact: true }).click();
        await page.getByRole("menuitem", { name: "Ticket routing", exact: true }).click();
        const tabs = dialog.getByRole("group").getByRole("button");
        await tabs.first().waitFor({ timeout: 30_000 });
        await check(page, `${device} routing availability`);
        await tabs.last().click();
        await check(page, `${device} routing settings`);
      }
    } finally { await staff.context.close(); }
    const customer = await open(await browsers.get(), "customer", "en", undefined, options);
    try {
      await customer.page.goto(`${baseURL}/customer?project=POS`);
      await customer.page.locator("button[data-ticket-id]:visible").first().waitFor();
      await check(customer.page, `${device} customer home`);
    } finally { await customer.context.close(); }
  }
  if (left.length) assert.fail(formatBoxes(left));
});

const look = (page: Page) => page.evaluate(() => {
  const { backgroundColor, color } = getComputedStyle(document.body);
  return { dark: document.documentElement.classList.contains("dark"), scheme: getComputedStyle(document.documentElement).colorScheme,
    bar: document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')!.content, backgroundColor, color };
});
const LIGHT = { dark: false, scheme: "light", bar: "#ffffff", backgroundColor: "rgb(255, 255, 255)" }, DARK = { dark: true, scheme: "dark", bar: "#15181e", backgroundColor: "rgb(21, 24, 30)" };

test("customers see light or dark as their phone does, also when it changes; staff stay dark, and paper is light", async () => {
  const browser = await browsers.get();
  const customer = await open(browser, "customer", "en", undefined, phone);
  try {
    const { page } = customer;
    const { color: ink, ...light } = await look(page);
    assert.deepEqual(light, LIGHT);
    await page.emulateMedia({ colorScheme: "dark" });
    await page.waitForFunction(() => document.documentElement.classList.contains("dark"));
    const { color: chalk, ...dark } = await look(page);
    assert.deepEqual(dark, DARK);
    assert.notEqual(chalk, ink);
    // A dark page printed as it looks would be light words on white paper.
    await page.emulateMedia({ media: "print", colorScheme: "dark" });
    const { color, backgroundColor } = await look(page);
    assert.deepEqual([color, backgroundColor], [ink, LIGHT.backgroundColor]);
    await page.emulateMedia({ media: "screen", colorScheme: "dark" });
    // The look is there before the app is, and the notices follow it.
    await page.reload({ waitUntil: "domcontentloaded" });
    assert.equal((await look(page)).dark, true);
    await page.locator("button[data-ticket-id]:visible").first().waitFor();
    await page.emulateMedia({ colorScheme: "light" });
    await page.waitForFunction(() => !document.documentElement.classList.contains("dark"));
    assert.deepEqual({ ...await look(page), color: ink }, { ...LIGHT, color: ink });
    assert.deepEqual(customer.errors, []);
  } finally { await customer.context.close(); }
  const staff = await open(browser, "staff");
  try {
    assert.equal((await look(staff.page)).dark, true, "a light computer");
    await staff.page.emulateMedia({ colorScheme: "dark" });
    assert.equal((await look(staff.page)).dark, true);
  } finally { await staff.context.close(); }
});

for (const [device, options, language] of [["phone", phone, "th"], ["computer", {}, "en"]] as const) test(`customer screens in the dark on a ${device} have enough contrast and fill only buttons`, { timeout: 240_000 }, async () => {
  const left: { screen: string; boxes: string[] }[] = [];
  const token = seed.sessions[1], owner = seed.sessions[0], projectId = seed.projects.find(project => project.key === "POS")!.id;
  const id = await convex.mutation(api.tickets.createTicket, { token, projectId, requestId: crypto.randomUUID(), title: `In the dark ${crypto.randomUUID().slice(0, 8)}`, description: "The printer stops after lunch.", annotations: [], ...await stored(token, [picture]) }) as Id<"tickets">;
  const send = (from: string, body: string) => convex.mutation(api.conversations.send, { token: from, id, body, requestId: crypto.randomUUID(), ...(from === owner ? { requestReply: false } : {}) });
  await send(owner, "We are looking at it.");
  await send(token, "It is the printer at counter 2.");
  const { context, page, errors } = await open(await browsers.get(), "customer", language, undefined, options);
  try {
    await page.emulateMedia({ colorScheme: "dark" });
    const check = async (screen: string) => {
      assert.equal((await look(page)).dark, true);
      await page.waitForFunction(() => !document.querySelector('[class*="animate-pulse"], [aria-busy="true"]'));
      await expectAccessible(page, `${device} ${screen}`);
      const boxes = await filledBoxes(page);
      if (boxes.length) left.push({ screen, boxes });
    };
    await files(page);
    await page.locator("[data-photo] img").first().waitFor();
    await check("New issue with a photo");
    await page.goto(`${baseURL}/customer?project=POS`);
    await page.locator("button[data-ticket-id]:visible").first().waitFor();
    await check("list");
    await page.goto(`${baseURL}/customer?project=POS&ticket=${id}`);
    await page.locator("[data-message-id]").last().waitFor();
    await check("chat");
    await openDetails(page);
    await check("details");
    await closeDetails(page);
    await page.locator('[data-slot="pictures"] button').first().click();
    await photoDialog(page).waitFor();
    await check("photo");
    await closePhotos(page);

    const words = chatCopy[language], detail = page.locator("#customer-ticket-detail"), { version } = (await convex.query(api.tickets.getTicket, { token: owner, id }))!;
    await convex.mutation(api.conversations.send, { token: owner, id, body: "Which printer is it?", requestId: crypto.randomUUID(), requestReply: true, expectedVersion: version });
    await send(owner, "The one at the counter, or the one in the kitchen?");
    await detail.locator('[data-slot="dock-question"]').waitFor();
    await check("a question above the box");
    if (device === "phone") await page.getByRole("button", { name: words.details, exact: true }).tap();
    await page.getByRole("button", { name: words.find, exact: true }).click();
    await page.getByRole("textbox", { name: words.find }).fill("printer");
    await detail.locator("mark").first().waitFor();
    await check("find");
    await page.keyboard.press("Escape");
    if (device === "phone") {
      await page.evaluate(() => { navigator.mediaDevices.getUserMedia = async () => { throw new DOMException("no", "NotAllowedError"); }; });
      await page.locator("[data-camera-button]").tap();
      await page.locator('[data-slot="camera"]').getByRole("alert").waitFor();
      await check("camera blocked");
      await page.locator('[data-slot="camera"]').getByRole("button", { name: copy(language, "closeDialog"), exact: true }).tap();
    }
    await context.setOffline(true);
    await detail.locator("form textarea").fill("The one in the kitchen");
    await detail.getByRole("button", { name: copy(language, "sendReply", {}, "customer"), exact: true }).click();
    await detail.getByText(words.waitingForConnection, { exact: true }).waitFor();
    await check("words that wait");
    await context.setOffline(false);
    await detail.getByText(words.waitingForConnection, { exact: true }).waitFor({ state: "detached" });
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    const ticket = await convex.query(api.tickets.getTicket, { token: owner, id });
    if (ticket) await convex.mutation(api.tickets.archiveTicket, { token: owner, id, expectedVersion: ticket.version });
  }
  const visitor = await newContext(await browsers.get(), { ...options, colorScheme: "dark" });
  try {
    const page = await visitor.newPage();
    await page.addInitScript(language => localStorage.setItem("ease-pos-tracking-language", language), language);
    await page.goto(`${baseURL}/customer/login`);
    await page.locator("#customer-password").waitFor();
    assert.equal((await look(page)).dark, true);
    await expectAccessible(page, `${device} sign-in`);
    const boxes = await filledBoxes(page);
    if (boxes.length) left.push({ screen: "sign-in", boxes });
  } finally { await visitor.close(); }
  if (left.length) assert.fail(formatBoxes(left));
});
