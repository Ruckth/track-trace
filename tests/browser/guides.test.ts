// Ready answers in the app: staff show one, a customer meets it under a new issue and in Guides.
// Set STAFF_SHOTS to a directory to keep screenshots. Staff screens are dark and customer screens light.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { after } from "node:test";
import type { BrowserContextOptions, Page } from "playwright";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { guideCopy } from "../../src/features/guides/guide-copy";
import { answerCopy } from "../../src/features/line/answer-copy";
import { staffCopy } from "../../src/lib/staff-copy";
import type { Language } from "../../src/lib/language";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { templateFormData } from "../../shared/ticket-pages";
import { expectAccessible } from "./a11y";
import { baseURL, convex, copy, fresh, open, seed, suiteBrowser, workflowTest as test } from "./harness";

const browsers = suiteBrowser();
after(() => browsers.close());
const token = () => seed.sessions[0];
const phone: Pick<BrowserContextOptions, "viewport" | "hasTouch" | "isMobile"> = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

async function shot(page: Page, name: string) {
  const directory = process.env.STAFF_SHOTS;
  if (!directory) return;
  mkdirSync(directory, { recursive: true });
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(directory, `${name}.png`) });
}
const fits = async (page: Page) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "wider than the window");

/** A Guide anyone with the link may open, published through the real route. */
async function publishedGuide(projectId: Id<"projects">) {
  const id = await convex.mutation(api.tickets.createTicket, { token: token(), requestId: crypto.randomUUID(), projectId, title: "Paper roll", description: "", media: [] });
  const ticket = (await convex.query(api.tickets.getTicket, { token: token(), id }))!, reference = formatTicketNumber(ticket.ticketNumber, ticket.projectKey);
  const example = new URL("../../scripts/ticket/examples/result/", import.meta.url);
  const content = JSON.parse(await readFile(new URL("result.json", example), "utf8")) as { parts: { type: string; sections?: { items: { moves: Record<string, unknown>[] }[] }[] }[] };
  const [first] = content.parts.find(part => part.type === "steps")!.sections!.flatMap(section => section.items), both = (th: string, en: string) => ({ th, en });
  const page = {
    ...content, template: "guide", title: both("เปลี่ยนม้วนกระดาษ", "Change the paper roll"), summary: both("ใส่ม้วนใหม่", "Put a new roll in."), status: undefined,
    parts: [{ type: "steps", sections: [{ name: both("เปลี่ยนกระดาษ", "Change the paper"), items: [{ do: both("เปิดฝา", "Open the lid"), moves: first.moves.map(({ say: _say, ...move }) => move) }] }] }],
  };
  const files = await Promise.all(["before.avif", "pay.avif", "settings.avif", "slip.avif"].map(async name => ({ path: name, bytes: await readFile(new URL(name, example)) })));
  const { siteUrl } = await convex.query(api.pages.publishTarget, { token: token() });
  const body = templateFormData(JSON.stringify(page), files.map(({ path, bytes }) => ({ path, blob: new Blob([new Uint8Array(bytes)]) })));
  const response = await fetch(`${siteUrl}/v1/tickets/${reference}/pages`, { method: "POST", body, headers: { Authorization: `Bearer ${await fresh(token())}`, "Idempotency-Key": crypto.randomUUID() } });
  const published = await response.json() as { pageId: Id<"ticketPages"> };
  assert.equal(response.status, 201, JSON.stringify(published));
  await convex.mutation(api.pages.sharePage, { token: token(), id, pageId: published.pageId, audience: "link", requestId: crypto.randomUUID() });
  return published.pageId;
}

async function flow(size: "phone" | "tablet" | "computer", language: Language, projectId: Id<"projects">) {
  const words = guideCopy[language], staffWords = answerCopy[language];
  const device = size === "phone" ? phone : size === "tablet" ? { ...phone, viewport: { width: 820, height: 1180 } } : undefined;
  const staff = await open(await browsers.get(), "staff", language, undefined, device);
  const customer = await open(await browsers.get(), "customer", language, undefined, device);
  const question = "How do I change the paper roll?";
  try {
    // Staff open the list from the Project menu and show the answer in the app.
    const { page } = staff;
    await page.goto(`${baseURL}/staff?project=POS`);
    await page.getByRole("button", { name: size === "computer" ? staffCopy[language].manageProject : /POS/, exact: size === "computer" }).first().click();
    await page.getByRole("menuitem", { name: staffCopy[language].readyAnswers, exact: true }).click();
    const list = page.getByRole("dialog", { name: staffWords.title, exact: true });
    const shown = list.getByRole("switch", { name: staffWords.showInApp(question), exact: true });
    if (!await shown.isChecked()) await shown.click();
    await page.waitForFunction(name => document.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)?.checked, staffWords.showInApp(question));
    await shot(page, `${size}-${language}-staff-list`);
    await expectAccessible(page, "ready answers from the Project menu");
    await fits(page);

    // The customer writes what is wrong. The answer appears, opens in place with its page, and the words stay.
    const form = customer.page;
    const send = form.getByRole("button", { name: copy(language, "submitTicket", {}, "customer"), exact: true });
    const typed = "The paper roll is finished, how to change it?";
    await customer.title.fill(typed);
    // The topic line the words make is there by now; the answers come after the pause.
    await form.locator("[data-made-topic]").waitFor();
    const before = await send.boundingBox();
    const suggestion = form.getByRole("button", { name: question, exact: true });
    await suggestion.waitFor();
    assert.deepEqual(await send.boundingBox(), before, "Send has not moved");
    await shot(form, `${size}-${language}-new-issue`);
    await suggestion.click();
    await form.getByText("Open the lid and drop a new roll in.").waitFor();
    await form.locator(`iframe[title="${question}"]`).waitFor();
    const helped = form.getByRole("button", { name: words.helped, exact: true });
    await helped.waitFor();
    // Above the page, so nobody has to scroll through it to find the button.
    const [button, frame] = [(await helped.boundingBox())!, (await form.locator(`iframe[title="${question}"]`).boundingBox())!];
    assert.ok(button.y + button.height <= frame.y && button.y + button.height <= (await send.boundingBox())!.y + (size === "phone" ? 0 : 10_000), "That helped is seen");
    assert.equal(await customer.title.inputValue(), typed);
    await shot(form, `${size}-${language}-new-issue-open`);
    await expectAccessible(form, "a ready answer under a new issue");
    await fits(form);
    await form.getByRole("button", { name: words.helped, exact: true }).click();
    await form.getByRole("button", { name: words.close, exact: true }).click();
    await customer.title.waitFor({ state: "hidden" });

    // Guides in the menu, with its search field.
    await form.getByRole("button", { name: copy(language, "customerQueueMore", {}, "customer"), exact: true }).click();
    await form.getByRole("menuitem", { name: words.title, exact: true }).click();
    const guides = form.getByRole("dialog", { name: words.title, exact: true });
    await guides.getByRole("button", { name: question, exact: true }).click();
    await guides.getByText("Open the lid and drop a new roll in.").waitFor();
    await shot(form, `${size}-${language}-guides`);
    await expectAccessible(form, "Guides");
    await fits(form);
    await guides.getByRole("searchbox", { name: words.search, exact: true }).fill("drawer");
    await guides.getByText(words.noMatch, { exact: true }).waitFor();
    assert.deepEqual(customer.errors.filter(message => !/Service worker is disabled because the context is sandboxed/.test(message)), []);
    assert.deepEqual(staff.errors, []);
  } finally {
    await staff.context.close();
    await customer.context.close();
  }
}

test("Ready answers in the app: shown by staff, met under a new issue and in Guides", { timeout: 240_000 }, async () => {
  const projectId = (await convex.query(api.projects.listProjects, { token: token() })).find(item => item.key === "POS")!._id;
  const pageId = await publishedGuide(projectId);
  const { id } = await convex.mutation(api.line_ready.save, {
    token: token(), projectId, pageId,
    en: { question: "How do I change the paper roll?", answer: "Open the lid and drop a new roll in.", steps: ["Lift the lid", "Close until it clicks"] },
    th: { question: "How do I change the paper roll?", answer: "Open the lid and drop a new roll in.", steps: ["เปิดฝาเครื่อง", "ปิดฝาจนมีเสียงคลิก"] },
  });
  try {
    await flow("phone", "en", projectId);
    await flow("computer", "th", projectId);
    // A window in the middle of the screen would move Send as it grows.
    await flow("tablet", "en", projectId);
    if (process.env.STAFF_SHOTS) {
      await flow("computer", "en", projectId);
      await flow("phone", "th", projectId);
    }
    const [row] = (await convex.query(api.line_ready.list, { token: token(), projectId })).answers.filter(answer => answer.id === id);
    // One customer opened it many times that day.
    assert.equal(row.appOpened, 1);
    assert.ok(row.appHelped >= 3);
  } finally {
    await convex.mutation(api.line_ready.remove, { token: token(), id });
  }
});

/**
 * A customer's New issue, with the connection to the server changed on the way: `out` is what the app sends
 * and `back` what it gets. Returning nothing keeps a message.
 */
async function wired(out: (message: string, send: (changed?: string) => void) => void, back: (message: string) => string = message => message, device = phone, language: Language = "en") {
  return await open(await browsers.get(), "customer", language, async context => {
    await context.routeWebSocket(/\/sync$/, socket => {
      const server = socket.connectToServer();
      socket.onMessage(message => out(String(message), changed => server.send(changed ?? message)));
      server.onMessage(message => socket.send(back(String(message))));
    });
  }, device);
}
const typedIssue = () => `The paper roll is finished ${crypto.randomUUID().slice(0, 8)}`;
const sendButton = (page: Page) => page.getByRole("button", { name: copy("en", "submitTicket", {}, "customer"), exact: true });
async function sent(page: Page, typed: string) {
  await page.locator("#customer-ticket-description").waitFor({ state: "hidden" });
  await page.getByRole("heading", { name: typed }).first().waitFor();
}

/** One answer that fits `typedIssue`, for as long as `run` takes. */
async function withAnswer(run: () => Promise<void>) {
  const projectId = (await convex.query(api.projects.listProjects, { token: token() })).find(item => item.key === "POS")!._id;
  const words = { question: "How do I change the paper roll?", answer: "Open the lid and drop a new roll in.", steps: [] };
  const { id } = await convex.mutation(api.line_ready.save, { token: token(), projectId, en: words });
  await convex.mutation(api.line_ready.setInApp, { token: token(), id, inApp: true });
  try { await run(); } finally { await convex.mutation(api.line_ready.remove, { token: token(), id }); }
}

test("Ready answers that fail leave a new issue as it is, and Send works", { timeout: 120_000 }, async () => {
  // The search is asked for under a name the server does not have, so it fails as a broken one would.
  const customer = await wired((message, send) => send(message.split("guides:fitting").join("guides:absent")));
  try {
    const { page } = customer, typed = typedIssue();
    const asked = page.waitForEvent("console", { predicate: message => message.text().includes("guides:absent"), timeout: 15_000 });
    await customer.title.fill(typed);
    await asked;
    assert.equal(await page.getByText(guideCopy.en.maybe, { exact: true }).count(), 0);
    assert.equal(await customer.title.inputValue(), typed);
    await sendButton(page).click();
    await sent(page, typed);
  } finally { await customer.context.close(); }
});

test("Ready answers that are slow do not hold Send back", { timeout: 120_000 }, () => withAnswer(async () => {
  // The server is asked, and its answer is kept from the app.
  const searches = new Set<number>();
  let kept = 0;
  const customer = await wired((message, send) => {
    const { type, modifications } = JSON.parse(message) as { type: string; modifications?: { queryId: number; udfPath?: string }[] };
    if (type === "ModifyQuerySet") for (const item of modifications ?? []) if (item.udfPath === "guides:fitting") searches.add(item.queryId);
    send();
  }, message => {
    const data = JSON.parse(message) as { type: string; modifications?: { queryId: number }[] };
    if (data.type !== "Transition") return message;
    const passed = data.modifications!.filter(item => !searches.has(item.queryId));
    kept += data.modifications!.length - passed.length;
    return JSON.stringify({ ...data, modifications: passed });
  });
  try {
    const { page } = customer, typed = typedIssue();
    await customer.title.fill(typed);
    for (let tries = 0; !kept; tries++) { assert.ok(tries < 100, "the search was asked and not answered"); await page.waitForTimeout(100); }
    assert.equal(await page.getByText(guideCopy.en.maybe, { exact: true }).count(), 0);
    await sendButton(page).click();
    await sent(page, typed);
  } finally { await customer.context.close(); }
}));

test("Ready answers offer no That helped while the issue is being sent", { timeout: 120_000 }, () => withAnswer(async () => {
  // The issue is held on its way, as on a slow line.
  let release: (() => void) | undefined;
  const customer = await wired((message, send) => {
    if (message.includes('"Mutation"') && /tickets:create/.test(message)) release = send;
    else send();
  });
  try {
    const { page } = customer, typed = typedIssue(), helped = page.getByRole("button", { name: guideCopy.en.helped, exact: true });
    await customer.title.fill(typed);
    await page.getByRole("button", { name: "How do I change the paper roll?", exact: true }).click();
    await helped.waitFor();
    await sendButton(page).click();
    for (let tries = 0; !release; tries++) { assert.ok(tries < 100, "the issue is on its way"); await page.waitForTimeout(100); }
    await helped.waitFor({ state: "hidden" });
    release();
    await sent(page, typed);
  } finally { await customer.context.close(); }
}));

test("Ready answers: a tablet's New issue stays at the top through Step by step", { timeout: 120_000 }, async () => {
  const customer = await open(await browsers.get(), "customer", "en", undefined, { viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true });
  try {
    const { page } = customer, window = page.getByRole("dialog");
    const top = async () => { await page.waitForTimeout(400); return Math.round((await window.boundingBox())!.y); };
    await customer.title.fill(typedIssue());
    const first = await top();
    await page.getByRole("button", { name: "Step by step", exact: true }).click();
    for (const step of [1, 2, 3]) {
      await page.getByRole("heading", { name: new RegExp(`^Step ${step} of 3`) }).waitFor();
      assert.equal(await top(), first, `step ${step}`);
      await shot(page, `tablet-step-${step}`);
      if (step < 3) await page.getByRole("button", { name: copy("en", "next", {}, "customer"), exact: true }).click();
    }
    assert.ok(first < 60);
  } finally { await customer.context.close(); }
});
