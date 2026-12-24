// "If this happens", "what is left", "two sides" and "match" as a reader gets them:
// in a locked frame, on a phone and on a computer, in all three engines.
import assert from "node:assert/strict";
import { test as nodeTest } from "node:test";
import type { FrameLocator, Page } from "playwright";
import { capture } from "../../scripts/browser-evidence";
import { parsePage, problemLines } from "../../shared/page-templates/parse";
import { renderPage } from "../../shared/page-templates/render";
import { samplePictures } from "../check-sample";
import { expectAccessible } from "./a11y";
import { computer, documents, engines, files, open, phone } from "./drawn-pages";
import { expectPlain } from "./plain";

const test = (name: string, run: () => Promise<void>) => nodeTest(`page parts: ${name}`, () => capture("page-parts", name, run));

type Loose = Record<string, unknown>;
const LOOKS = [["light", phone], ["dark", phone], ["light", computer], ["dark", computer]] as const;
const flow = { type: "flow", lanes: ["Shop"], nodes: [{ id: "a", lane: 0, icon: "store", label: "A", note: "First." }, { id: "b", lane: 0, icon: "store", label: "B", note: "Then." }], routes: [{ label: "Way", path: ["a", "b"] }] };
/** A Plan with these parts, drawn as the server draws it. */
async function publish(name: string, parts: Loose[], more: Loose = {}) {
  const pictures = await samplePictures;
  for (const picture of pictures) files.set(picture.file, picture);
  const parsed = parsePage({ template: "plan", version: 1, title: "Go live", summary: "What is left before we open.", date: "2026-12-24", parts, ...more }, Object.fromEntries(pictures.map(({ name, width, height }) => [name, { width, height }])));
  if (!parsed.page) throw new Error(problemLines(parsed.problems).join("\n"));
  documents.set(name, renderPage(parsed.page, Object.fromEntries(pictures.map(({ name, file, width, height }) => [name, { src: file, width, height }]))));
}
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const loaded = (page: Page | FrameLocator, within: string) => page.locator(`${within} .lay.on img`).evaluate(image => (image as HTMLImageElement).decode());

const HELP = { type: "help", heading: "If this happens", items: [
  { ask: "Paid in one way", answer: "It is sent by itself", icon: "circle-check", tested: true, look: { picture: "pay.avif", spot: [10, 30, 50, 8] } },
  { ask: "Paid in two ways", answer: "Type it in by hand", icon: "wallet", tested: false, steps: ["Make the document", "Press **Done**"], look: { picture: "before.avif", spot: [60, 20, 20, 10] }, open: { ask: "Who types it in?", who: "Mali" } },
  { ask: "No answer from the bank", answer: "Look first, then send again", steps: ["Look for the number"] },
  { ask: "Zero baht", answer: "Nothing to do" },
] };

for (const engine of engines) test(`the answer opens under its question on a phone and beside it on a computer (${engine})`, async () => {
  await publish("help", [flow, HELP]);
  const { page, errors } = await open(engine, "help", { ...phone, hasTouch: true }, true), frame = page.frameLocator("iframe");
  const ask = (name: string) => frame.getByRole("button", { name }), place = async (name: string) => (await ask(name).boundingBox())!, answer = frame.locator(".then.now");
  assert.equal(await answer.count(), 1, "one answer shows that the others open too");
  await ask("Zero baht").scrollIntoViewIfNeeded();
  const before = await place("Paid in two ways");
  await ask("Paid in two ways").tap();
  const now = await place("Paid in two ways"), box = (await answer.boundingBox())!;
  assert.ok(Math.abs(now.y - before.y) <= 2, `the question moved ${now.y - before.y} points`);
  assert.ok(box.y > now.y + now.height && box.y < now.y + now.height + 20 && Math.abs(box.x - now.x) < 2, "right under it");
  assert.match(await answer.innerText(), /Type it in by hand\s*Not tried yet[\s\S]*Make the document\s*Press Done\s*Who types it in\? Waiting for Mali/);
  await loaded(frame, ".then.now");
  // The whole screen and back to the place.
  const ring = answer.locator(".ring"), zoom = answer.getByRole("button", { name: "Whole screen" });
  await zoom.tap();
  assert.equal(await ring.evaluate(item => item.style.opacity), "0");
  await zoom.tap();
  assert.equal(await ring.evaluate(item => item.style.opacity), "1");
  // A second press closes it.
  await ask("Paid in two ways").tap();
  assert.equal(await answer.count(), 0);

  await page.setViewportSize(computer.viewport);
  await answer.waitFor();
  await frame.locator("body").evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
  const first = await place("Paid in one way");
  await ask("No answer from the bank").tap();
  const beside = (await answer.boundingBox())!, last = await place("Zero baht");
  assert.ok(beside.x > first.x + first.width && Math.abs(beside.y - first.y) < 2, "beside the list");
  assert.equal((await place("Paid in one way")).y, first.y);
  assert.equal(await ask("No answer from the bank").getAttribute("aria-expanded"), "true");
  await ask("Paid in two ways").tap();
  assert.equal((await place("Zero baht")).y, last.y, "a long answer does not pull the questions apart");
  // By keyboard.
  await ask("Paid in two ways").focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  assert.match(await answer.innerText(), /Look first/);
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  assert.match(await answer.innerText(), /Nothing to do/);
  assert.deepEqual(errors, []);
});

for (const [colorScheme, device] of LOOKS) test(`every answer is accessible and plain (${device === phone ? "phone" : "computer"}, ${colorScheme})`, async () => {
  await publish("help", [flow, HELP]);
  const { page, errors } = await open("chromium", "help", { ...device, colorScheme, reducedMotion: "reduce" });
  for (const { ask } of HELP.items) {
    const button = page.getByRole("button", { name: ask });
    if (await button.getAttribute("aria-expanded") === "false") await button.click();
    await expectAccessible(page, `"${ask}" ${colorScheme}`);
    await expectPlain(page, `"${ask}" ${colorScheme}`);
    assert.ok(await fits(page));
  }
  await page.setViewportSize({ width: 360, height: 740 });
  // The diagram above follows one frame later.
  await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth);
  assert.deepEqual(errors, []);
});

test("every answer is there to read without a script and on paper, in both languages", async () => {
  const both = (th: string, en: string) => ({ th, en });
  await publish("help-two", [{ ...flow, lanes: ["-"], nodes: flow.nodes.map(node => ({ ...node, label: node.id, note: "-" })), routes: [{ label: "-", path: ["a", "b"] }] }, { type: "help", items: [
    { ask: both("จ่ายแล้ว", "Paid"), answer: both("ส่งให้เอง", "It is sent"), tested: true, look: { picture: "pay.avif", spot: [10, 30, 50, 8] } }, { ask: both("ยังไม่จ่าย", "Not paid"), answer: both("รอก่อน", "Wait"), look: { picture: "before.avif", spot: [60, 20, 20, 10] } }] }],
    { title: both("เปิดใช้", "Go live"), summary: both("เหลืออะไร", "What is left") });
  const still = (await open("chromium", "help-two", { ...computer, javaScriptEnabled: false })).page;
  assert.equal(await still.locator(".then:visible").count(), 2);
  assert.equal(await still.locator(".then .still:visible").count(), 2);
  assert.equal(await still.locator(".cam:visible").count(), 0);

  const { page, errors } = await open("chromium", "help-two", phone);
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await page.getByRole("button", { name: "Not paid" }).click();
  assert.match(await page.locator(".then.now").innerText(), /Wait/);
  assert.ok(await page.getByRole("button", { name: "Whole screen" }).count());
  await page.evaluate(() => dispatchEvent(new Event("beforeprint")));
  await page.emulateMedia({ media: "print" });
  assert.equal(await page.locator(".then:visible").count(), 2);
  assert.equal(await page.locator(".then .still:visible").count(), 2);
  assert.equal(await page.locator(".cam:visible").count(), 0);
  assert.deepEqual(errors, []);
});

const SAY = "เรียนเจ้าของร้าน\nรบกวนวางคีย์ที่ ตั้งค่า › เชื่อมต่อ\nขอบคุณ & สวัสดี";
const TASKS = { type: "tasks", heading: "What is left", items: [
  { id: "release", title: "Release it", done: true }, { id: "test", title: "Test it", done: true },
  { id: "key", title: "Paste the key", who: ["Mali"], doneWhen: "You see the name of the company", say: { to: "Mali", text: SAY } },
  { id: "ask", title: "Ask who types in split bills", who: ["Beam"], doneWhen: "We know a name", say: { to: "Mali", text: "Who types them in?" } },
  { id: "setup", title: "Finish the settings", who: ["Mali", "Beam"], after: ["key", "ask"], sub: [{ what: "Give every item a kind", done: 45, of: 120, note: "Can start before the key" }, { what: "Not registered for VAT", done: true }] },
  { gate: "Open it for the shop", decides: "The accountant", stop: { idea: "One total is wrong" } },
  { id: "first", title: "Send the first day", who: ["Accountant"], doneWhen: "Both sides agree" },
] };

for (const engine of engines) test(`a message is copied whole, or sent in LINE on a phone (${engine})`, async () => {
  await publish("tasks", [TASKS]);
  const { page, errors } = await open(engine, "tasks", computer, true), frame = page.frameLocator("iframe");
  assert.match(await frame.locator(".how").innerText(), /ยังไม่พร้อม\s*เหลือ 3 งาน กับ 2 คำตอบ/);
  const card = frame.locator(".card").first();
  assert.equal(await frame.locator(".send:visible").count(), 0, "LINE's link does not work on a computer");
  await card.getByRole("button", { name: "คัดลอกข้อความถึง Mali" }).click();
  await card.locator(".said .yes").waitFor();
  // Pasted somewhere else it is still the same text.
  await page.evaluate(() => { const box = document.createElement("textarea"); box.id = "paste"; document.body.prepend(box); box.focus(); });
  await page.locator("#paste").click();
  await page.keyboard.press("ControlOrMeta+v");
  await page.waitForFunction(() => (document.getElementById("paste") as HTMLTextAreaElement).value);
  assert.equal(await page.locator("#paste").inputValue(), SAY);
  assert.deepEqual(errors, []);
});

test("a phone sends the message in LINE, and a refused copy opens it", async () => {
  await publish("tasks", [TASKS]);
  const { page, errors } = await open("chromium", "tasks", { ...phone, hasTouch: true, isMobile: true }), card = page.locator(".card").first();
  const link = card.getByRole("link", { name: "ส่ง LINE ถึง Mali" });
  assert.equal(await link.isVisible(), true);
  assert.equal(new URL((await link.getAttribute("href"))!).searchParams.get("text"), SAY);
  await page.context().route("https://line.me/**", route => route.fulfill({ body: "LINE" }));
  const [chat] = await Promise.all([page.context().waitForEvent("page"), link.tap()]);
  assert.equal(new URL(chat.url()).origin, "https://line.me");
  const copy = card.getByRole("button", { name: "คัดลอกข้อความถึง Mali" }), size = (await copy.boundingBox())!;
  assert.ok(size.width >= 44 && size.width < 60 && size.height >= 44, "a small button beside it");
  await page.evaluate(() => { document.execCommand = () => false; });
  await copy.tap();
  await card.locator(".said .no").waitFor();
  assert.equal(await card.locator(".msg").isVisible(), true);
  assert.equal(await page.evaluate(() => getSelection()!.toString().replace(/\r/g, "")), SAY);
  assert.deepEqual(errors, []);
});

for (const [colorScheme, device] of LOOKS) test(`what is left is accessible and plain (${device === phone ? "phone" : "computer"}, ${colorScheme})`, async () => {
  const ready = { ...TASKS, items: TASKS.items.map(item => "gate" in item ? { ...item, stop: "One total is wrong", back: "Close the menu" } : item.id === "first" ? item : { ...item, done: true }) };
  for (const [name, part] of [["tasks", TASKS], ["tasks-ready", ready]] as const) {
    await publish(name, [part]);
    const { page, errors } = await open("chromium", name, { ...device, colorScheme, reducedMotion: "reduce" });
    await page.evaluate(() => document.querySelectorAll("details").forEach(item => { item.open = true; }));
    await expectAccessible(page, `${name} ${colorScheme}`);
    await expectPlain(page, `${name} ${colorScheme}`);
    assert.ok(await fits(page));
    await page.setViewportSize({ width: 360, height: 740 });
    assert.ok(await fits(page), "nothing is wider than a small phone");
    assert.deepEqual(errors, []);
  }
});

test("what is left is complete without a script and on paper", async () => {
  await publish("tasks", [TASKS]);
  const still = (await open("chromium", "tasks", { ...computer, javaScriptEnabled: false })).page;
  assert.equal(await still.locator(".copy:visible").count(), 0);
  await still.getByText("เสร็จแล้ว 2 งาน").click();
  assert.equal(await still.getByText("Release it").isVisible(), true);
  const { page } = await open("chromium", "tasks", phone);
  await page.evaluate(() => dispatchEvent(new Event("beforeprint")));
  await page.emulateMedia({ media: "print" });
  assert.equal(await page.locator(".send:visible,.copy:visible").count(), 0);
  assert.equal(await page.locator(".msg:visible").count(), 2);
  assert.equal(await page.getByText("Release it").isVisible(), true);
});
