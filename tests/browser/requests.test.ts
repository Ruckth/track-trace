// A Request: the customer asks for something new, the team writes a price, an Owner says OK, the customer says yes.
// STAFF_SHOTS=<folder> keeps pictures of each screen. Staff screens are dark and customer screens light.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { after } from "node:test";
import type { Page } from "playwright";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { kindCopy } from "../../src/features/quotes/kind-copy";
import { priceCopy } from "../../src/features/quotes/price-copy";
import { quoteHistoryCopy } from "../../src/features/quotes/history-copy";
import { quoteStaffCopy } from "../../src/features/quotes/staff-copy";
import { tickCopy } from "../../src/features/tickets/tick-copy";
import { todayCopy } from "../../src/features/tickets/today-copy";
import { questionCopy } from "../../src/features/questions/question-copy";
import type { Language } from "../../src/lib/language";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { expectAccessible } from "./a11y";
import { baseURL, convex, copy, open, suiteBrowser, workflowTest as test } from "./harness";

const browsers = suiteBrowser();
after(() => browsers.close());
const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

async function shot(page: Page, name: string) {
  const directory = process.env.STAFF_SHOTS;
  if (!directory) return;
  mkdirSync(directory, { recursive: true });
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(directory, `${name}.png`) });
}
const fits = async (page: Page) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "wider than the window");

async function flow(size: "computer" | "phone", language: Language, look: "light" | "dark" = "light") {
  const device = size === "phone" ? phone : undefined;
  const customer = await open(await browsers.get(), "customer", language, undefined, device);
  const words = kindCopy[language], staffWords = quoteStaffCopy[language];
  // Staff screens are always dark; a customer's follow their phone or computer.
  await customer.page.emulateMedia({ colorScheme: look });
  const title = `Sales by day ${size}`;
  const staff = await open(await browsers.get(), "staff", language, undefined, device);
  const owner = staff.token;
  let id: Id<"tickets"> | undefined;
  try {
    // One tap says it is something new.
    const asked = customer.page;
    await asked.getByRole("button", { name: words.request, exact: true }).click();
    await asked.locator("#customer-ticket-description").fill(title);
    await fits(asked);
    await expectAccessible(asked, "asking for something new");
    await shot(asked, `request-${size}-${language}-new`);
    await asked.getByRole("button", { name: copy(language, "submitTicket", {}, "customer"), exact: true }).click();
    await asked.waitForURL(/ticket=/);
    id = new URL(asked.url()).searchParams.get("ticket") as Id<"tickets">;
    const read = async () => (await convex.query(api.tickets.getTicket, { token: owner, id: id! }))!;
    assert.equal((await read()).kind, "request");

    // Staff write a price that nobody has said OK to yet; the Owner sees it waiting.
    await convex.mutation(api.quotes.write, { token: owner, id, baht: 12_000, days: 5, gets: "A list of sales by day", expectedVersion: (await read()).version });
    await convex.mutation(api.tickets.updateTicketStatus, { token: owner, id, status: "acknowledged", expectedVersion: (await read()).version });
    const { page } = staff;
    const button = (name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" });
    await page.goto(`${baseURL}/staff?project=POS&view=today`);
    const waiting = page.locator('[data-today-group="price"]');
    await waiting.getByRole("button", { name: new RegExp(title) }).first().waitFor();
    await expectAccessible(page, "prices waiting for the Owner");
    await shot(page, `request-${size}-${language}-waiting`);
    await waiting.getByRole("listitem").filter({ hasText: title }).getByRole("button", { name: new RegExp(`^${todayCopy[language].seePrice}`) }).click();
    const panel = page.getByRole("region", { name: staffWords.request, exact: true });
    await panel.waitFor();
    // Work cannot start yet, and the button says why.
    await button(new RegExp(`^${copy(language, "queueStart")}`)).first().click();
    await page.locator("[data-sonner-toast]").filter({ hasText: staffWords.needs.owner }).waitFor();
    assert.equal((await read()).status, "acknowledged");
    await fits(page);
    await expectAccessible(page, "a Request waiting for the Owner");
    await shot(page, `request-${size}-${language}-staff`);
    // The keyboard alone: open the price, give up, open it again and send it.
    const newPrice = panel.getByRole("button", { name: staffWords.newPrice, exact: true });
    const focused = () => page.evaluate(() => document.activeElement?.closest("section")?.getAttribute("aria-label") ?? document.activeElement?.tagName);
    await newPrice.focus();
    await page.keyboard.press("Enter");
    const amount = panel.getByLabel(staffWords.baht, { exact: true });
    await amount.and(page.locator(":focus")).waitFor();
    await panel.getByRole("button", { name: copy(language, "cancel"), exact: true }).focus();
    await page.keyboard.press("Enter");
    await newPrice.waitFor();
    assert.equal(await focused(), staffWords.request);
    await newPrice.focus();
    await page.keyboard.press("Enter");
    // Save is off, and one line says why.
    await amount.fill("twelve");
    await panel.getByText(staffWords.needBaht, { exact: true }).waitFor();
    await amount.fill("๑๒,500");
    await shot(page, `request-${size}-${language}-price`);
    await page.keyboard.press("Enter");
    await panel.getByText(staffWords.asked, { exact: true }).waitFor();
    assert.equal(await focused(), staffWords.request);

    // The customer reads what, how much and how long, and says yes.
    const quote = (await convex.query(api.quotes.forTicket, { token: owner, ticketId: id, today: Date.now() }))!.quote!;
    await asked.goto(`${baseURL}/customer?project=POS&ticket=${id}&ask=${quote.askId}`);
    await asked.getByText("฿12,500", { exact: true }).waitFor();
    await asked.getByText(priceCopy[language].days(5), { exact: true }).waitFor();
    await fits(asked);
    await expectAccessible(asked, "answering a price");
    await shot(asked, `request-${size}-${language}-answer`);
    await asked.locator("[data-answer-view]").getByRole("button", { name: questionCopy[language].yes, exact: true }).click();
    await asked.getByText(priceCopy[language].saidYes, { exact: true }).waitFor();
    await shot(asked, `request-${size}-${language}-answered`);

    // Both have said yes: the planned day is offered and work starts.
    const offer = panel.getByRole("button", { name: new RegExp(`^${staffWords.planDay("")}`) });
    await offer.click();
    // The page has the new day once the offer is gone.
    await offer.waitFor({ state: "detached" });
    await button(new RegExp(`^${copy(language, "queueResume")}`)).first().click();
    await panel.getByText(staffWords.started, { exact: true }).waitFor();
    const started = await read();
    assert.equal(started.status, "in_progress");
    assert.ok(started.plannedFor);
    await shot(page, `request-${size}-${language}-started`);
    // A new price takes the yes away, and the fourth mark says that work had begun.
    await convex.mutation(api.quotes.write, { token: owner, id, baht: 12_600, days: 5, gets: "A list of sales by day", expectedVersion: (await read()).version });
    await panel.getByText(staffWords.startedEarly, { exact: true }).waitFor();
    await button(copy(language, "detailHistory")).click();
    await page.getByText(quoteHistoryCopy[language].yes).first().waitFor();
    await page.getByText(/฿12,500/).first().scrollIntoViewIfNeeded();
    await shot(page, `request-${size}-${language}-history`);
    assert.deepEqual([...staff.errors, ...customer.errors], []);
  } finally {
    if (id) await convex.mutation(api.tickets.archiveTicket, { token: owner, id, expectedVersion: (await convex.query(api.tickets.getTicket, { token: owner, id }))!.version });
    await staff.context.close();
    await customer.context.close();
  }
}

test("Requests: from the ask to the start of work, on a computer", { timeout: 180_000 }, () => flow("computer", "en"));
test("Requests: from the ask to the start of work, on a phone in Thai", { timeout: 180_000 }, () => flow("phone", "th"));

test("a problem becomes a Request from its menu, and several at once say which one may not start", { timeout: 120_000 }, async () => {
  const { page, token, errors, context } = await open(await browsers.get(), "staff", "en");
  const key = `K${crypto.randomUUID().slice(0, 7)}`.toUpperCase(), words = quoteStaffCopy.en;
  await convex.mutation(api.projects.createProject, { token, key, name: `Kinds ${key}` });
  const add = async (title: string) => (await convex.mutation(api.tickets.createTextTicket, { token, projectKey: key, title, description: "Fixture", requestId: crypto.randomUUID() })).ticket;
  const read = async (id: Id<"tickets">) => (await convex.query(api.tickets.getTicket, { token, id }))!;
  try {
    const wish = await add("A list of sales"), plain = await add("Printer is slow");
    await page.goto(`${baseURL}/staff?project=${key}&ticket=${wish._id}`);
    const kind = (name: string) => page.getByRole("button", { name: `${words.kind} · ${name}`, exact: true });
    const choose = async (from: string, to: string) => {
      await kind(from).click();
      await page.getByRole("menuitemradio", { name: to, exact: true }).click();
      await page.locator("[data-sonner-toast]").filter({ hasText: words.kindSaved }).waitFor();
      await kind(to).and(page.locator(":not([aria-busy])")).waitFor();
    };
    await kind(words.unset).click();
    await page.getByRole("menuitemradio", { name: words.problem, exact: true }).waitFor();
    await expectAccessible(page, "the menu of kinds");
    await shot(page, "request-kinds");
    await page.keyboard.press("Escape");
    await choose(words.unset, words.problem);
    await choose(words.problem, words.request);
    assert.equal((await read(wish._id)).kind, "request");

    await page.goto(`${baseURL}/staff?project=${key}&view=queue`);
    for (const title of ["A list of sales", "Printer is slow"])
      await page.getByRole("listitem").filter({ has: page.getByText(title, { exact: true }) }).getByRole("checkbox").check();
    const bar = page.getByRole("group", { name: tickCopy.en.together, exact: true });
    await bar.getByRole("button", { name: tickCopy.en.status, exact: true }).click();
    await page.getByRole("menuitem", { name: copy("en", "inProgress"), exact: true }).click();
    const notice = page.locator("[data-sonner-toast]").filter({ hasText: formatTicketNumber(wish.ticketNumber, key) });
    await notice.getByText(tickCopy.en.noneChanged, { exact: true }).waitFor();
    assert.match(await notice.innerText(), new RegExp(words.needs.price));
    await shot(page, "request-several");
    assert.deepEqual([(await read(wish._id)).status, (await read(plain._id)).status], ["new", "new"]);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});
