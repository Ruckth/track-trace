// Steps of a big Ticket in the staff workspace: plan, approve, map, undo, resolve.
import assert from "node:assert/strict";
import { after } from "node:test";
import type { Page } from "playwright";
import type { Id } from "../../convex/_generated/dataModel";
import { api } from "../../convex/_generated/api";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { pageFormData } from "../../shared/ticket-pages";
import { parsePlanFile } from "../../shared/ticket-steps";
import { questionCopy } from "../../src/features/questions/question-copy";
import { expectAccessible } from "./a11y";
import { answer, baseURL, convex, copy, disclosure, open as openWith, suiteBrowser, workflowTest as test, type Language } from "./harness";

const browsers = suiteBrowser();
after(() => browsers.close());
const plan = parsePlanFile({ screens: { parts: { Receipt: ["Design"], "Split bill": [] } }, devices: { parts: ["Printer"] } });

async function bigTicket(token: string, title: string) {
  const { ticket } = await convex.mutation(api.tickets.createTextTicket, { token, projectKey: "POS", title, description: "Bigger than one change.", requestId: crypto.randomUUID() });
  return { id: ticket._id, reference: formatTicketNumber(ticket.ticketNumber, ticket.projectKey), title };
}
const steps = (page: Page) => page.locator('[data-slot="ticket-steps"]');
const detail = (page: Page) => page.locator("#staff-ticket-detail");
const statusIs = (page: Page, key: Parameters<typeof copy>[1]) =>
  detail(page).locator(`[data-slot="dropdown-menu-trigger"][aria-label^="${copy("en", "detailStatus")} · ${copy("en", key)} ·"]`).waitFor();
const cell = (page: Page, id: string) => steps(page).locator(`[data-cell="${id}"]`);
async function openTicket(page: Page, id: string) {
  await page.goto(`${baseURL}/staff?project=POS&view=queue&ticket=${id}`);
  await page.locator("#staff-ticket-detail h2").waitFor();
}

test("staff approve an agent's plan, change a step, take it back and resolve with work left only on purpose", async () => {
  const { page, context, token, errors } = await openWith(await browsers.get(), "staff");
  try {
    const ticket = await bigTicket(token, "Split bills in the browser");
    await convex.mutation(api.steps.savePlan, { token, ticket: ticket.reference, ...plan });
    // The Queue shows the longest waiting first, so a new Ticket is found by searching for it.
    await page.goto(`${baseURL}/staff?project=POS&view=queue&q=${ticket.reference}`);
    const row = page.locator(`[data-ticket-row="${ticket.id}"]`);
    await row.getByText("Plan to approve").waitFor();
    assert.equal(await row.getByRole("button", { name: new RegExp(`^${copy("en", "queueAcknowledge")} ·`) }).count(), 0, "the row does not offer to begin either");
    await openTicket(page, ticket.id);

    // One way to begin: the plan replaces the header's next step.
    await steps(page).getByRole("heading", { name: "Does this plan look right?" }).waitFor();
    assert.equal(await page.getByRole("button", { name: `${copy("en", "queueAcknowledge")} · ${ticket.reference}` }).and(page.locator("#staff-ticket-detail *")).count(), 0);
    await expectAccessible(page, "steps plan");
    await cell(page, "printer.order").click();
    await steps(page).getByText("3 parts, 11 steps").waitFor();
    assert.match(await cell(page, "printer.order").getAttribute("aria-label") ?? "", /Printer, Order: Skipped/);
    await steps(page).getByRole("button", { name: "Remove Split bill" }).click();
    await steps(page).getByText("Removed Split bill").waitFor();
    await steps(page).getByRole("button", { name: "Undo" }).click();
    await steps(page).getByText("3 parts, 11 steps").waitFor();
    await steps(page).getByRole("button", { name: "Approve and start" }).click();
    await steps(page).getByText("0 of 11 done").waitFor();
    await statusIs(page, "inProgress");

    // The agent's work arrives without a reload.
    await convex.mutation(api.steps.update, { token, ticket: ticket.reference, updates: [{ target: "screens.design", state: "done" }, { target: "screens.build", state: "in_progress" }] });
    await convex.mutation(api.steps.update, { token, ticket: ticket.reference, updates: [{ target: "receipt.test", state: "check" }], say: "Each guest gets a total." });
    await steps(page).getByText("1 of 11 done").waitFor();
    // Something new to decide lights up its tab; the map staff are looking at stays.
    await convex.mutation(api.steps.update, { token, ticket: ticket.reference, updates: [{ target: "receipt.live", state: "stuck" }], question: "Which day?" });
    await steps(page).getByRole("button", { name: "2 Needs you" }).click();
    await steps(page).getByRole("heading", { name: "Which day?" }).waitFor();
    await convex.mutation(api.steps.update, { token, ticket: ticket.reference, updates: [{ target: "receipt.live", state: "todo" }] });
    await steps(page).getByRole("heading", { name: "Each guest gets a total." }).waitFor();
    await steps(page).getByRole("button", { name: "All steps" }).click();
    await steps(page).getByRole("button", { name: "1 Needs you" }).waitFor();
    assert.equal(await steps(page).getByRole("heading", { name: "Each guest gets a total." }).count(), 0);
    await expectAccessible(page, "steps map");
    await steps(page).getByRole("button", { name: "To check 1" }).click();
    assert.equal(await steps(page).locator("[data-hit]").count(), 1);

    // One tab stop per table; arrows move, Enter opens, Escape returns to the same square.
    await cell(page, "receipt.design").focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("data-cell")), "receipt.test");
    await page.keyboard.press("Enter");
    await steps(page).getByRole("heading", { name: "Each guest gets a total." }).waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Each guest gets a total.");
    await expectAccessible(page, "one step");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.activeElement?.getAttribute("data-cell") === "receipt.test");

    await cell(page, "receipt.test").click();
    await steps(page).getByRole("group", { name: "Receipt, Test" }).getByRole("button", { name: "Done" }).click();
    await steps(page).getByText("2 of 11 done").waitFor();
    await steps(page).getByRole("status").getByText("Receipt, Test: Done").waitFor();
    await steps(page).getByRole("button", { name: "Undo" }).click();
    await steps(page).getByText("1 of 11 done").waitFor();
    // Undo leaves as soon as the agent moves that step on.
    await steps(page).getByRole("group", { name: "Receipt, Test" }).getByRole("button", { name: "In progress" }).click();
    await steps(page).getByRole("button", { name: "Undo" }).waitFor();
    await convex.mutation(api.steps.update, { token, ticket: ticket.reference, updates: [{ target: "receipt.test", state: "check" }], say: "Fixed." });
    await steps(page).getByText("Fixed.").waitFor();
    assert.equal(await steps(page).getByRole("button", { name: "Undo" }).count(), 0);
    await steps(page).getByRole("button", { name: "All steps" }).click();
    await disclosure(steps(page), "Step history").click();
    await steps(page).getByText("approved the plan").waitFor();
    await steps(page).getByText("set Receipt, Test to In progress").waitFor();

    // Every way to resolve asks once when work is left.
    const resolve = detail(page).getByRole("button", { name: `${copy("en", "queueResolve")} · ${ticket.reference}` });
    await resolve.click();
    await answer(page, "10 steps are not done", "cancel");
    await resolve.waitFor();
    await resolve.click();
    await answer(page, "10 steps are not done", "confirm");
    await statusIs(page, "done");
    await disclosure(steps(page), "All steps").click();
    await cell(page, "receipt.test").click();
    assert.equal(await steps(page).getByRole("group", { name: "Receipt, Test" }).count(), 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("staff clear what waits one tap at a time, with the code beside it", async () => {
  const { page, context, token, errors } = await openWith(await browsers.get(), "staff");
  try {
    const ticket = await bigTicket(token, "Decide one step at a time");
    const send = (target: string, state: "check" | "stuck" | "in_progress", more: object = {}) => convex.mutation(api.steps.update, { token, ticket: ticket.reference, updates: [{ target, state }], ...more });
    await convex.mutation(api.steps.savePlan, { token, ticket: ticket.reference, ...plan });
    const saved = (await convex.query(api.steps.forTicket, { token, id: ticket.id }))!;
    await convex.mutation(api.steps.approve, { token, id: ticket.id, revision: saved.revision });
    const code = { kind: "code" as const, repo: "pos", path: "src/receipt.tsx", start: 4, from: 5, to: 6, text: "const rows = guests;\nconst total = sum(rows);\nreturn total;\n}" };
    await send("receipt.test", "check", { say: "Each guest gets a total.", links: [code, { ...code, path: "src/tax.ts", from: 7, to: 7 }] });
    await send("receipt.build", "stuck", { question: "Is tax inside the price?", choices: ["Inside", "On top"] });
    await send("printer.order", "stuck", { question: "Which printer first?" });
    await openTicket(page, ticket.id);

    const panel = steps(page);
    const heading = (name: string) => panel.getByRole("heading", { name });
    const active = () => page.evaluate(() => document.activeElement?.textContent);
    // Questions first. Opening the Ticket does not take the focus.
    await heading("Is tax inside the price?").waitFor();
    assert.notEqual(await active(), "Is tax inside the price?");
    await panel.getByRole("button", { name: "3 Needs you" }).waitFor();
    await expectAccessible(page, "steps question");
    // A double tap answers once and leaves the next question alone.
    await panel.getByRole("button", { name: "Inside", exact: true }).dblclick();
    await heading("Which printer first?").waitFor();
    await panel.getByRole("status").getByText("Receipt, Build: Inside").waitFor();
    assert.equal(await active(), "Which printer first?");
    await panel.getByRole("button", { name: "Undo" }).click();
    await heading("Is tax inside the price?").waitFor();
    await panel.getByRole("button", { name: "Write another answer" }).click();
    await page.waitForFunction(() => document.activeElement?.tagName === "INPUT");
    await page.keyboard.press("Escape");
    await panel.getByRole("button", { name: "On top" }).click();
    await heading("Which printer first?").waitFor();
    await panel.getByRole("button", { name: "Later" }).click();

    // Live updates never swap the step being read, and never take the focus from somewhere else.
    await heading("Each guest gets a total.").waitFor();
    const search = page.locator("#staff-ticket-detail").getByRole("button").first();
    await search.focus();
    await send("receipt.thai", "stuck", { question: "Is this Thai right?" });
    await panel.getByRole("button", { name: "3 Needs you" }).waitFor();
    assert.ok(await search.evaluate(element => element === document.activeElement));
    await panel.getByRole("button", { name: "Send back" }).click();
    await panel.getByRole("textbox", { name: "What is wrong?" }).fill("Half a note");
    await send("receipt.test", "check", { say: "Each guest gets a clear total." });
    await heading("Each guest gets a clear total.").waitFor();
    assert.equal(await panel.getByRole("textbox", { name: "What is wrong?" }).inputValue(), "Half a note");
    await panel.getByRole("button", { name: "Cancel" }).click();
    await send("receipt.thai", "in_progress");
    await send("receipt.test", "check", { say: "Each guest gets a total." });

    await heading("Each guest gets a total.").waitFor();
    await panel.locator("[data-line][data-on]").first().waitFor();
    assert.equal(await panel.locator("[data-line][data-on]").count(), 2);
    await panel.getByRole("button", { name: "tax.ts" }).click();
    assert.deepEqual(await panel.locator("[data-line][data-on]").evaluateAll(lines => lines.map(line => line.getAttribute("data-line"))), ["7"]);
    await expectAccessible(page, "steps check with code");
    await panel.getByRole("button", { name: "Send back" }).click();
    await panel.getByRole("textbox", { name: "What is wrong?" }).fill("Total is too small");
    await page.keyboard.press("Enter");

    // The step put off comes back last, and a free answer is one line.
    await heading("Which printer first?").waitFor();
    await panel.getByRole("textbox", { name: "Your answer" }).fill("Kitchen");
    await panel.getByRole("button", { name: "Send", exact: true }).click();
    await panel.locator("[data-cell]").first().waitFor();
    assert.equal(await active(), "Steps");
    const open = (await convex.query(api.steps.read, { token, ticket: ticket.reference })).plan!.parts.flatMap(part => part.steps.filter(step => step.state === "in_progress").map(step => [part.key, step.key, step.answer ?? step.note]));
    assert.deepEqual(open.sort(), [["printer", "order", "Kitchen"], ["receipt", "build", "On top"], ["receipt", "test", "Total is too small"], ["receipt", "thai", undefined]]);

    // The fix comes back with the words staff wrote; the last one leaves the map.
    await send("receipt.test", "check", { say: "Bigger total." });
    await panel.getByRole("button", { name: "1 Needs you" }).click();
    await heading("Bigger total.").waitFor();
    await panel.getByText("Fixed. You said: “Total is too small”").waitFor();
    await panel.getByRole("button", { name: "Looks good" }).click();
    await panel.locator("[data-cell]").first().waitFor();
    await panel.getByText("1 of 12 done").waitFor();
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("a page opens inside the step at the place that matters, and a tap moves it", async () => {
  const { page, context, token, errors } = await openWith(await browsers.get(), "staff");
  try {
    const ticket = await bigTicket(token, "Look at the receipt");
    await convex.mutation(api.steps.savePlan, { token, ticket: ticket.reference, ...plan });
    await convex.mutation(api.steps.approve, { token, id: ticket.id, revision: (await convex.query(api.steps.forTicket, { token, id: ticket.id }))!.revision });
    const { siteUrl } = await convex.query(api.pages.publishTarget, { token });
    const html = '<!doctype html><h1 id="total">Total 120</h1><div style="height:2000px"></div><p id="tax">Tax 8</p><script>document.body.dataset.ran = "yes"; try { parent.document.title = "taken"; } catch {}</script>';
    const response = await fetch(`${siteUrl}/v1/tickets/${ticket.reference}/pages`, { method: "POST", body: pageFormData("receipt.html", [{ path: "receipt.html", blob: new Blob([html]) }]),
      headers: { Authorization: `Bearer ${token}`, "Idempotency-Key": crypto.randomUUID(), "X-Ticket-Image-Policy": "v1", "X-Ticket-Page-Audience": "staff" } });
    const { pageId } = await response.json() as { pageId: Id<"ticketPages"> };
    const link = (spot: string) => ({ kind: "page" as const, pageId, path: "receipt.html", spot });
    await convex.mutation(api.steps.update, { token, ticket: ticket.reference, updates: [{ target: "receipt.test", state: "check" }], say: "Is the total big enough?", links: [link("total"), link("tax")] });
    await openTicket(page, ticket.id);

    const frame = steps(page).frameLocator("iframe");
    await frame.locator("body[data-ran=yes]").waitFor();
    assert.equal(await frame.locator(":target").textContent(), "Total 120");
    const address = await steps(page).locator("iframe").getAttribute("src");
    await steps(page).getByRole("group", { name: "Places to look at" }).getByRole("button", { name: "Tax" }).click();
    await frame.locator("#tax:target").waitFor();
    assert.ok(await frame.locator("#tax").evaluate(element => element.getBoundingClientRect().top < innerHeight));
    // Moving inside the page does not load it again, and it cannot reach the app around it.
    assert.equal((await steps(page).locator("iframe").getAttribute("src"))?.split("#")[0], address?.split("#")[0]);
    assert.notEqual(await page.title(), "taken");
    const elsewhere = await steps(page).getByRole("link", { name: "Open receipt in a new tab" }).getAttribute("href");
    assert.match(elsewhere ?? "", /receipt\.html#tax$/);
    // The page has rules of its own; the app around it is what we check.
    await expectAccessible(page, "step page");
    await steps(page).getByRole("button", { name: "Looks good" }).click();
    await steps(page).getByText("1 of 12 done").waitFor();
    // The test browser's own start-up script trips over the sandbox inside the frame; that is the sandbox working.
    assert.deepEqual(errors.filter(error => !error.includes("the document is sandboxed") && !error.includes("because the context is sandboxed")), []);
  } finally { await context.close(); }
});

test("one tap asks the customer, and their answer comes back to the step", async () => {
  const browser = await browsers.get();
  const { page, context, token, errors } = await openWith(browser, "staff");
  const customer = await openWith(browser, "customer");
  try {
    const project = (await convex.query(api.projects.listProjects, { token: customer.token })).find(item => item.key === "POS")!;
    const id = await convex.mutation(api.tickets.createTicket, { token: customer.token, projectId: project._id, title: "Split the bill", description: "Two guests, one bill.", media: [], requestId: crypto.randomUUID() });
    const { ticketNumber, projectKey } = (await convex.query(api.tickets.getTicket, { token, id }))!;
    const ticket = formatTicketNumber(ticketNumber, projectKey);
    await convex.mutation(api.steps.savePlan, { token, ticket, ...plan });
    await convex.mutation(api.steps.approve, { token, id, revision: (await convex.query(api.steps.forTicket, { token, id }))!.revision });
    await convex.mutation(api.steps.update, { token, ticket, updates: [{ target: "receipt.build", state: "stuck" }], question: "Is tax inside the price?", choices: ["Inside", "On top"] });
    await openTicket(page, id);

    const panel = steps(page);
    const heading = panel.getByRole("heading", { name: "Is tax inside the price?" });
    await heading.waitFor();
    await expectAccessible(page, "step to ask");
    // Sent by one tap, and taken back by one tap while nobody has answered.
    await panel.getByRole("button", { name: "Ask customer" }).click();
    await panel.getByRole("status").getByText("Receipt, Build: sent to the customer").waitFor();
    await panel.getByRole("button", { name: "Undo" }).click();
    await heading.waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Is tax inside the price?");
    await panel.getByRole("button", { name: "Ask customer" }).click();
    await panel.getByRole("button", { name: "With customer 1" }).waitFor();
    assert.equal(await panel.getByRole("button", { name: /Needs you/ }).count(), 0);
    await statusIs(page, "waiting");
    await expectAccessible(page, "map with the customer");
    // Opened from the map, staff may still answer first.
    await cell(page, "receipt.build").click();
    await panel.getByText("Waiting for the customer · Not seen").waitFor();
    // Words staff are typing outlive the customer's reply.
    await panel.getByRole("button", { name: "Write another answer" }).click();
    await panel.getByRole("textbox", { name: "Your answer" }).fill("Ask the bookkeeper");
    assert.equal(await panel.getByRole("button", { name: "Ask customer" }).count(), 0);
    await expectAccessible(page, "step with the customer");

    await customer.page.goto(`${baseURL}/customer?project=POS&ticket=${id}`);
    const answers = customer.page.locator("[data-answer-view]");
    await customer.page.locator("#customer-ticket-detail").getByText("Is tax inside the price?").first().click();
    await answers.locator("label[data-slot=choice]").filter({ hasText: "On top" }).click();
    await answers.getByRole("button", { name: questionCopy.en.send, exact: true }).click();
    await answers.getByText(questionCopy.en.sent, { exact: true }).waitFor();
    assert.equal(await customer.page.getByText(/Receipt, Build|All steps/).count(), 0);

    await panel.getByText("Customer: “On top”").waitFor();
    assert.equal(await panel.getByRole("textbox", { name: "Your answer" }).inputValue(), "Ask the bookkeeper");
    await panel.getByRole("button", { name: "Cancel" }).click();
    await expectAccessible(page, "answer from the customer");
    await panel.getByRole("button", { name: "Use this answer" }).click();
    await panel.getByRole("status").getByText("Receipt, Build: On top").waitFor();
    await statusIs(page, "inProgress");
    const step = (await convex.query(api.steps.read, { token, ticket })).plan!.parts.find(part => part.key === "receipt")!.steps.find(item => item.key === "build");
    assert.deepEqual([step?.state, step?.answer, step?.answerFrom], ["in_progress", "On top", "customer"]);
    await panel.getByText("Is tax inside the price? Customer: “On top”").waitFor();
    assert.deepEqual([...errors, ...customer.errors], []);
  } finally { await context.close(); await customer.context.close(); }
});

for (const [language, words] of [["en", { add: "Steps", part: "New part", save: "Add", size: "1 part, 5 steps", undo: "Undo" }], ["th", { add: "ขั้นตอน", part: "ชื่องานใหม่", save: "เพิ่ม", size: "1 งาน 5 ขั้นตอน", undo: "เลิกทำ" }]] as const) {
  test(`phone staff ${language}: steps added by hand fit and keep 44 px squares`, async () => {
    const { page, context, token } = await openWith(await browsers.get(), "staff", language as Language, undefined, { hasTouch: true, isMobile: true, viewport: { width: 375, height: 812 } });
    try {
      const ticket = await bigTicket(token, `Steps by hand ${language}`);
      await openTicket(page, ticket.id);
      await page.getByRole("button", { name: words.add, exact: true }).click();
      const name = steps(page).getByRole("textbox", { name: words.part });
      await page.waitForFunction(() => document.activeElement?.tagName === "INPUT");
      await name.fill("ใบเสร็จ Receipt");
      await steps(page).getByRole("button", { name: words.save, exact: true }).click();
      await steps(page).getByText(words.size).waitFor();
      assert.equal(await name.inputValue(), "");
      for (const width of [375, 320]) {
        await page.setViewportSize({ width, height: 812 });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
        const boxes = await steps(page).locator("[data-cell]").evaluateAll(cells => cells.map(item => item.getBoundingClientRect()).map(({ width, height }) => ({ width, height })));
        assert.equal(boxes.length, 5);
        assert.ok(boxes.every(box => box.height >= 44 && box.width >= 24), JSON.stringify(boxes));
      }
      await expectAccessible(page, `phone steps ${language}`);
    } finally { await context.close(); }
  });
}
