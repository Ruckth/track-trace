// Plans as a reader gets them: the live design plays in locked frames, in every
// engine a phone may have. Each control moves in its own way, a person can do
// it too, and what they choose changes the design, the diagram and the price.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test as nodeTest } from "node:test";
import type { Frame, FrameLocator, Page } from "playwright";
import sharp from "sharp";
import { capture } from "../../scripts/browser-evidence";
import { playDesign } from "../../scripts/pages/play-design";
import type { PageShow } from "../../shared/page-messages";
import { parsePage, problemLines } from "../../shared/page-templates/parse";
import { renderPage } from "../../shared/page-templates/render";
import type { TemplatePage } from "../../shared/page-templates/types";
import { expectAccessible } from "./a11y";
import { browser, computer, documents, engines, files, open, phone } from "./drawn-pages";
import { expectPlain } from "./plain";

const test = (name: string, run: () => Promise<void>) => nodeTest(`plan page: ${name}`, () => capture("page-plans", name, run));
const fixtures = new URL("../fixtures/page-plans/", import.meta.url);

/** The pictures of the samples are plain colours. Nothing here looks at a photo. */
const picture = sharp({ create: { width: 320, height: 240, channels: 3, background: "#c9a2b4" } }).png().toBuffer();
type Sample = { page: TemplatePage; html: string; pictures: { file: string; type: string; bytes: Uint8Array }[] };
async function draw(name: string, content: unknown, code: string, file = "design.html"): Promise<Sample> {
  const names = [...new Set([...code.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g)].map(match => match[1]))], bytes = await picture;
  const parsed = parsePage(content, Object.fromEntries(names.map(item => [item, { width: 320, height: 240 }])), { designs: { [file]: code } });
  assert.deepEqual(problemLines(parsed.problems), []);
  for (const item of names) files.set(item, { type: "image/png", bytes });
  const html = renderPage(parsed.page!, Object.fromEntries(names.map(item => [item, { src: item, width: 320, height: 240 }])));
  documents.set(name, html);
  return { page: parsed.page!, html, pictures: names.map(item => ({ file: item, type: "image/png", bytes })) };
}
const sample = async (name: "booking" | "ticket") => draw(name, await readFile(new URL(`${name}.json`, fixtures), "utf8"), await readFile(new URL(`${name}.html`, fixtures), "utf8"), `${name}.html`);

/** One phone screen with every kind of control. The button stands below what the phone shows. */
const THAI = "น้ำแข็งใส่ชา";
const EVERY_KIND = `<style>.long{height:700px;background:linear-gradient(#fff,#e6eefb)}.tabs{position:relative;display:flex}.tabs button{flex:1;padding:12px}.tabs .hl{--w:50%;--g:0px;background:var(--s)}.sw{width:52px;height:30px;border-radius:15px;background:#777}.sw[aria-checked=true]{background:var(--p)}input{width:100%;font-size:17px;padding:10px;border:1px solid #777}</style>
<script>
const START={on:false,tab:"a",text:"",sent:0};
const ACT={on:()=>share({on:!state.on}),tab:tab=>share({tab}),text:text=>share({text}),send:()=>share({at:"done",sent:state.sent+1})};
function draw(){put(state.at==="done"?'<div class="ph" data-s="done"><h1>Sent '+state.sent+'</h1><p id="said">'+state.text+'</p></div>'
:'<div class="ph" data-s="form" style="height:100%;overflow:auto">'+bar()+'<button class="sw" role="switch" aria-label="Ice" aria-checked="'+state.on+'" data-a="on"></button><div class="tabs"><i class="hl" style="--at:'+(state.tab==="b"?1:0)+'"></i><button aria-pressed="'+(state.tab==="a")+'" data-a="tab:a">Hot</button><button aria-pressed="'+(state.tab==="b")+'" data-a="tab:b">Cold</button></div><input aria-label="Name" data-a="text" data-fill="${THAI}" value="'+state.text+'"><div class="long"></div><button class="btn" data-a="send" data-busy="Sending">Send</button></div>')}
</script>`;
const everyKind = (steps: string[] = ["on", "tab:b", "text", "send"]) => draw(`kinds-${steps.length}`, { template: "plan", version: 1, title: "Every kind", summary: "One of each.", date: "2026-12-24", parts: [
  { type: "design", file: "design.html", screens: { form: { on: "phone", name: "Order", note: "All of it.", do: steps }, done: { on: "phone", name: "Done", note: "It is sent." } }, routes: [{ name: "Order", path: ["form", "done"] }] },
] }, EVERY_KIND);

const play = (frame: FrameLocator | Page) => frame.locator(".live .ctl button").nth(1), next = (frame: FrameLocator | Page) => frame.locator(".live .ctl button").nth(2);
const step = (frame: FrameLocator | Page) => frame.locator(".dcap .n");
const at = (frame: FrameLocator | Page, count: string) => step(frame).filter({ hasText: new RegExp(`^${count}`) }).waitFor();
/** A frame that is scrolled away draws nothing new, so it is asked by the clock and not once per drawing. */
const ELSEWHERE = { polling: 100 };
/** The design inside the page. */
const inside = async (frame: FrameLocator | Page, device: "ph" | "pc" = "ph"): Promise<Frame> => {
  const design = await (await frame.locator(`.dev.${device} iframe`).elementHandle())!.contentFrame();
  await design!.waitForFunction(() => !!document.querySelector("#app>*"), undefined, ELSEWHERE);
  // The start script of a context does not reach these frames in every engine.
  await design!.evaluate("globalThis.__name = fn => fn");
  return design!;
};
const start = async (page: FrameLocator | Page) => page.locator(".live").evaluate(live => live.scrollIntoView({ block: "start" }));

for (const engine of engines) for (const name of ["booking", "ticket"] as const) test(`every way and every choice of the ${name} design (${engine})`, async () => {
  const { page, html, pictures } = await sample(name), played = await playDesign(await browser(engine), html, pictures, page);
  assert.deepEqual([played.problems, played.warnings], [[], []]);
  // Every screen, and nothing that is only a blank picture.
  const design = page.parts.find(part => part.type === "design")!;
  assert.deepEqual([...new Set(played.shots.map(shot => shot.screen))].sort(), Object.keys(design.screens).sort());
  for (const shot of played.shots) assert.ok((await sharp(shot.picture).stats()).entropy > 0.5, shot.screen);
});

/** What happens in the design while it plays, seen from inside. */
type Seen = { typed: string[]; hands: { on: string; hit: boolean; tiny: boolean }[]; drag: boolean; caret: boolean; highlight: number; same: boolean; focus: boolean; scrolls: number[] };
const watch = (design: Frame) => design.evaluate(() => {
  const seen: Seen = { typed: [], hands: [], drag: false, caret: false, highlight: 0, same: false, focus: false, scrolls: [] }, places = new Set<string>();
  const first = document.querySelector("[role=switch]")!, field = document.querySelector("input")!;
  let down = false;
  Object.assign(window, { seen });
  const look = () => {
    const hand = document.querySelector(".fg"), pressed = document.querySelector<HTMLElement>(".press"), area = document.querySelector(".ph");
    if (hand?.matches(".drag")) seen.drag = true;
    if (document.querySelector(".caret")) seen.caret = true;
    if (field.isConnected && field.value && seen.typed.at(-1) !== field.value) seen.typed.push(field.value);
    if (field.isConnected) { const mark = document.querySelector(".hl"); if (mark) places.add(String(Math.round(mark.getBoundingClientRect().left))); seen.highlight = places.size; }
    if (field === document.activeElement) seen.focus = true;
    if (first.getAttribute("aria-checked") === "true") seen.same = first.isConnected || seen.same;
    if (area && area.scrollTop && seen.scrolls.at(-1) !== area.scrollTop) seen.scrolls.push(area.scrollTop);
    const now = !!hand?.matches(".dn:not(.drag)") && !!pressed;
    if (now && !down) {
      const a = hand!.getBoundingClientRect(), b = pressed!.getBoundingClientRect(), x = a.left + a.width / 2, y = a.top + a.height / 2;
      seen.hands.push({ on: pressed!.dataset.a!, hit: x >= b.left - 1 && x <= b.right + 1 && y >= b.top - 1 && y <= b.bottom + 1, tiny: hand!.matches(".tiny") });
    }
    down = now;
    requestAnimationFrame(look);
  };
  look();
});

for (const engine of engines) test(`each control moves in its own way (${engine})`, async () => {
  await everyKind();
  const { page, errors } = await open(engine, "kinds-4", phone, true), frame = page.frameLocator("iframe");
  await at(frame, "1/2");
  const design = await inside(frame);
  await watch(design);
  await next(frame).click();
  await at(frame, "2/2");
  const seen = await design.evaluate(() => (window as unknown as { seen: Seen }).seen);
  // A switch and a choice are touched lightly; only the button gets a full press. A field has no hand at all.
  assert.deepEqual(seen.hands, [{ on: "on", hit: true, tiny: true }, { on: "tab:b", hit: true, tiny: true }, { on: "send", hit: true, tiny: false }]);
  assert.ok(seen.same, "the switch is still the same element, so its knob slides");
  assert.ok(seen.highlight > 2, `the highlight slides to the other choice (${seen.highlight} places)`);
  assert.ok(seen.drag && seen.scrolls.length > 5, "the finger pushes the page up, and it rolls");
  // Thai: a mark never stands alone, and each letter comes by itself.
  assert.ok(seen.caret);
  assert.equal(seen.typed.at(-1), THAI);
  assert.ok(seen.typed.length >= 6, seen.typed.join(" | "));
  for (const text of seen.typed) assert.ok(THAI.startsWith(text) && !/^\p{M}/u.test(THAI.slice(text.length)), text);
  assert.equal(seen.focus, false, "a design never takes the keyboard");
  assert.equal(await design.locator("#said").innerText(), THAI);
  assert.equal(await design.locator("h1").innerText(), "Sent 1");
  assert.deepEqual(errors, []);
});

for (const engine of engines) test(`a person can do it too (${engine})`, async () => {
  await everyKind();
  const { page, errors } = await open(engine, "kinds-4", { ...phone, hasTouch: true }, true), frame = page.frameLocator("iframe");
  await at(frame, "1/2");
  await start(frame);
  const words = play(frame).locator("span:not([hidden])").first();
  await frame.locator(".live.on").waitFor();
  const design = await inside(frame);
  // The first touch stops the player, and still counts.
  await design.locator('[data-a="tab:b"]').tap();
  await frame.locator(".live:not(.on)").waitFor();
  assert.match(await words.innerText(), /Play/);
  assert.equal(await design.locator('[data-a="tab:b"]').getAttribute("aria-pressed"), "true");
  const checked = await design.getByRole("switch").getAttribute("aria-checked");
  await design.getByRole("switch").tap();
  assert.equal(await design.getByRole("switch").getAttribute("aria-checked"), checked === "true" ? "false" : "true");
  await design.locator("input").fill("ฝน");
  // Two quick taps on a button that is busy send it once.
  const send = design.locator('[data-a="send"]');
  await send.scrollIntoViewIfNeeded();
  await send.evaluate(button => { (button as HTMLElement).click(); (button as HTMLElement).click(); });
  assert.deepEqual([await send.innerText(), await send.getAttribute("aria-busy")], ["Sending", "true"]);
  await at(frame, "2/2");
  assert.deepEqual([await design.locator("h1").innerText(), await design.locator("#said").innerText()], ["Sent 1", "ฝน"]);
  // Back is the same step as at first: nothing of the try is left.
  await frame.locator(".live .ctl button").first().click();
  await at(frame, "1/2");
  await design.waitForFunction(() => document.querySelector("input")?.value === "", undefined, ELSEWHERE);
  assert.equal(await design.getByRole("switch").getAttribute("aria-checked"), "false");
  assert.deepEqual(errors, []);
});

for (const engine of engines) test(`only its own frames are heard, and the design is locked in (${engine})`, async () => {
  await everyKind();
  const { page, errors } = await open(engine, "kinds-4", { ...phone, reducedMotion: "reduce" }, true), frame = page.frameLocator("iframe");
  await at(frame, "1/2");
  const design = await inside(frame), outer = page.frames()[1];
  const messages = [{ state: { at: "done" } }, { next: 1 }, { ready: 1 }, { touch: 1 }, null, "done", { state: "done" }];
  // From the app around the page, from the page itself and from another frame in it.
  await page.evaluate(list => { for (const message of list) frames[0].postMessage(message, "*"); }, messages);
  await outer.evaluate(async list => {
    for (const message of list) postMessage(message, "*");
    const other = document.createElement("iframe");
    other.setAttribute("sandbox", "allow-scripts");
    other.srcdoc = `<script>for (const message of ${JSON.stringify(list)}) parent.postMessage(message,"*")</script>`;
    document.body.append(other);
    await new Promise(done => other.addEventListener("load", done));
  }, messages);
  // The design hears nobody but the page.
  await page.evaluate(() => { frames[0].frames[0].postMessage({ state: { at: "done" } }, "*"); });
  await page.waitForTimeout(400);
  assert.match(await step(frame).innerText(), /^1\/2/);
  assert.equal(await design.locator("h1").count(), 0);

  const reach = await design.evaluate(async () => {
    const can = async (run: () => unknown) => { try { await run(); return true; } catch { return false; } };
    return { page: await can(() => parent.document.body.innerHTML), top: await can(() => top!.document.title), storage: await can(() => localStorage.length), cookie: await can(() => { document.cookie = "kept=1"; if (!document.cookie) throw new Error("not kept"); }), net: await can(() => fetch("https://example.com/", { mode: "no-cors" })), origin };
  });
  assert.deepEqual(reach, { page: false, top: false, storage: false, cookie: false, net: false, origin: "null" });
  // The refused request is the only thing in the console.
  assert.ok(errors.every(message => /example\.com|content.security|Refused|blocked|NetworkError|access control/i.test(message)), errors.join("\n"));
});

const count = (page: Page) => page.locator(".bigp").innerText();
async function price(page: Page, wanted: string) { await page.waitForFunction(text => document.querySelector(".bigp")!.textContent === text, wanted); assert.equal(await count(page), wanted); }

for (const engine of engines) test(`a choice changes the design, and the price counts again (${engine})`, async () => {
  await sample("booking");
  const { page, errors } = await open(engine, "booking", computer);
  await at(page, "1/6");
  const design = await inside(page), colour = () => design.evaluate(() => document.documentElement.style.getPropertyValue("--p"));
  const choose = (question: string, answer: string) => page.locator(`fieldset[data-question="${question}"] label`, { has: page.locator(`[value="${answer}"]`) }).click();
  const before = await colour();
  await choose("look", "leaf");
  await design.waitForFunction(old => document.documentElement.style.getPropertyValue("--p") !== old, before, ELSEWHERE);
  // The answer shows on the screen where one sees it best, without the step that is not needed any more.
  await choose("how", "qr");
  await at(page, "4/5");
  // The design sits in its own frame, which hears of the step a moment after the page.
  await design.locator("h1", { hasText: "Scan to pay" }).waitFor();
  assert.equal(await page.locator(".sits button:visible", { hasText: "Wrong slip" }).count(), 0);
  // Not sure is the recommended way again.
  await choose("how", "unsure");
  await at(page, "4/6");
  await page.locator(".sits button:visible", { hasText: "Wrong slip" }).waitFor();

  await price(page, "฿25,680");
  const row = (words: string) => page.locator("label.it", { hasText: words });
  await row("QR payment").click();
  await price(page, "฿38,520");
  assert.deepEqual(await page.locator(".pays b").allInnerTexts(), ["฿19,260", "฿19,260"]);
  await row("LINE reminder").click();
  await price(page, "฿32,100");
  const month = page.locator("[data-line=month]");
  assert.equal(await month.isVisible(), false);
  await row("Support").click();
  await month.waitFor();
  assert.match(await month.innerText(), /฿900/);
  assert.equal(await count(page), "฿32,100", "a monthly price is not part of the total");
  assert.deepEqual(errors, []);
});

/** Screens from the app with a script that changes them. Both ways are the same number of steps. */
const FROM_THE_APP = `<template data-screen="form"><div><h1>Order</h1><p id="fast">Today or tomorrow</p><p id="day" hidden>Pick a day</p><button data-a="send">Send</button></div></template><template data-screen="sent"><div><h1>Sent</h1></div></template>
<script>function draw(){if(state.at==="sent")show();else show("form",screen=>{screen.querySelector("#fast").hidden=state.answers.how==="day";screen.querySelector("#day").hidden=state.answers.how!=="day"})}</script>`;
const fromTheApp = () => draw("from-the-app", { template: "plan", version: 1, title: "A due date", summary: "Two ways.", date: "2026-12-24", parts: [
  { type: "design", file: "design.html", screens: { quick: { on: "phone", name: "Buttons", note: "One press.", do: ["send"], when: { how: "quick" } }, day: { on: "phone", name: "A day", note: "Any day.", do: ["send"], when: { how: "day" } }, sent: { on: "phone", name: "Sent", note: "It is sent." } }, routes: [{ name: "Order", path: ["quick", "day", "sent"] }] },
  { type: "decisions", questions: [{ id: "how", prompt: "How?", options: [{ id: "quick", label: "Buttons", recommended: true }, { id: "day", label: "A day" }] }] },
] }, FROM_THE_APP);

test("a screen of the app changes with a choice, and the picture of all screens shows both", async () => {
  const { page: plan, html, pictures } = await fromTheApp(), played = await playDesign(await browser("chromium"), html, pictures, plan);
  assert.deepEqual([played.problems, played.warnings], [[], []]);
  assert.deepEqual(played.shots.map(({ screen, choice }) => [screen, choice]), [["quick", undefined], ["sent", undefined], ["day", "day"]]);
  const { page, errors } = await open("chromium", "from-the-app", phone), design = await inside(page), caption = page.locator(".dcap .do");
  await page.locator('fieldset[data-question="how"] label', { has: page.locator('[value="day"]') }).click();
  await caption.filter({ hasText: "A day" }).waitFor();
  await design.waitForFunction(() => document.querySelector<HTMLElement>("#day")?.hidden === false, undefined, ELSEWHERE);
  assert.equal(await design.locator("#fast").isVisible(), false);
  // The last press of a step leads on, with a script too.
  await start(page);
  await design.locator('[data-a="send"]').click();
  await caption.filter({ hasText: "Sent" }).waitFor();
  assert.deepEqual(errors, []);
});

/** The app asks: it says what is chosen, and the page shows it. */
const tell = (page: Page, show: Omit<PageShow, "page">) => page.locator("iframe").first().evaluate((frame: HTMLIFrameElement, message) => frame.contentWindow!.postMessage(message, "*"), { page: 1, ...show });
const shots = process.env.PLAN_SHOTS;
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };
for (const engine of engines) test(`the app asks, and the page shows what is chosen (${engine})`, async () => {
  await sample("booking");
  const { page, errors } = await open(engine, "booking", phone, true), shown = page.frameLocator("iframe");
  await page.waitForFunction(() => (window as unknown as { said: { ready?: boolean }[] }).said.some(message => message?.ready));
  const design = shown.locator(".dev.ph iframe").contentFrame(), price = () => shown.locator(".bigp").textContent();
  await shown.locator("[data-part=decisions]").waitFor();
  const usual = await price();

  // Only what the app says counts, and only once the app has spoken.
  await tell(page, { answers: { how: "transfer" }, look: "how" });
  await shown.locator("[data-part=decisions]").waitFor({ state: "hidden" });
  await design.getByText("Pay the deposit").waitFor();
  await tell(page, { answers: { how: "qr" }, look: "how" });
  await design.getByText("Scan to pay").waitFor();
  await tell(page, { answers: { how: "qr" }, look: "extras", extras: ["qr"] });
  await shown.locator(".it[data-id=qr]:not(.off)").waitFor();
  await shown.locator(".it[data-id=line].off").waitFor();
  await shown.locator(".bigp", { hasText: "฿32,100" }).waitFor();
  assert.deepEqual(await shown.locator(".it input").evaluateAll(inputs => inputs.map(input => (input as HTMLInputElement).disabled)), [true, true, true]);
  // Taken back, or "Not sure": the plan as it was proposed.
  await tell(page, { answers: {}, look: "how" });
  await design.getByText("Scan to pay").waitFor({ state: "hidden" });
  await shown.locator(".bigp", { hasText: usual! }).waitFor();

  // Above a question on a phone: the design alone, all of it, and nothing to scroll.
  await page.setViewportSize({ width: 390, height: 371 });
  const inView = (selector: string) => shown.locator(selector).evaluateAll(items => items.filter(item => item.checkVisibility()).map(item => { const { left, top, right, bottom } = item.getBoundingClientRect(); return left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight; }));
  await tell(page, { answers: { how: "qr" }, look: "how", small: true });
  for (const [question, screen] of [["how", "ph"], ["computer", "pc"]] as const) {
    if (screen === "pc") await shown.locator(".other").click();
    await shown.locator(`.dev.${screen}.turn:not(.away)`).waitFor();
    await page.waitForTimeout(700);
    assert.deepEqual([await inView(".dev:not(.away)"), await inView(".lead2")], [[true], [true]], question);
    assert.equal(await shown.locator("h1, .strip, .sits, [data-part=money]").filter({ visible: true }).count(), 0);
    await shot(page, `small-${question}-${engine}`);
  }
  await tell(page, { answers: {}, look: "extras", extras: ["care"], small: true });
  await shown.locator("[data-part=money] .bigp").waitFor();
  assert.equal(await shown.locator(".live").isVisible(), false);
  assert.deepEqual(await inView(".bigp"), [true]);
  await shot(page, `small-price-${engine}`);
  // The whole page again, as large as before.
  await page.setViewportSize(phone.viewport);
  await tell(page, { answers: {} });
  await shown.locator("h1").waitFor();
  await page.waitForTimeout(700);
  assert.ok(await shown.locator(".dwrap").evaluate(box => box.getBoundingClientRect().width === innerWidth && box.querySelector(".dev:not(.away)")!.getBoundingClientRect().height > 420));
  assert.deepEqual(errors, []);
});

for (const engine of engines) test(`what moves, how it works and the build order (${engine})`, async () => {
  await draw("parts", { template: "plan", version: 1, title: "Combine", summary: "Two into one.", date: "2026-12-24", parts: [
    { type: "decisions", questions: [{ id: "how", prompt: "How?", options: [{ id: "a", label: "By hand", recommended: true }, { id: "b", label: "By itself" }] }] },
    { type: "merge", from: { name: "Copy" }, to: { name: "Original" }, has: ["Photo"], items: ["Reply", "Slip"], after: { from: { name: "Empty copy" } }, rules: [{ do: "stays", what: "Notes" }] },
    { type: "flow", lanes: ["Customer", "Shop"], nodes: [{ id: "a", lane: 0, icon: "send", label: "Sends", note: "By phone." }, { id: "b", lane: 1, icon: "search-check", label: "Checks", note: "In the app." }, { id: "c", lane: 0, icon: "circle-check", label: "Gets it", note: "At once." }],
      routes: [{ label: "Right", path: ["a", "b", "c"] }, { label: "Wrong", path: ["a", "b", "a", "b", "c"], back: "They ask again." }, { label: "Robot", when: { how: "b" }, path: ["a", "c"] }] },
    { type: "stages", items: [{ icon: "settings", title: "First", get: "Set it up.", done: "It is set." }, { icon: "store", title: "Then", get: "Use it.", done: "It works." }] },
    { type: "money", vat: 0, items: [{ id: "x", icon: "circle", label: "Work", price: 999, fixed: true }, { id: "y", icon: "circle", label: "Robot", price: 500, when: { how: "b" } }], pay: [{ share: 33, label: "One" }, { share: 67, label: "Two" }] },
  ] }, "");
  const { page, errors } = await open(engine, "parts", { ...phone, reducedMotion: "reduce" });
  const lists = async () => [await page.locator(".side1.from li").allInnerTexts(), await page.locator(".side1.to li").allInnerTexts()], height = () => page.locator(".mvs").evaluate(box => (box as HTMLElement).offsetHeight);
  const buttons = (name: string) => page.locator(".seg button:visible", { hasText: name });
  await buttons("Before").click();
  assert.deepEqual(await lists(), [["Reply", "Slip"], ["Photo"]]);
  const high = await height();
  await buttons("After").click();
  assert.deepEqual(await lists(), [[], ["Photo", "Reply", "Slip"]]);
  assert.equal(await height(), high, "nothing below it jumps");
  assert.match(await page.locator(".side1.from").innerText(), /Empty copy/);
  await expectPlain(page, "Combine");

  const caption = page.locator(".say2"), here = page.locator(".nd[aria-current]");
  await buttons("Wrong").click();
  assert.match(await caption.innerText(), /^Gets it/, "without motion it shows the end at once");
  await page.locator(".nd", { hasText: "Checks" }).click();
  assert.deepEqual([await here.innerText(), await caption.innerText()], ["Checks", "Checks In the app."]);
  assert.equal(await buttons("Robot").count(), 0);
  const choose = (answer: string) => page.locator("label.tile", { has: page.locator(`[value="${answer}"]`) }).click();
  await choose("b");
  await buttons("Robot").click();
  assert.equal(await page.locator(".nd", { hasText: "Checks" }).isDisabled(), true, "not a part of this way");
  await price(page, "฿1,499");
  assert.deepEqual(await page.locator(".pays b").allInnerTexts(), ["฿494.67", "฿1,004.33"]);
  await choose("a");
  assert.equal(await page.locator(".seg button[aria-pressed=true]:visible", { hasText: "Right" }).count(), 1, "back to the normal way");
  await price(page, "฿999");

  const now = page.locator(".gets>.now:visible");
  assert.match(await now.innerText(), /Set it up\./);
  await page.locator(".stp").nth(1).focus();
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => /Use it\.[\s\S]*It works\./.test(document.querySelector<HTMLElement>(".gets>.now")!.innerText));
  assert.deepEqual(errors, []);
});

for (const engine of engines) test(`loaded ahead, out of sight, nothing starts and nothing breaks (${engine})`, async () => {
  await sample("booking");
  const { page, errors } = await open(engine, "booking", phone, true);
  // The app loads a page before it is opened, in a frame that is not on the screen.
  await page.evaluate(() => { const ahead = document.createElement("iframe"); ahead.style.display = "none"; ahead.setAttribute("sandbox", "allow-scripts"); ahead.src = document.querySelector("iframe")!.src; ahead.id = "ahead"; document.body.append(ahead); });
  await page.waitForTimeout(3000);
  const ahead = page.frameLocator("#ahead");
  assert.equal(await ahead.locator(".nd.past").count(), 0);
  assert.match((await ahead.locator(".dcap .n").textContent())!, /^1\/6/);
  assert.deepEqual(errors, []);
});

test("the dot walks the way back, and scrolling away holds the player", async () => {
  await sample("booking");
  const { page, errors } = await open("chromium", "booking", { viewport: { width: 390, height: 700 } });
  await at(page, "1/6");
  // Below the first screen nothing has started yet.
  const live = page.locator(".live"), playing = () => live.evaluate(element => element.classList.contains("on"));
  await start(page);
  await page.locator(".live.on").waitFor();
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await page.locator(".live:not(.on)").waitFor();
  const kept = await step(page).innerText();
  await page.waitForTimeout(600);
  assert.equal(await step(page).innerText(), kept);
  await start(page);
  await page.locator(".live.on").waitFor();
  await play(page).click();
  assert.equal(await playing(), false);
  // Pause by hand stays, also after scrolling.
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  await start(page);
  await page.waitForTimeout(400);
  assert.equal(await playing(), false);

  await page.locator(".flow").scrollIntoViewIfNeeded();
  await page.locator(".seg button", { hasText: "Slip is wrong" }).click();
  await page.locator("circle.bad").waitFor();
  await page.waitForFunction(() => /asks for a new slip/.test(document.querySelector(".say2")!.textContent!));
  assert.deepEqual(errors, []);
});

for (const [device, options] of [["phone", phone], ["computer", computer]] as const) for (const colorScheme of ["light", "dark"] as const) test(`accessible, inside the screen and complete on paper (${device}, ${colorScheme})`, async () => {
  await sample("booking");
  const { page, errors } = await open("chromium", "booking", { ...options, colorScheme, reducedMotion: "reduce" });
  await at(page, "1/6");
  await inside(page);
  await expectAccessible(page, `Plan ${device} ${colorScheme}`);
  await expectPlain(page, `Plan ${device} ${colorScheme}`);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (device === "phone") {
    const high = await page.locator(".live").evaluate(live => live.querySelector(".lead2")!.getBoundingClientRect().bottom - live.getBoundingClientRect().top);
    assert.ok(high <= phone.viewport.height, `phone, words and buttons are ${high} points high`);
  }
  await page.emulateMedia({ media: "print" });
  const paper = await page.evaluate(() => ({ text: document.body.innerText, frames: [...document.querySelectorAll("iframe,button")].filter(item => item.getClientRects().length).length }));
  for (const words of ["Pick a service", "Send a new slip", "Slip is wrong", "One real shop", "฿25,680", "Card payments"]) assert.ok(paper.text.includes(words), words);
  assert.equal(paper.frames, 0);
  assert.deepEqual(errors, []);
});

test("without scripts every way, answer and price is still there to read", async () => {
  await sample("booking");
  const { page } = await open("chromium", "booking", { ...phone, javaScriptEnabled: false });
  const text = await page.locator("body").innerText();
  for (const words of ["Pick a service", "Send a new slip", "Transfer + slip", "Slip is wrong", "Shop settings", "฿25,680"]) assert.ok(text.includes(words), words);
  assert.equal(await page.locator("button:visible").count(), 0);
});
