// The answer screen over data kept in the page (tests/browser/answer-screen.html).
import assert from "node:assert/strict";
import { after, test as nodeTest } from "node:test";
import type { Page } from "playwright";
import { capture, newContext } from "../../scripts/browser-evidence";
import { colleagueCopy } from "../../src/features/questions/colleague-copy";
import { questionCopy } from "../../src/features/questions/question-copy";
import { baseURL, suiteBrowser } from "./harness";

const browsers = suiteBrowser();
after(() => browsers.close());
const test = (name: string, run: (page: Page) => Promise<void>) => nodeTest(name, () => capture("answer-screen", name, async () => {
  const context = await newContext(await browsers.get(), { reducedMotion: "reduce", viewport: { width: 390, height: 780 } });
  const errors: string[] = [];
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(`${baseURL}/tests/browser/answer-screen.html`);
    await run(page);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
}));
const { notSent, useMine, answeredFirst } = colleagueCopy.en;
const change = (page: Page) => page.getByRole("button", { name: questionCopy.en.change, exact: true }).click();
/** What stands under "Not sent". */
const unsent = (page: Page) => page.locator("section", { has: page.getByRole("heading", { name: notSent }) });

test("unsent words stay in view when the questions lock while the standing answer is open", async page => {
  await change(page);
  assert.equal(await page.getByRole("textbox").inputValue(), "Paper jam");
  await page.evaluate(() => window.askData.change({ locked: true }));
  await unsent(page).getByText("It smells of smoke").waitFor();
});

test("unsent words can still be used after a colleague changes the answer a second time", async page => {
  await change(page);
  await page.evaluate(() => window.askData.change({ changedAt: 9, answers: [{ questionId: "q1", text: "No paper" }] }));
  await page.getByRole("button", { name: questionCopy.en.send }).click();
  await page.getByText(answeredFirst).waitFor();
  await unsent(page).getByText("It smells of smoke").waitFor();
  await page.getByRole("button", { name: useMine }).click();
  assert.equal(await page.getByRole("textbox").inputValue(), "It smells of smoke");
});
