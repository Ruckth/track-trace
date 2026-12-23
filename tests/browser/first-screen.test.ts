// What a visitor meets before anything else has loaded: their language, the sign-in form, and a way out when a file is missing.
import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { Page } from "playwright";
import { newContext } from "../../scripts/browser-evidence";
import { authStorageKeys, baseURL, copy, suiteBrowser, type Language } from "./harness";

const browsers = suiteBrowser();
after(browsers.close);

async function visit(language: Language, run: (page: Page) => Promise<void>) {
  const context = await newContext(await browsers.get());
  try {
    await context.addInitScript(value => { if (!localStorage.getItem("ease-pos-tracking-language")) localStorage.setItem("ease-pos-tracking-language", value); }, language);
    await run(await context.newPage());
  } finally { await context.close(); }
}
/** /text-en.json on the dev server, /assets/text-en-<hash>.json in a build. */
const textFile = (language: Language) => new RegExp(`/text-${language}[-.][^/]*json$`);
const signIn = (page: Page, language: Language) => page.getByRole("heading", { name: copy(language, "customerSignIn", {}, "customer"), exact: true });
const choose = (page: Page, label: "ไทย" | "EN") => page.getByRole("radio", { name: label, exact: true }).or(page.getByRole("button", { name: label, exact: true })).first().click();
const documentLanguage = (page: Page) => page.evaluate(() => [document.documentElement.lang, localStorage.getItem("ease-pos-tracking-language")]);

test("the first screen downloads the reader's language only; the other one follows and then works offline", async () => {
  await visit("th", async page => {
    const asked: string[] = [];
    page.on("request", request => { const name = /\/text-(\w+)[-.][^/]*json$/.exec(request.url())?.[1]; if (name) asked.push(name); });
    const follows = page.waitForResponse(textFile("en"), { timeout: 20_000 });
    await page.goto(`${baseURL}/customer/login`);
    await signIn(page, "th").waitFor();
    assert.deepEqual(asked, ["th"]);
    await (await follows).finished();
    await page.context().setOffline(true);
    await choose(page, "EN");
    await signIn(page, "en").waitFor();
    assert.deepEqual(await documentLanguage(page), ["en", "en"]);
    await choose(page, "ไทย");
    await signIn(page, "th").waitFor();
  });
});

for (const language of ["en", "th"] as const) test(`a ${language} text file that never arrives leaves a page that says so and can reload`, async () => {
  await visit(language, async page => {
    await page.route(textFile(language), route => route.abort());
    await page.goto(`${baseURL}/customer/login`);
    await page.getByRole("heading", { name: copy(language, "appError"), exact: true }).waitFor();
    await page.getByRole("alert").getByText(copy(language, "appErrorDescription"), { exact: true }).waitFor();
    assert.equal((await documentLanguage(page))[0], language);
    await page.unroute(textFile(language));
    await page.getByRole("button", { name: copy(language, "reload"), exact: true }).click();
    await signIn(page, language).waitFor();
  });
});

test("one failed request for the text costs the visitor nothing", async () => {
  await visit("en", async page => {
    let failures = 1;
    await page.route(textFile("en"), route => failures-- > 0 ? route.abort() : route.continue());
    await page.goto(`${baseURL}/customer/login`);
    await signIn(page, "en").waitFor();
  });
});

test("switching to a language that cannot load keeps the current one, says so, and works again once it can", async () => {
  await visit("th", async page => {
    await page.route(textFile("en"), route => route.abort());
    await page.goto(`${baseURL}/customer/login`);
    await signIn(page, "th").waitFor();
    await choose(page, "EN");
    await page.getByText(copy("th", "genericError"), { exact: true }).waitFor();
    assert.equal(await signIn(page, "th").count(), 1);
    assert.deepEqual(await documentLanguage(page), ["th", "th"]);
    await page.unroute(textFile("en"));
    await choose(page, "EN");
    await signIn(page, "en").waitFor();
    assert.deepEqual(await documentLanguage(page), ["en", "en"]);
  });
});

test("a visitor without a saved session gets the sign-in form before the server answers; a saved session waits for it", async () => {
  await visit("en", async page => {
    // The server never answers.
    await page.routeWebSocket(url => url.pathname.endsWith("/sync"), () => undefined);
    await page.goto(`${baseURL}/customer?project=POS`);
    await page.waitForURL(url => url.pathname === "/customer/login" && url.searchParams.get("redirect") === "/customer?project=POS");
    await signIn(page, "en").waitFor();
    const jwt = [{ alg: "none" }, { sub: "someone", iat: 1, exp: 4_102_444_800 }].map(part => Buffer.from(JSON.stringify(part)).toString("base64url")).join(".") + ".x";
    await page.evaluate(([key, value]) => sessionStorage.setItem(key, value), [authStorageKeys().jwt, jwt]);
    await page.goto(`${baseURL}/customer?project=POS`);
    await page.getByText(copy("en", "checkingSession"), { exact: true }).waitFor();
    await page.waitForTimeout(1_000);
    assert.equal(new URL(page.url()).pathname, "/customer");
    assert.equal(await signIn(page, "en").count(), 0);
  });
});
