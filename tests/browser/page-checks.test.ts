// A Check as a reader gets it: the table of problems, one problem at a time on the
// stage, and the two moments, when it was found and after the fixes.
import assert from "node:assert/strict";
import { test as nodeTest } from "node:test";
import type { Page } from "playwright";
import { capture } from "../../scripts/browser-evidence";
import { checkContent, drawCheck, samplePictures } from "../check-sample";
import { expectAccessible } from "./a11y";
import { computer, documents, engines, files, open, phone } from "./drawn-pages";
import { expectPlain } from "./plain";

const test = (name: string, run: () => Promise<void>) => nodeTest(`check page: ${name}`, () => capture("page-checks", name, run));

async function publish(name: string, content: object = checkContent()) {
  for (const picture of await samplePictures) files.set(picture.file, picture);
  documents.set(name, await drawCheck(content));
}
const shown = (page: Page) => page.locator(".meter").innerText();
const title = (page: Page) => page.locator(".what .do").innerText();
/** What a screen reader says for each row: the header, then every cell. */
const rows = async (page: Page) => (await page.getByRole("table", { name: "Problems by screen and kind" }).ariaSnapshot()).split("\n").filter(line => /^\s*- row "/.test(line)).map(line => /- row "(.*)":?$/.exec(line)![1]);

for (const engine of engines) test(`22 problems, and 3 left after the fixes (${engine})`, async () => {
  await publish("check");
  const { page, errors } = await open(engine, "check", computer);
  assert.equal(await shown(page), "22 problems found");
  assert.equal(await title(page), "Label 5");
  assert.equal(await page.locator(".what .text").innerText(), "Problem number 5.");

  // The other problem of the same cell is a button beside it.
  await page.locator(".sib").getByRole("button", { name: "Label 4" }).click();
  assert.equal(await title(page), "Label 4");
  assert.equal(await page.locator(".cnt").innerText(), "2/22");

  await page.getByRole("button", { name: "Show the fix" }).click();
  assert.equal(await shown(page), "3 left of 22");
  assert.equal(await page.locator(".what .text").innerText(), "Answer number 4.");
  assert.match(await page.locator(".what .lvl").innerText(), /Medium\s*Fixed/);
  assert.equal(await page.locator(".stage.good").count(), 1, "a fixed place has a green frame");
  await page.waitForFunction(() => document.querySelector<HTMLImageElement>(".lay.on img")?.naturalWidth);

  // What is not fixed says so, and keeps the picture of the problem.
  await page.getByRole("button", { name: /^Label 15/ }).click();
  assert.equal(await page.locator(".stage.good").count(), 0);
  await page.getByRole("button", { name: "When found" }).click();
  assert.equal(await shown(page), "22 problems found");
  assert.equal(await page.getByRole("button", { name: "Show the plan" }).count(), 1);

  // To the last one, step by step.
  const next = page.getByRole("button", { name: "Next problem" });
  while (await next.isEnabled()) await next.click();
  assert.equal(await page.locator(".cnt").innerText(), "22/22");
  assert.deepEqual(errors, []);
});

test("a screen reader hears the table", async () => {
  await publish("check");
  const { page } = await open("chromium", "check", computer);
  assert.deepEqual((await rows(page)).slice(0, 2), [
    "Screen Correct Nothing missing Easy to use Always the same Found",
    "Top-up Shop Label 5 + Label 4 (Serious) Label 6 (Small) Label 7 (Small) Label 8 + Label 9 (Small) 6",
  ]);
  await page.getByRole("button", { name: "After fixes" }).click();
  const after = await rows(page);
  assert.equal(after[0], "Screen Correct Nothing missing Easy to use Always the same Left");
  assert.equal(after[1], "Top-up Shop Fixed Fixed Fixed Fixed 0");
  assert.equal(after.find(row => row.startsWith("Banner")), "Banner Shop OK Label 10 Half fixed (Small) Fixed OK 1");
  assert.equal(after.find(row => row.startsWith("Help")), "Help Shop OK OK OK OK 0");
});

test("a phone goes to the picture below the table, and nothing jumps", async () => {
  await publish("check");
  const { page } = await open("chromium", "check", { ...phone, reducedMotion: "reduce" });
  const top = () => page.locator(".ht").evaluate(table => Math.round(table.getBoundingClientRect().top + scrollY));
  const before = await top();
  await page.getByRole("button", { name: "After fixes" }).click();
  assert.equal(await top(), before);
  await page.getByRole("button", { name: "When found" }).click();
  await page.locator('.ht button[data-found="0"]').click();
  await page.waitForFunction(() => { const stage = document.querySelector(".stage")!.getBoundingClientRect(); return stage.top < innerHeight - 160; });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
});

for (const [device, options] of [["phone", phone], ["computer", computer]] as const) for (const colorScheme of ["light", "dark"] as const) {
  test(`accessible and inside the screen (${device}, ${colorScheme})`, async () => {
    await publish("check");
    const { page, errors } = await open("chromium", "check", { ...options, colorScheme, reducedMotion: "reduce" });
    await page.locator(".what .do").waitFor();
    await expectAccessible(page, `Check ${device} ${colorScheme}`);
    await expectPlain(page, `Check ${device} ${colorScheme}`);
    await page.getByRole("button", { name: "After fixes" }).click();
    await page.getByText("All as a list").first().click();
    await expectAccessible(page, `Check ${device} ${colorScheme}, after the fixes, with the list`);
    await expectPlain(page, `Check ${device} ${colorScheme}, after the fixes, with the list`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "nothing is wider than the screen");
    assert.deepEqual(errors, []);
  });
}

test("both languages, with their own pictures", async () => {
  await publish("check-two", { screen: { device: "phone" }, ...checkContent(items => items.slice(0, 1).map(item => ({ ...item, label: { th: "ราคาไม่ครบ", en: "Price cut off" }, problem: { th: "เห็นไม่ครบ", en: "The end is missing." }, fix: { th: "เห็นครบ", en: "It fits." },
    before: { open: "/", target: "text:x", taken: { th: { picture: "pay.avif", spot: [1, 1, 9, 9] }, en: { picture: "before.avif", spot: [1, 1, 9, 9] } } } }))) });
  const { page, errors } = await open("chromium", "check-two", computer), names = new Map((await samplePictures).map(picture => [picture.name, picture.file]));
  const source = () => page.locator(".lay.on img").evaluate((image: HTMLImageElement) => image.src.split("/").pop());
  assert.equal(await title(page), "ราคาไม่ครบ");
  assert.equal(await source(), names.get("pay.avif"));
  await page.locator('[data-language="en"]').click();
  assert.equal(await title(page), "Price cut off");
  assert.equal(await page.locator(".call").innerText(), "Price cut off");
  assert.equal(await source(), names.get("before.avif"));
  assert.equal(await shown(page), "1 problem found");
  assert.deepEqual(errors, []);
});

test("reads and prints without its script", async () => {
  await publish("check");
  const { page } = await open("chromium", "check", { ...phone, javaScriptEnabled: false });
  assert.equal(await page.locator(".see").isVisible(), false);
  assert.equal(await page.locator(".when").isVisible(), false);
  await page.getByText("All as a list").first().click();
  assert.equal(await page.locator(".all tbody tr").last().isVisible(), true);
  assert.equal(await page.locator(".all .fixing").first().innerText(), "Answer number 5.");

  const printed = (await open("chromium", "check", phone)).page;
  await printed.locator(".what .do").waitFor();
  await printed.evaluate(() => dispatchEvent(new Event("beforeprint")));
  await printed.emulateMedia({ media: "print" });
  assert.equal(await printed.locator(".see").isVisible(), false);
  assert.equal(await printed.locator(".all tbody tr").last().isVisible(), true);
});
