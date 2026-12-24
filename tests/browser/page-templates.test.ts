// Template pages as a reader gets them: one file and its pictures in a locked
// frame, under the same headers as a published page. Every action on a picture
// must end on the true picture, in every engine a phone may have.
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, test as nodeTest } from "node:test";
import { chromium, firefox, webkit, type Browser, type BrowserContextOptions, type Locator, type Page } from "playwright";
import sharp from "sharp";
import { capture, newContext } from "../../scripts/browser-evidence";
import { readTemplatePage } from "../../scripts/ticket/page-template";
import type { PagePicture } from "../../shared/page-templates/draw";
import { renderPage } from "../../shared/page-templates/render";
import type { Step, StepsPart, TemplatePage } from "../../shared/page-templates/types";
import { pageSecurityHeaders } from "../../shared/ticket-pages";
import { expectAccessible } from "./a11y";

const ENGINES = { chromium, firefox, webkit };
type Engine = keyof typeof ENGINES;
const engines = Object.keys(ENGINES) as Engine[];
const browsers = new Map<Engine, Promise<Browser>>();
const browser = (engine: Engine) => {
  if (!browsers.has(engine)) browsers.set(engine, ENGINES[engine].launch());
  return browsers.get(engine)!;
};
const phone = { viewport: { width: 390, height: 844 } }, computer = { viewport: { width: 1240, height: 900 } };
const test = (name: string, run: () => Promise<void>) => nodeTest(`template page: ${name}`, () => capture("page-templates", name, run));

/** The sample Result, and the same content changed for one check. */
const sample = readTemplatePage(new URL("../../scripts/ticket/examples/result/result.json", import.meta.url).pathname);
const documents = new Map<string, string>();
async function publish(name: string, change: (page: TemplatePage) => TemplatePage = page => page) {
  const { page, pictures, html } = await sample;
  const forPage: Record<string, PagePicture> = Object.fromEntries(pictures.map(picture => [picture.name, { src: picture.file, width: picture.width, height: picture.height, papers: papers(html) }]));
  documents.set(name, renderPage(change(page), forPage));
}
/** The colours the command measured, read back from the page it drew. */
function papers(html: string) {
  const found: Record<string, string> = {};
  for (const [, list] of html.matchAll(/data-moves='([^']*)'/g)) for (const move of JSON.parse(list) as { on?: number[]; paper?: string }[]) if (move.on && move.paper) found[move.on.join(" ")] = move.paper;
  return found;
}

let server: Promise<{ url: string; server: Server }> | undefined;
function site() {
  return server ??= (async () => {
    const { pictures } = await sample;
    const instance = createServer((request, response) => {
      const [, , name = "", file = ""] = new URL(request.url!, "http://127.0.0.1").pathname.split("/");
      const host = `http://127.0.0.1:${(instance.address() as AddressInfo).port}`;
      if (name === "frame") {
        response.setHeader("Content-Type", "text/html").end(`<!doctype html><html lang="en"><title>Frame</title><style>html,body,iframe{margin:0;width:100%;height:100%;border:0;display:block}</style><iframe title="Page" sandbox="allow-scripts allow-modals" src="/p/${file}/index.html"></iframe><script>said=[];addEventListener("message",event=>said.push(event.data))</script>`);
        return;
      }
      for (const [key, value] of Object.entries(pageSecurityHeaders(host, name, [host]))) response.setHeader(key, value);
      const picture = pictures.find(item => item.file === file);
      if (picture) response.setHeader("Content-Type", picture.type).end(Buffer.from(picture.bytes));
      else if (documents.has(name)) response.setHeader("Content-Type", "text/html; charset=utf-8").end(documents.get(name));
      else response.writeHead(404).end();
    });
    await new Promise<void>(resolve => instance.listen(0, "127.0.0.1", resolve));
    return { url: `http://127.0.0.1:${(instance.address() as AddressInfo).port}`, server: instance };
  })();
}
after(async () => {
  for (const instance of browsers.values()) await (await instance).close();
  if (server) (await server).server.close();
});

async function open(engine: Engine, name: string, options: BrowserContextOptions, framed = false) {
  const context = await newContext(await browser(engine), options);
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const errors: string[] = [];
  // The evidence context blocks service workers with a script of its own, which a sandboxed page refuses.
  const note = (message: string) => { if (!/service ?worker/i.test(message)) errors.push(message); };
  page.on("pageerror", error => note(error.message));
  page.on("console", message => { if (message.type() === "error") note(message.text()); });
  await page.goto(`${(await site()).url}/p/${framed ? "frame/" : ""}${name}${framed ? "" : "/index.html"}`);
  return { page, errors };
}

/** Every move of the sample alone in its own step, so each starts from nothing. */
function oneMoveEach(page: TemplatePage): TemplatePage {
  const steps = page.parts.find((part): part is StepsPart => part.type === "steps")!;
  const items = steps.sections.flatMap(section => section.items.flatMap(item => item.moves.map((move): Step => ({ do: move.act, moves: [move] }))));
  // Scanning comes first: once it failed only as the very first thing on the page.
  items.sort((a, b) => Number(b.do === "scan") - Number(a.do === "scan"));
  return { ...page, parts: page.parts.map(part => part === steps ? { ...steps, sections: [{ items }] } : part) };
}
const ACTS = ["scan", "switch", "type", "pick", "check", "tap", "copy", "attach", "tap"];

/** Holds every action at one moment of its own time. */
const holdAt = (page: Page, time: number) => page.evaluate(at => {
  for (const animation of document.getAnimations()) {
    const target = (animation.effect as KeyframeEffect).target;
    if (target?.closest(".a")) { animation.pause(); animation.currentTime = at; }
  }
}, time);
const stagePixels = async (page: Page) => sharp(await page.locator(".stage").screenshot({ animations: "allow" })).removeAlpha().raw().toBuffer();
function changed(a: Buffer, b: Buffer) {
  assert.equal(a.length, b.length);
  let count = 0;
  for (let i = 0; i < a.length; i += 3) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 24) count++;
  return count;
}
const still = async (page: Page) => {
  await page.waitForFunction(() => document.querySelector<HTMLImageElement>(".lay.on img")?.complete);
  // Camera, frame and label have stopped; only the action itself is held.
  await page.waitForFunction(() => document.getAnimations().every(animation => animation.playState !== "running" || (animation.effect as KeyframeEffect).target?.closest(".a")));
};

for (const engine of engines) for (const [device, options] of [["phone", phone], ["computer", computer]] as const) {
  test(`every action ends on the true picture (${engine}, ${device})`, async () => {
    await publish("moves", oneMoveEach);
    // Each action in a page of its own, all at the same time.
    await Promise.all(ACTS.map(async (act, index) => {
      const { page, errors } = await open(engine, "moves", options);
      await page.locator(".th").nth(index).click();
      assert.equal(await page.locator(".cap .do").innerText(), act);
      const label = `${act} (${index + 1})`, deeds = page.locator(".stage .a");
      if (act === "tap" || act === "pick") assert.equal(await deeds.count(), 0, `${label} changes nothing in the picture`);
      else {
        assert.ok(await deeds.count() > 0, `${label} moves`);
        await holdAt(page, 0);
        await still(page);
        const start = await stagePixels(page);
        await holdAt(page, 60_000);
        const end = await stagePixels(page);
        await page.evaluate(() => document.querySelectorAll(".stage .a").forEach(element => element.remove()));
        const truth = await stagePixels(page);
        assert.equal(changed(end, truth), 0, `${label} ends on the true picture`);
        if (act !== "scan" && act !== "copy") assert.ok(changed(start, truth) > 60, `${label} is not done before it starts`);
      }
      assert.deepEqual(errors, []);
    }));
  });
}

test("a finger on a phone picture, and only where one presses", async () => {
  await publish("moves", oneMoveEach);
  const { page } = await open("chromium", "moves", phone);
  for (const [index, act] of ACTS.entries()) {
    await page.locator(".th").nth(index).click();
    await page.waitForTimeout(250);
    assert.equal(await page.locator(".fg.on").count(), act === "tap" ? 1 : 0, act);
    assert.equal(await page.locator(".fg.mouse").count(), 0);
  }
});

for (const engine of engines) test(`reduced motion shows the end at once (${engine})`, async () => {
  await publish("moves", oneMoveEach);
  const { page, errors } = await open(engine, "moves", { ...phone, reducedMotion: "reduce" });
  for (const [index, act] of ACTS.entries()) {
    await page.locator(".th").nth(index).click();
    assert.equal(await page.locator(".stage .a").count(), 0, act);
    assert.equal(await page.locator(".ring").evaluate(ring => ring.style.opacity), "1", act);
  }
  // Nothing starts by itself.
  assert.equal(await page.locator(".playing").count(), 0);
  assert.deepEqual(errors, []);
});

for (const [device, options] of [["phone", phone], ["computer", computer]] as const) for (const colorScheme of ["light", "dark"] as const) {
  test(`accessible and inside the screen (${device}, ${colorScheme})`, async () => {
    await publish("sample");
    const { page, errors } = await open("chromium", "sample", { ...options, colorScheme, reducedMotion: "reduce" });
    await page.locator(".cap .do").waitFor();
    await expectAccessible(page, `Result ${device} ${colorScheme}`);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "nothing is wider than the screen");
    await page.getByRole("button", { name: "All steps" }).click();
    assert.equal(await page.locator(".stills.shown li").count(), 5);
    await expectAccessible(page, `Result ${device} ${colorScheme}, all steps`);
    assert.deepEqual(errors, []);
  });
}

for (const engine of engines) test(`plays through in the locked frame (${engine})`, async () => {
  await publish("sample");
  const { page, errors } = await open(engine, "sample", phone, true);
  const frame = page.frameLocator("iframe");
  await frame.locator(".cap .do").waitFor();
  const words = () => frame.locator(".cap .do").innerText();
  assert.equal(await words(), "Switch on Take a deposit");
  await frame.getByRole("button", { name: "Next step" }).click();
  assert.equal(await words(), "Set the amount and the services");
  // By name, not by place: small pictures once lay over each other in Safari and Firefox.
  await frame.getByRole("button", { name: /^Step 5/ }).click();
  assert.equal(await words(), "Add the slip and send it");
  await page.keyboard.press("ArrowLeft");
  assert.equal(await words(), "Scan the code, or copy the account number");
  await frame.getByRole("button", { name: "Play" }).click();
  await frame.locator(".cap .n", { hasText: "5/5" }).waitFor();
  await frame.getByRole("button", { name: "Pause" }).click();
  assert.equal(await frame.locator(".playing").count(), 0);
  const loaded = await frame.locator(".lay.on img").evaluate((image: HTMLImageElement) => image.naturalWidth);
  assert.equal(loaded, 780);
  assert.deepEqual(errors, []);
});

test("the numbers grow when they are seen", async () => {
  await publish("sample");
  const { page } = await open("chromium", "sample", phone);
  const width = () => page.locator(".nums .now i").evaluate(bar => bar.getBoundingClientRect().width);
  assert.ok(await width() < 5);
  await page.locator(".nums").scrollIntoViewIfNeeded();
  await page.waitForFunction(() => document.querySelector(".nums .now i")!.getBoundingClientRect().width > 100);
});

test("a picture that did not load can be tried again", async () => {
  await publish("sample");
  let broken = true;
  const context = await newContext(await browser("chromium"), phone);
  const file = (await sample).pictures.find(picture => picture.name === "pay.avif")!.file;
  await context.route(url => url.pathname.endsWith(file), route => broken ? route.abort() : route.fallback());
  const page = await context.newPage();
  await page.goto(`${(await site()).url}/p/sample/index.html`);
  await page.getByRole("button", { name: /^Step 4/ }).click();
  const retry = page.getByRole("button", { name: "Tap to try again" });
  await retry.waitFor();
  broken = false;
  await retry.click();
  await retry.waitFor({ state: "hidden" });
  assert.equal(await page.locator(".lay.on img").evaluate((image: HTMLImageElement) => image.naturalWidth), 780);
});

test("reads and prints without its script", async () => {
  await publish("sample");
  const { page } = await open("chromium", "sample", { ...phone, javaScriptEnabled: false });
  assert.equal(await page.locator(".stills li").count(), 5);
  assert.equal(await page.locator(".stills li").first().isVisible(), true);
  assert.equal(await page.getByRole("button").count(), 0);

  const printed = (await open("chromium", "sample", phone)).page;
  await printed.locator(".cap .do").waitFor();
  await printed.emulateMedia({ media: "print" });
  assert.equal(await printed.locator(".play").isVisible(), false);
  assert.equal(await printed.locator(".stills li").last().isVisible(), true);
});

test("the language switch changes words, labels and the page's language", async () => {
  await publish("two", page => ({ ...page, languages: ["th", "en"], title: { th: "มัดจำตอนจอง", en: "Deposits when booking" } }));
  const { page, errors } = await open("chromium", "two", { ...phone, reducedMotion: "reduce" });
  await page.getByRole("heading", { name: "มัดจำตอนจอง" }).waitFor();
  await page.getByRole("button", { name: "ขั้นถัดไป" }).waitFor();
  await expectAccessible(page, "Result in Thai");
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await page.getByRole("heading", { name: "Deposits when booking" }).waitFor();
  await page.getByRole("button", { name: "Next step" }).waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.lang), "en");
  assert.deepEqual(errors, []);
});

/** Both languages are in the page, so only the words on the screen count. */
async function reads(locator: Locator, words: string) {
  for (const end = Date.now() + 10_000; await locator.innerText() !== words;) {
    assert.ok(Date.now() < end, `"${await locator.innerText()}" instead of "${words}"`);
    await new Promise(done => setTimeout(done, 50));
  }
}

/** The sample as a guide: two sections, two languages, and other pictures for English. */
function asGuide(page: TemplatePage): TemplatePage {
  const words = (th: string, en: string) => ({ th, en }), steps = page.parts.find((part): part is StepsPart => part.type === "steps")!;
  const items = steps.sections.flatMap(section => section.items).map((step, index): Step => ({
    do: words(`ทำขั้นที่ **${index + 1}**`, `Do part **${index + 1}**`),
    moves: step.moves.map(move => ({ ...move, say: words("ตรงนี้", "Here"), ...(index === 0 ? { english: { picture: "pay.avif", spot: [10, 20, 30, 10], act: "tap" } as const } : {}) })),
  }));
  return { ...page, template: "guide", title: words("วิธีรับมัดจำ", "How to take a deposit"), summary: words("ทำตามรูป", "Follow the pictures"), languages: ["th", "en"], status: undefined, parts: [
    { type: "start", items: [{ label: words("จ่ายเงิน", "Pay"), icon: "wallet", section: "pay" }, { label: words("ตั้งค่า", "Set it up"), icon: "settings", section: "set" }] },
    { type: "steps", sections: [{ id: "set", name: words("ตั้งค่า", "Set it up"), items: items.slice(0, 3) }, { id: "pay", name: words("จ่ายเงิน", "Pay"), items: items.slice(3) }] },
    { type: "states", heading: words("สถานะ", "Statuses"), items: [{ name: words("จ่ายแล้ว", "Paid"), means: words("ร้านได้เงินแล้ว", "The shop has the money"), colour: "green", icon: "circle-check" }, { name: words("รอจ่าย", "Waiting"), means: words("ลูกค้ายังไม่จ่าย", "The customer did not pay yet"), colour: "amber", icon: "clock" }] },
    { type: "help", heading: words("ถ้าติดขัด", "If you are stuck"), items: [{ ask: words("จ่ายไม่ได้", "The payment fails"), answer: words("ลองสแกนอีกครั้ง", "Scan it again"), section: "pay" }] },
  ] };
}

for (const engine of engines) test(`a guide in two languages, by touch and by keyboard (${engine})`, async () => {
  await publish("guide", asGuide);
  const { page, errors } = await open(engine, "guide", { ...phone, hasTouch: true }, true);
  const frame = page.frameLocator("iframe"), at = (words: string) => reads(frame.locator(".cap .n"), words);
  await at("1/5 · ตั้งค่า");
  const thai = await frame.locator(".lay.on img").getAttribute("src");
  await frame.getByRole("button", { name: "EN", exact: true }).tap();
  await at("1/5 · Set it up");
  assert.notEqual(await frame.locator(".lay.on img").getAttribute("src"), thai, "the picture of the English app");
  // Every step by its name, forward and back.
  for (const step of [2, 5, 3, 1, 4]) {
    await frame.getByRole("button", { name: `Step ${step}: Do part ${step}` }).tap();
    await at(`${step}/5 · ${step > 3 ? "Pay" : "Set it up"}`);
  }
  await frame.getByRole("link", { name: "Set it up" }).tap();
  await at("1/5 · Set it up");
  await frame.getByText("The payment fails").tap();
  await frame.getByRole("link", { name: "Show me how" }).focus();
  await page.keyboard.press("Enter");
  await at("4/5 · Pay");
  await page.keyboard.press("ArrowRight");
  await at("5/5 · Pay");
  // The list of all steps shows the same pictures, and the shortcut still works there.
  await frame.getByRole("button", { name: "All steps" }).tap();
  assert.equal(await frame.locator(".stills li:visible").count(), 5);
  assert.equal(await frame.locator(".still:visible").count(), 5, "one language");
  await frame.getByRole("link", { name: "Pay" }).tap();
  await frame.locator("#step-4").evaluate(async item => { while (item.getBoundingClientRect().top > innerHeight / 2) await new Promise(requestAnimationFrame); });
  const said = await page.evaluate(() => (globalThis as unknown as { said: { page: number; step?: number; steps?: number; language?: string }[] }).said);
  assert.ok(said.some(message => message.language === "en"));
  assert.deepEqual(said.filter(message => message.step).at(-1), { page: 1, step: 5, steps: 5 });
  assert.deepEqual(errors, []);
});

for (const [device, colorScheme] of [[phone, "light"], [computer, "dark"]] as const) test(`a guide is accessible and prints every step (${colorScheme})`, async () => {
  await publish("guide", asGuide);
  const { page, errors } = await open("chromium", "guide", { ...device, colorScheme, reducedMotion: "reduce" });
  await page.locator(".cap .do").waitFor();
  await expectAccessible(page, `Guide in Thai, ${colorScheme}`);
  await page.getByRole("button", { name: "EN", exact: true }).click();
  await expectAccessible(page, `Guide in English, ${colorScheme}`);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

  await page.evaluate(() => { window.print = () => { document.title = "printed"; }; });
  await page.getByRole("button", { name: "Print" }).click();
  await page.waitForFunction(() => document.title === "printed");
  await page.emulateMedia({ media: "print" });
  await page.evaluate(() => dispatchEvent(new Event("beforeprint")));
  const sheet = await page.evaluate(() => ({
    pictures: [...document.querySelectorAll<HTMLImageElement>(".still img")].filter(image => image.getClientRects().length).map(image => image.complete && image.naturalWidth > 0),
    cut: [...document.querySelectorAll(".stills li")].filter(item => getComputedStyle(item).breakInside !== "avoid" || item.getBoundingClientRect().height > 900).length,
    answer: document.querySelector(".q p")!.getClientRects().length > 0, buttons: [...document.querySelectorAll("button")].filter(button => button.getClientRects().length).length,
    paper: getComputedStyle(document.body).backgroundColor,
  }));
  assert.deepEqual(sheet, { pictures: [true, true, true, true, true], cut: 0, answer: true, buttons: 0, paper: "rgb(255, 255, 255)" });
  await page.evaluate(() => dispatchEvent(new Event("afterprint")));
  assert.equal(await page.locator("details[open]").count(), 0);
  assert.deepEqual(errors, []);
});

test("the app says where a guide begins", async () => {
  await publish("guide", asGuide);
  const context = await newContext(await browser("chromium"), phone), page = await context.newPage();
  await page.goto(`${(await site()).url}/p/guide/index.html#step=4&language=en&theme=dark`);
  await reads(page.locator(".cap .n"), "4/5 · Pay");
  assert.notEqual(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), "rgb(255, 255, 255)");
  // Nonsense changes nothing.
  await page.goto(`${(await site()).url}/p/guide/index.html?again#step=999&language=xx`);
  await reads(page.locator(".cap .n"), "5/5 · จ่ายเงิน");
});
