// Staff screens over data kept in the page (tests/browser/staff-screens.html).
import assert from "node:assert/strict";
import { after, test as nodeTest } from "node:test";
import type { Page } from "playwright";
import { capture, newContext } from "../../scripts/browser-evidence";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { noticeCopy } from "../../src/features/line/notice-copy";
import { customersCopy } from "../../src/features/customers/customers-copy";
import { quoteStaffCopy } from "../../src/features/quotes/staff-copy";
import { stepCopy } from "../../src/lib/step-copy";
import { tickCopy } from "../../src/features/tickets/tick-copy";
import { baseURL, copy, suiteBrowser } from "./harness";
import { touchBox } from "./touch";

const browsers = suiteBrowser();
after(() => browsers.close());
const computer = { viewport: { width: 1280, height: 900 } }, phone = { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true };
const test = (name: string, run: (open: (query: string) => Promise<Page>) => Promise<void>, device = computer) => nodeTest(name, () => capture("staff-screens", name, async () => {
  const context = await newContext(await browsers.get(), { reducedMotion: "reduce", ...device });
  const errors: string[] = [];
  try {
    await run(async query => {
      const page = await context.newPage();
      page.setDefaultTimeout(10_000);
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(`${baseURL}/tests/browser/staff-screens.html?${query}`);
      return page;
    });
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}));
const calls = (page: Page, name: string) => page.evaluate(name => window.staffData.calls.filter(call => call[0] === name).map(call => call[1]), name);

/** Counts the dialogs that appear from now on. A sheet that comes back can be gone again a moment later. */
const watchDialogs = (page: Page) => page.evaluate(() => {
  window.dialogsAdded = 0;
  new MutationObserver(records => {
    for (const node of records.flatMap(record => [...record.addedNodes])) {
      if (node instanceof Element && (node.matches("[role=dialog]") || node.querySelector("[role=dialog]"))) window.dialogsAdded++;
    }
  }).observe(document.body, { childList: true, subtree: true });
});

test("@ goes after the words a note box opened with", async open => {
  const page = await open("case=note");
  await page.getByRole("button", { name: "Name somebody" }).click();
  assert.equal(await page.getByRole("textbox").inputValue(), "Call the shop @");
});

test("fixed for all asks once: the closing sheet is gone after Resolve and send", async open => {
  const page = await open("case=same");
  await page.getByRole("button", { name: "Next", exact: true }).click();
  const sheet = page.getByRole("dialog", { name: "Close 1 Ticket" });
  await sheet.getByLabel("Problem").fill("Blank paper");
  await sheet.getByLabel("Changed").fill("Driver updated");
  await watchDialogs(page);
  await sheet.locator('button[type="submit"]').click();
  await page.getByRole("button", { name: "Open again" }).waitFor();
  await page.getByRole("dialog").waitFor({ state: "detached" });
  assert.equal(await page.evaluate(() => window.dialogsAdded), 0, "the sheet was opened again");
  assert.equal((await calls(page, "same:send")).length, 1);
});

test("words typed for all are still there after closing, and go once they are sent", async open => {
  const page = await open("case=same&kind=reply");
  const words = page.getByRole("textbox"), again = page.getByRole("button", { name: "Open again" });
  await words.fill("A fix comes with the next update.");
  await page.getByRole("button", { name: copy("en", "cancel"), exact: true }).click();
  await again.click();
  assert.equal(await words.inputValue(), "A fix comes with the next update.");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await again.click();
  assert.equal(await words.inputValue(), "");
});

test("closing a refused Request warns of steps left, keeps its words and writes once", async open => {
  const page = await open("ticket");
  const panel = page.getByRole("region", { name: quoteStaffCopy.en.request, exact: true });
  await panel.getByRole("button", { name: quoteStaffCopy.en.close, exact: true }).click();
  const line = panel.getByRole("textbox"), close = panel.locator('form button:not([type="button"])');
  await line.fill("Not this year.");
  await close.click();
  const warning = page.getByRole("alertdialog", { name: stepCopy.en.leftTitle(1) });
  await warning.getByRole("button", { name: copy("en", "cancel"), exact: true }).click();
  await warning.waitFor({ state: "detached" });
  assert.equal(await line.inputValue(), "Not this year.");
  assert.deepEqual(await calls(page, "tickets:updateTicketStatus"), []);
  await close.click();
  await warning.getByRole("button", { name: stepCopy.en.leftConfirm }).click();
  await warning.waitFor({ state: "detached" });
  // The answer has not come, and the button and Enter both wait for it.
  await close.click({ force: true });
  await line.press("Enter");
  assert.equal(await page.getByRole("alertdialog").count(), 0, "asked again while the answer is on its way");
  const written = await calls(page, "tickets:updateTicketStatus");
  assert.equal(written.length, 1);
  assert.deepEqual([written[0].status, written[0].closing], ["done", { problem: "Sample Ticket 1", changed: "Not this year." }]);
});

const reference = (number: number) => formatTicketNumber(number, "POS");
async function tickBoth(page: Page) {
  for (const number of [1, 2]) await page.getByRole("checkbox", { name: `Tick ${reference(number)}` }).check();
  await page.getByText(tickCopy.en.ticked(2), { exact: true }).waitFor();
}
/** The list as the server has it next: the second Ticket with this version, or not in it. */
const second = (page: Page, version?: number) => page.evaluate(version => {
  const [first, next] = window.staffData.rows;
  window.staffData.change(version === undefined ? [first] : [first, { ...next ?? first, _id: "ticket-2", ticketNumber: 2, title: "Sample Ticket 2", version } as typeof first]);
}, version);
/** What one Ticket read by itself says. */
const readsAs = (page: Page, version: number) => page.route("**/api/query", route => route.fulfill({
  json: { status: "success", logLines: [], value: { status: "acknowledged", lifecycle: "active", version } },
}));

test("a ticked Ticket that left a whole list is unticked, and the rest stay", async open => {
  const page = await open("view=queue");
  await tickBoth(page);
  await second(page);
  await page.getByText(tickCopy.en.left(reference(2))).waitFor();
  await page.getByText(tickCopy.en.ticked(1), { exact: true }).waitFor();
});

test("with more further down, a ticked Ticket that is only out of sight keeps its tick", async open => {
  const page = await open("view=queue&more");
  await readsAs(page, 2);
  await tickBoth(page);
  // Changed while listed, then out of sight: it is as it was last seen.
  await second(page, 2);
  const read = page.waitForResponse("**/api/query");
  await second(page);
  await read;
  await page.getByText(tickCopy.en.ticked(2), { exact: true }).waitFor();
  assert.equal(await page.getByText(tickCopy.en.left(reference(2))).count(), 0);
});

test("with more further down, a ticked Ticket that was changed out of sight is unticked", async open => {
  const page = await open("view=queue&more");
  await readsAs(page, 2);
  await tickBoth(page);
  await second(page);
  await page.getByText(tickCopy.en.left(reference(2))).waitFor();
  await page.getByText(tickCopy.en.ticked(1), { exact: true }).waitFor();
});

test("a tick taken back while a Ticket out of sight is read stays off", async open => {
  const page = await open("view=queue&more");
  let answer = () => {};
  const answered = new Promise<void>(resolve => { answer = resolve; });
  await page.route("**/api/query", async route => {
    await answered;
    await route.fulfill({ json: { status: "success", logLines: [], value: { status: "acknowledged", lifecycle: "active", version: 2 } } });
  });
  await tickBoth(page);
  const read = page.waitForRequest("**/api/query");
  await second(page);
  await read;
  await page.getByRole("checkbox", { name: `Tick ${reference(1)}` }).uncheck();
  answer();
  await page.getByText(tickCopy.en.left(reference(2))).waitFor();
  // Nothing is ticked any more, so the bar is gone.
  await page.getByRole("group", { name: tickCopy.en.together }).waitFor({ state: "detached" });
  assert.equal(await page.getByRole("checkbox", { name: `Tick ${reference(1)}` }).isChecked(), false);
});

test("planning the offered day twice in a row writes once", async open => {
  const page = await open("ticket&agreed");
  const plan = page.getByRole("button", { name: new RegExp(`^${quoteStaffCopy.en.planDay("")}`) });
  await plan.click();
  await plan.click({ force: true });
  assert.equal((await calls(page, "tickets:updatePlannedFor")).length, 1);
});

test("signing out forgets the words typed for all", async open => {
  const page = await open("view=queue");
  await page.evaluate(() => void window.sameWords.set("shared-1", { body: "Not sent yet" }));
  await page.getByRole("button", { name: copy("en", "queueMore"), exact: true }).click();
  await page.getByRole("menuitem", { name: copy("en", "signOut") }).click();
  await page.waitForFunction(() => !window.sameWords.has("shared-1"));
});

test("a customer chosen for news is not offered again, also one that only the search finds", async open => {
  const page = await open("case=news");
  await page.getByRole("button", { name: noticeCopy.en.writeNews }).click();
  await page.getByRole("button", { name: noticeCopy.en.chosen, exact: true }).click();
  const field = page.getByRole("combobox", { name: noticeCopy.en.who }), found = page.getByRole("option", { name: "Far Clinic" });
  await field.fill("Far");
  await found.click();
  await page.getByText(noticeCopy.en.chosenCount(1), { exact: true }).waitFor();
  await field.fill("Far");
  await page.getByText(customersCopy.en.noMatch).waitFor();
  assert.equal(await found.count(), 0);
});

test("the customer list's arrow takes a finger on a phone", async open => {
  const page = await open("case=picker");
  const box = await touchBox(page.getByRole("button", { name: customersCopy.en.open }));
  assert.ok(box.width >= 44 && box.height >= 44, `${box.width} by ${box.height}`);
}, phone);
