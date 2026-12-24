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
  // WebKit keeps the scroll of the phone for a while, also when nothing is left to scroll.
  await frame.locator("body").evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => { scrollTo(0, 0); requestAnimationFrame(done); }))));
  const first = await place("Paid in one way");
  await ask("No answer from the bank").tap();
  const beside = (await answer.boundingBox())!, last = await place("Zero baht");
  assert.ok(beside.x > first.x + first.width && Math.abs(beside.y - first.y) < 2, `beside the list: ${JSON.stringify([first, beside, await place("Paid in one way")])}`);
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

const shown = (frame: Page | FrameLocator) => frame.locator(".sheet .app:visible").evaluateAll(apps => apps.map(app => (app as HTMLElement).dataset.app));

for (const engine of engines) test(`a message is shared from one button and copied whole (${engine})`, async () => {
  await publish("tasks", [TASKS]);
  const { page, errors } = await open(engine, "tasks", computer, true), frame = page.frameLocator("iframe"), sheet = frame.getByRole("dialog", { name: "ข้อความถึง Mali" });
  assert.match(await frame.locator(".how").innerText(), /ยังไม่พร้อม\s*เหลือ 3 งาน กับ 2 คำตอบ/);
  assert.equal(await frame.locator(".msg:visible").count(), 0, "the words stay away until somebody wants them");
  const share = frame.getByRole("button", { name: "แชร์ข้อความถึง Mali" }).first();
  await share.focus();
  await page.keyboard.press("Enter");
  await sheet.waitFor();
  assert.equal(await sheet.locator(".msg").innerText(), SAY);
  assert.equal(await sheet.evaluate(sheet => sheet === document.activeElement), true, "no app looks chosen");
  // Safari opens no other app from inside the locked frame, unless the link asks for a new window.
  assert.deepEqual(await sheet.locator("a").evaluateAll(links => links.map(link => (link as HTMLAnchorElement).target)), ["_blank", "_blank", "_blank"]);
  const apps = await shown(frame);
  assert.deepEqual(apps.filter(app => app !== "more"), ["whatsapp", "email", "copy"], "LINE's address does not work on a computer");
  const [whatsapp, email] = await Promise.all(["whatsapp", "email"].map(app => sheet.locator(`[data-app=${app}]`).getAttribute("href")));
  assert.equal(new URL(whatsapp!).searchParams.get("text"), SAY);
  assert.equal(decodeURIComponent(email!), `mailto:?body=${SAY.replace(/\n/g, "\r\n")}`);
  await sheet.getByRole("button", { name: "คัดลอก" }).click();
  await sheet.locator(".said .yes").waitFor();
  // Escape and a press beside it close it, and the button has the focus again.
  await page.keyboard.press("Escape");
  await sheet.waitFor({ state: "hidden" });
  if (engine !== "webkit") assert.equal(await share.evaluate(button => button === document.activeElement), true);
  await share.click();
  assert.equal(await sheet.locator(".said .yes").isVisible(), false, "what was copied before says nothing about now");
  const box = (await sheet.boundingBox())!;
  await page.mouse.click(box.x + 4, box.y + 4);
  assert.equal(await sheet.isVisible(), true, "its own edge does not close it");
  await page.mouse.click(5, 5);
  await sheet.waitFor({ state: "hidden" });
  // Another task has another message.
  await frame.getByRole("button", { name: "แชร์ข้อความถึง Mali" }).nth(1).click();
  assert.equal(await sheet.locator(".msg").innerText(), "Who types them in?");
  await sheet.getByRole("button", { name: "ปิด" }).click();
  // Pasted somewhere else it is still the same text.
  await page.evaluate(() => { const box = document.createElement("textarea"); box.id = "paste"; document.body.prepend(box); box.focus(); });
  await page.locator("#paste").click();
  await page.keyboard.press("ControlOrMeta+v");
  await page.waitForFunction(() => (document.getElementById("paste") as HTMLTextAreaElement).value);
  assert.equal(await page.locator("#paste").inputValue(), SAY);
  assert.deepEqual(errors, []);
});

test("a phone also offers LINE and its own menu, and a refused copy selects the message", async () => {
  await publish("tasks", [TASKS]);
  const { page, errors } = await open("chromium", "tasks", { ...phone, hasTouch: true, isMobile: true, reducedMotion: "reduce" });
  // This browser has no menu of its own to share with. As text, because the test runner adds names to functions.
  await page.addInitScript({ content: `navigator.canShare = data => data.text.includes("เจ้าของร้าน"); navigator.share = data => { sharedData = data; return Promise.reject(new DOMException("", window.refuse ?? "AbortError")); };` });
  await page.reload();
  const button = page.getByRole("button", { name: "แชร์ข้อความถึง Mali" }).first(), sheet = page.getByRole("dialog"), app = (name: string) => sheet.locator(`[data-app=${name}]`);
  await button.tap();
  assert.deepEqual(await shown(page), ["line", "whatsapp", "email", "copy", "more"]);
  for (const item of await sheet.locator(".app,.sq").all()) { const { width, height } = (await item.boundingBox())!; assert.ok(width >= 44 && height >= 44, "large enough for a finger"); }
  const box = (await sheet.boundingBox())!;
  assert.ok(Math.abs(box.y + box.height - phone.viewport.height) < 2 && Math.abs(box.width - phone.viewport.width) < 2, "from the bottom, as wide as the phone");
  assert.equal(new URL((await app("line").getAttribute("href"))!).searchParams.get("text"), SAY);
  await page.context().route("https://line.me/**", route => route.fulfill({ body: "LINE" }));
  const [chat] = await Promise.all([page.context().waitForEvent("page"), app("line").tap()]);
  assert.equal(new URL(chat.url()).origin, "https://line.me");
  await app("more").tap();
  assert.deepEqual(await page.evaluate(() => (window as { sharedData?: ShareData }).sharedData), { text: SAY });
  assert.equal(await sheet.locator(".said .no").isVisible(), false, "somebody who changes their mind did nothing wrong");
  const selected = () => page.evaluate(() => getSelection()!.toString().replace(/\r/g, ""));
  await page.evaluate(() => { Object.assign(window, { refuse: "NotAllowedError" }); });
  await app("more").tap();
  await sheet.locator(".said .no").waitFor();
  assert.equal(await selected(), SAY);
  await page.evaluate(() => { getSelection()!.removeAllRanges(); document.execCommand = () => false; });
  await app("copy").tap();
  await sheet.locator(".said .no").waitFor();
  assert.equal(await selected(), SAY);
  await page.evaluate(() => { getSelection()!.removeAllRanges(); document.execCommand = () => { throw new DOMException("", "NotAllowedError"); }; });
  await app("copy").tap();
  assert.equal(await selected(), SAY);
  assert.equal(await sheet.locator("textarea").count(), 0);
  await sheet.locator(".sq").tap();
  await page.locator(".share").nth(1).tap();
  assert.equal(await app("more").isVisible(), false, "the device cannot share this message");
  assert.deepEqual(errors, []);
});

for (const [colorScheme, device] of LOOKS) test(`the share sheet is accessible and fits (${device === phone ? "phone" : "computer"}, ${colorScheme})`, async () => {
  const long = { ...TASKS, items: [{ id: "a", title: "Ask", who: ["Mali"], doneWhen: "We know", say: { to: "Mali", text: "ข้อความยาวมาก ".repeat(28).trim() } }, { id: "b", title: "Then", after: ["a"] }] };
  await publish("tasks-long", [long]);
  const { page, errors } = await open("chromium", "tasks-long", { ...device, colorScheme, reducedMotion: "reduce" });
  await page.locator(".share").click();
  await expectAccessible(page, `share ${colorScheme}`);
  await expectPlain(page, `share ${colorScheme}`);
  // The smallest phone, also on its side: everything can be reached.
  for (const viewport of [{ width: 320, height: 568 }, { width: 568, height: 320 }]) {
    await page.setViewportSize(viewport);
    assert.ok(await fits(page));
    await page.locator("[data-app=copy]").scrollIntoViewIfNeeded();
    assert.equal(await page.locator("[data-app=copy]").evaluate(app => { const box = app.getBoundingClientRect(); return box.top >= 0 && box.bottom <= innerHeight && app.contains(document.elementFromPoint(box.x + box.width / 2, box.y + 20)); }), true);
  }
  assert.deepEqual(errors, []);
});

for (const [colorScheme, device] of LOOKS) test(`what is left is accessible and plain (${device === phone ? "phone" : "computer"}, ${colorScheme})`, async () => {
  const ready = { ...TASKS, items: TASKS.items.map(item => "gate" in item ? { ...item, stop: "One total is wrong", back: "Close the menu" } : item.id === "first" ? item : { ...item, done: true, sub: item.sub?.map(sub => sub.of ? { ...sub, done: sub.of } : sub) }) };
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
  assert.equal(await still.locator(".share:visible,.sheet:visible").count(), 0);
  assert.equal(await still.locator(".msg:visible").count(), 2);
  await still.getByText("เสร็จแล้ว 2 งาน").click();
  assert.equal(await still.getByText("Release it").isVisible(), true);
  const { page } = await open("chromium", "tasks", phone);
  await page.evaluate(() => dispatchEvent(new Event("beforeprint")));
  await page.emulateMedia({ media: "print" });
  assert.equal(await page.locator(".share:visible,.sheet:visible").count(), 0);
  assert.equal(await page.locator(".msg:visible").count(), 2);
  assert.equal(await page.getByText("Release it").isVisible(), true);
});

const seen = (picture: string, spot: number[], shows: string) => ({ picture, spot, shows });
const PAIRS = { type: "pairs", heading: "Two sides", sides: ["Shop", "Books"], cases: [
  { name: "Paid", tested: true, result: "One receipt is one document", sent: "Items, price", kept: "Names", facts: [
    { label: "Number", here: seen("pay.avif", [10, 30, 50, 8], "RCT-1"), there: seen("before.avif", [60, 20, 20, 10], "RCT-1") },
    { label: "Total", here: seen("pay.avif", [20, 60, 30, 6], "60.00"), there: seen("before.avif", [10, 70, 20, 10], "61.00") }] },
  { name: "Held back", tested: false, result: "Nothing gets lost", facts: [{ label: "Before", here: seen("settings.avif", [10, 30, 50, 8], "Held"), there: { none: "No document yet" } }] },
] };
/** How far the mark is from the place it should show, in points of the picture as it stands on the screen. */
const markAway = (stage: ReturnType<Page["locator"]>, spot: number[]) => stage.evaluate((stage, [left, top, width, height]) => {
  const image = stage.querySelector(".lay.on")!.getBoundingClientRect(), ring = stage.querySelector(".ring")!.getBoundingClientRect();
  return Math.max(Math.abs((ring.left + ring.right) / 2 - image.left - (left + width / 2) / 100 * image.width), Math.abs((ring.top + ring.bottom) / 2 - image.top - (top + height / 2) / 100 * image.height));
}, spot);

for (const engine of engines) test(`one fact stands on both sides (${engine})`, async () => {
  await publish("pairs", [PAIRS]);
  for (const device of [phone, computer]) {
    const { page, errors } = await open(engine, "pairs", { ...device, reducedMotion: "reduce" }, true), frame = page.frameLocator("iframe"), stages = frame.locator(".duo .stage"), sign = frame.locator(".case.now .fact.now > .eq");
    for (const [index, fact] of PAIRS.cases[0].facts.entries()) {
      await frame.getByRole("button", { name: fact.label }).click();
      for (const [side, place] of [fact.here, fact.there].entries()) {
        const stage = stages.nth(side);
        await stage.locator(".lay.on img").evaluate(image => (image as HTMLImageElement).decode());
        // The mark follows its picture, on a busy computer a moment later.
        let away = Infinity;
        for (let tries = 0; tries < 50 && away >= 3; tries++) { if (tries) await page.waitForTimeout(100); away = await markAway(stage, (place as { spot: number[] }).spot); }
        assert.ok(away < 3, `${fact.label}, side ${side + 1}: ${away} points away`);
      }
      assert.match(await sign.innerText(), index ? /≠\s*Different/ : /=\s*The same/);
      // The sign stands between the pictures and covers neither.
      const [a, b, s] = await Promise.all([stages.nth(0), stages.nth(1), sign].map(async item => (await item.boundingBox())!));
      if (device === phone) assert.ok(s.y >= a.y + a.height && s.y + s.height <= b.y, "between them, from top to bottom");
      else assert.ok(s.x >= a.x + a.width && s.x + s.width <= b.x && Math.abs(a.y - b.y) < 1, "between them, side by side");
    }
    // The number that differs can be seen on the case and on the fact before anybody opens them.
    assert.match(await frame.getByRole("button", { name: "Paid" }).innerText(), /≠/);
    await frame.getByRole("button", { name: "Held back" }).click();
    assert.equal(await frame.getByText("No document yet").isVisible(), true);
    assert.equal(await stages.nth(1).isVisible(), false);
    assert.equal(await stages.nth(0).isVisible(), true);
    // Back to the fact that was open, and the whole screen of one side only.
    await frame.getByRole("button", { name: "Paid" }).click();
    assert.equal(await frame.getByRole("button", { name: "Total" }).getAttribute("aria-pressed"), "true");
    await frame.getByRole("button", { name: "Books: Whole screen" }).click();
    assert.deepEqual(await stages.locator(".ring").evaluateAll(rings => rings.map(ring => (ring as HTMLElement).style.opacity)), ["1", "0"]);
    assert.deepEqual(errors, []);
  }
});

for (const [colorScheme, device] of LOOKS) test(`two sides are accessible and plain (${device === phone ? "phone" : "computer"}, ${colorScheme})`, async () => {
  await publish("pairs", [PAIRS]);
  const { page, errors } = await open("chromium", "pairs", { ...device, colorScheme, reducedMotion: "reduce" });
  for (const { name, facts } of PAIRS.cases) {
    await page.getByRole("button", { name }).click();
    for (const { label } of facts) {
      if (facts.length > 1) await page.getByRole("button", { name: label }).click();
      await expectAccessible(page, `${name}, ${label}, ${colorScheme}`);
      await expectPlain(page, `${name}, ${label}, ${colorScheme}`);
      assert.ok(await fits(page));
    }
  }
  await page.setViewportSize({ width: 360, height: 740 });
  assert.ok(await fits(page));
  assert.deepEqual(errors, []);
});

test("a picture that does not load can be tried again, on its own side", async () => {
  await publish("pairs-retry", [PAIRS]);
  const context = (await open("chromium", "help", phone)).page.context(), page = await context.newPage();
  const file = (await samplePictures).find(picture => picture.name === "before.avif")!.file;
  let broken = true;
  await page.route(`**/${file}`, route => broken ? route.abort() : route.continue());
  await page.goto((await context.pages()[0].evaluate(() => location.href)).replace("/help/", "/pairs-retry/"));
  const retry = page.locator(".duo .retry:visible");
  await retry.waitFor();
  assert.equal(await retry.count(), 1);
  broken = false;
  await retry.click();
  await page.locator(".duo .at").nth(1).locator(".lay.on:not(.failed) img").evaluate(image => (image as HTMLImageElement).decode());
  assert.equal(await retry.count(), 0);
});

test("every fact is there to read without a script and on paper", async () => {
  await publish("pairs", [PAIRS]);
  const still = (await open("chromium", "pairs", { ...computer, javaScriptEnabled: false })).page, { page } = await open("chromium", "pairs", phone);
  await page.evaluate(() => dispatchEvent(new Event("beforeprint")));
  await page.emulateMedia({ media: "print" });
  for (const reader of [still, page]) {
    assert.equal(await reader.locator(".fact:visible").count(), 3);
    assert.equal(await reader.locator(".half .still:visible").count(), 5);
    assert.equal(await reader.locator(".cam:visible,.picks:visible,.facts:visible").count(), 0);
    for (const words of ["Paid", "Held back", "Number", "Total", "61.00", "No document yet", "Nothing gets lost"]) assert.equal(await reader.getByText(words, { exact: true }).last().isVisible(), true, words);
  }
});

const rows = (n: number, change: (index: number) => unknown[] | undefined = () => undefined) => Array.from({ length: n }, (_, index) => change(index) ?? [`INV-2601-AB01-${1000 + index}`, [1075500, null, "Transfer"], [1075500, `CA2026120${100 + index}`, "Savings"]]);
const matchOf = (list: unknown[]) => ({ type: "match", heading: "Does every amount agree?", sides: ["Shop", "Books"], here: { file: "a.csv", key: "No", amount: "Total", skip: { State: ["Cancelled"] } }, there: { file: "b.csv", key: "Ref", amount: "Total" },
  fix: { amount: "Open the document and correct it", missing: "Look in the list of what to do", twice: "Cancel one of them" }, read: { date: "2026-12-24", skipped: [1, 0], rows: list } });
const WRONG = matchOf(rows(80, index => index < 9 ? [`INV-2601-AB01-${index}`, [1250000 + index], [1205000, `CA20261209${index}`]] : index < 12 ? [`INV-2601-AB01-${index}`, [1190000], null] : index === 12 ? ["INV-2601-AB01-twice", [6000], [12000, "CA2026120999", null, 2]] : undefined));

for (const [colorScheme, device] of LOOKS) test(`every amount is accessible and plain (${device === phone ? "phone" : "computer"}, ${colorScheme})`, async () => {
  for (const [name, part] of [["match", matchOf(rows(7))], ["match-wrong", WRONG]] as const) {
    await publish(name, [flow, part]);
    const { page, errors } = await open("chromium", name, { ...device, colorScheme, reducedMotion: "reduce" });
    await page.evaluate(() => document.querySelectorAll("details").forEach(item => { item.open = true; }));
    await expectAccessible(page, `${name} ${colorScheme}`);
    await expectPlain(page, `${name} ${colorScheme}`);
    assert.ok(await fits(page));
    await page.setViewportSize({ width: 360, height: 740 });
    await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth);
    // A number and its amount stay on one line.
    assert.deepEqual(await page.locator(".row").evaluateAll(items => items.filter(item => item.getBoundingClientRect().height > 30).map(item => item.textContent)), []);
    assert.deepEqual(errors, []);
  }
});

test("good rows fold, wrong ones stay open, and paper shows all of them", async () => {
  await publish("match-wrong", [flow, WRONG]);
  const { page } = await open("chromium", "match-wrong", { ...phone, javaScriptEnabled: false });
  assert.match(await page.locator(".score").innerText(), /67\/80/);
  assert.equal(await page.locator(".wrongs li:visible").count(), 10);
  assert.match(await page.locator(".wrongs li").first().innerText(), /2 times in Books · Cancel one of them/);
  assert.equal(await page.locator(".goods li:visible").count(), 0);
  await page.getByText("See 3 more").click();
  await page.getByText("See 67 that match").click();
  assert.equal(await page.locator(".wrongs li:visible").count(), 13);
  assert.equal(await page.locator(".goods li:visible").count(), 67);
  assert.equal(await page.getByText("Not counted: Shop 1 row (Cancelled)").isVisible(), true);
  const paper = (await open("chromium", "match-wrong", computer)).page;
  await paper.emulateMedia({ media: "print" });
  assert.equal(await paper.locator(".goods li:visible,.wrongs li:visible").count(), 80);
});
