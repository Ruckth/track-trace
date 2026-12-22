// Steps of a big Ticket in the staff workspace: plan, approve, map, undo, resolve.
import assert from "node:assert/strict";
import { after } from "node:test";
import type { Page } from "playwright";
import { api } from "../../convex/_generated/api";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { parsePlanFile } from "../../shared/ticket-steps";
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
    await page.goto(`${baseURL}/staff?project=POS&view=queue`);
    const row = page.locator(`[data-ticket-row="${ticket.id}"]`);
    await row.getByText("Plan to approve").waitFor();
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
    await steps(page).getByText("Each guest gets a total.").waitFor();
    assert.match(await page.evaluate(() => document.activeElement?.textContent ?? ""), /Receipt, Test/);
    await expectAccessible(page, "one step");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => document.activeElement?.getAttribute("data-cell") === "receipt.test");

    await cell(page, "receipt.test").click();
    await steps(page).getByRole("group", { name: "Receipt, Test" }).getByRole("button", { name: "Done" }).click();
    await steps(page).getByText("2 of 11 done").waitFor();
    await steps(page).getByText("Receipt, Test: Done").waitFor();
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

for (const [language, words] of [["en", { add: "Add steps", part: "New part", save: "Add", size: "1 part, 5 steps", undo: "Undo" }], ["th", { add: "เพิ่มขั้นตอน", part: "ชื่องานใหม่", save: "เพิ่ม", size: "1 งาน 5 ขั้นตอน", undo: "เลิกทำ" }]] as const) {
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
