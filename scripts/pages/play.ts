/** Plays a drawn page the way a reader gets it: in a locked frame, on a phone, every step once. */
import type { Browser } from "playwright";
import { pageSecurityHeaders } from "../../shared/ticket-pages";

export type PageFile = { file: string; type: string; bytes: Uint8Array };
/** Never asked for: every address here is answered below. */
const SITE = "http://page.invalid";

/** Opens the page in a frame like the app's own, without a server. Everything that goes wrong lands in `problems`. */
export async function openPage(browser: Browser, html: string, pictures: readonly PageFile[], problems: Set<string>, { width = 390, height = 844, calm = false, touch = false } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: calm ? "reduce" : "no-preference", hasTouch: touch });
  await context.route("**/*", route => {
    const url = new URL(route.request().url()), name = url.pathname.split("/").pop()!;
    if (url.origin !== SITE) return url.protocol === "data:" ? route.continue() : route.abort();
    if (url.pathname === "/") return route.fulfill({ contentType: "text/html", body: `<!doctype html><title>Page</title><style>html,body,iframe{margin:0;width:100%;height:100%;border:0;display:block}</style><iframe title="Page" sandbox="allow-scripts" src="/p/check/index.html"></iframe>` });
    const headers = Object.fromEntries(Object.entries(pageSecurityHeaders(SITE, "check", [SITE])));
    if (name === "index.html") return route.fulfill({ headers, contentType: "text/html; charset=utf-8", body: html });
    const picture = pictures.find(item => item.file === name);
    if (!picture) { problems.add(`the page asks for "${name}", which is not there`); return route.fulfill({ status: 404, headers }); }
    return route.fulfill({ headers, contentType: picture.type, body: Buffer.from(picture.bytes) });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8_000);
  page.on("pageerror", error => { problems.add(error.message.split("\n")[0]); });
  page.on("console", message => { if (message.type() === "error" && !/service ?worker/i.test(message.text())) problems.add(message.text().split("\n")[0].slice(0, 200)); });
  const open = async () => {
    await page.goto(`${SITE}/`);
    const frame = page.frameLocator("iframe").first();
    await frame.locator("h1").waitFor();
    return frame;
  };
  return { context, page, open };
}

export async function playPage(browser: Browser, html: string, pictures: readonly PageFile[]) {
  const problems = new Set<string>(), { context, open } = await openPage(browser, html, pictures, problems);
  try {
    const frame = await open();
    const thumbs = frame.locator(".th"), steps = await thumbs.count();
    const languages = frame.locator("[data-language]"), inEnglish = await frame.locator("[data-moves-en]").count();
    for (let language = 0; language < (inEnglish ? 2 : 1); language++) {
      if (language) await languages.nth(language).click();
      for (let index = 0; index < steps; index++) {
        await thumbs.nth(index).click();
        await frame.locator(".lay.on img").first().evaluate(image => (image as HTMLImageElement).decode()).catch(() => { problems.add(`step ${index + 1} shows no picture${language ? " in English" : ""}`); });
      }
    }
    // A Check: every problem, when it was found and after the fixes.
    const found = await frame.locator("[data-part=heat] .all tbody tr").count();
    // First through all of them, then back again with the fixes.
    for (const moment of found ? await frame.locator(".when").count() ? [0, 1] : [0] : []) {
      if (moment) await frame.locator(".when button").nth(1).click();
      for (let index = 0; index < found; index++) {
        await frame.locator(".lay.on img").first().evaluate(image => (image as HTMLImageElement).decode()).catch(() => { problems.add(`problem ${moment ? found - index : index + 1} shows no picture${moment ? " after the fixes" : ""}`); });
        if (index < found - 1) await frame.locator(".info .ctl button").nth(moment ? 0 : 1).click();
      }
    }
    // Every answer, with its picture. On a phone a second press closes it again.
    const asks = frame.locator(".ask button"), answers = await asks.count();
    for (let index = 0; index < answers; index++) {
      if (await asks.nth(index).getAttribute("aria-expanded") !== "true") await asks.nth(index).click();
      if (await frame.locator(".then.now[data-view]").count()) await frame.locator(".then.now .lay.on img").evaluate(image => (image as HTMLImageElement).decode()).catch(() => { problems.add(`answer ${index + 1} shows no picture`); });
    }
    // Every case and every fact, on both sides.
    const picks = frame.locator(".picks button"), cases = await frame.locator(".case").count();
    for (let index = 0; index < cases; index++) {
      if (await picks.count()) await picks.nth(index).click();
      const facts = frame.locator(".case.now .facts button"), many = await facts.count();
      for (let fact = 0; fact < Math.max(1, many); fact++) {
        if (many) await facts.nth(fact).click();
        for (const image of await frame.locator(".duo .cam:not([hidden]) .lay.on img").all()) await image.evaluate(image => (image as HTMLImageElement).decode()).catch(() => { problems.add(`case ${index + 1} shows no picture for fact ${fact + 1}`); });
      }
    }
    const wide = await frame.locator("html").evaluate(root => root.scrollWidth - innerWidth);
    if (wide > 1) problems.add(`the page is ${wide} points wider than a phone`);
  } catch (error) {
    problems.add((error as Error).message.split("\n")[0]);
  } finally { await context.close(); }
  return [...problems];
}

/** What a page says beside its pictures. */
const WORDS = "[data-part=tasks],[data-part=match],[data-part=help]";
/** Each of those parts on a phone with everything open, because a person first sees it closed. */
export async function photographWords(browser: Browser, html: string, pictures: readonly PageFile[]) {
  // The player reports what goes wrong; here it would only be said twice.
  const { context, page, open } = await openPage(browser, html, pictures, new Set(), { calm: true, touch: true });
  try {
    const frame = await open(), parts = frame.locator(WORDS);
    if (!await parts.count()) return [];
    await frame.locator("html").evaluate(root => {
      for (const fold of root.querySelectorAll("details")) fold.open = true;
      for (const answer of root.querySelectorAll<HTMLElement>(".then")) answer.style.display = "grid";
      // A message stands behind its share button.
      for (const message of root.querySelectorAll<HTMLElement>("[data-part=tasks] .plain")) message.style.setProperty("display", "block", "important");
      // The places of the answers are on the sheet already.
      for (const place of root.querySelectorAll<HTMLElement>(".then .pic")) place.style.display = "none";
    });
    await page.setViewportSize({ width: 390, height: Math.min(16_000, await frame.locator("html").evaluate(root => root.scrollHeight)) });
    const shots: Buffer[] = [];
    for (const part of await parts.all()) shots.push(await part.screenshot());
    return shots;
  } finally { await context.close(); }
}
