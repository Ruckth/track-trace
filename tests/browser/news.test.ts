// News and versions: a Ticket closed with a version, news written from it, and read by the customer.
// Set STAFF_SHOTS to a directory to also keep screenshots of each screen, on a phone and a computer, light and dark.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { after } from "node:test";
import type { Page } from "playwright";
import { api, internal } from "../../convex/_generated/api";
import { noticeCopy } from "../../src/features/line/notice-copy";
import { customerNewsCopy } from "../../src/features/news/customer-news-copy";
import { versionCopy } from "../../src/features/news/version-copy";
import { staffCopy } from "../../src/lib/staff-copy";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { expectAccessible } from "./a11y";
import { lineGroup, until } from "./line-group";
import { baseURL, convex, copy, open, picture, seed, suiteBrowser, workflowTest as test, type Language } from "./harness";

const browsers = suiteBrowser();
after(() => browsers.close());
const [staffToken, alice] = seed.sessions;
const CHANGED = "The receipt prints the right day now.";

/** A Project of its own with a LINE group and one customer, and an issue of theirs that somebody works on. */
async function project() {
  const { key, projectId, chat } = await lineGroup("V");
  await convex.mutation(api.line.updateChat, { token: staffToken, chatId: chat._id, joinedAt: chat.joinedAt, approve: true, notify: "own", allowCreate: true, displayNameOverride: "Baan Suan" });
  const invite = await convex.mutation(api.identity.createCustomerInvitation, { token: staffToken, projectId, eligibilityConfirmed: true });
  await convex.mutation(api.identity.joinWithInvitation, { token: alice, invitation: invite.secret });
  const id = await convex.mutation(api.tickets.createTicket, { token: alice, requestId: crypto.randomUUID(), projectId, title: "The receipt shows yesterday", description: "", media: [] });
  const { version, ticketNumber } = (await convex.query(api.tickets.getTicket, { token: staffToken, id }))!;
  await convex.mutation(api.tickets.updateTicketStatus, { token: staffToken, id, status: "in_progress", expectedVersion: version });
  return { key, projectId, id, reference: formatTicketNumber(ticketNumber, key) };
}

/** A Ticket nobody outside sees: staff opened it for themselves. */
async function ownTicket(projectId: Awaited<ReturnType<typeof project>>["projectId"], key: string) {
  const id = await convex.mutation(api.tickets.createTicket, { token: staffToken, requestId: crypto.randomUUID(), projectId, title: "Tidy the print queue", description: "", media: [] });
  const { version, ticketNumber } = (await convex.query(api.tickets.getTicket, { token: staffToken, id }))!;
  // Its row's quick action is Resolve once somebody works on it.
  await convex.mutation(api.tickets.updateTicketStatus, { token: staffToken, id, status: "in_progress", expectedVersion: version });
  return { id, reference: formatTicketNumber(ticketNumber, key) };
}

const looks = [{ width: 390, height: 780 }, { width: 1280, height: 900 }].flatMap(viewport =>
  (["light", "dark"] as const).map(colorScheme => ({ viewport, colorScheme })));

/** Every size and colour of what is on screen, and nothing sticks out sideways. */
async function shots(page: Page, name: string) {
  const directory = process.env.STAFF_SHOTS, was = page.viewportSize()!;
  if (directory) mkdirSync(directory, { recursive: true });
  for (const { viewport, colorScheme } of looks) {
    await page.setViewportSize(viewport);
    await page.emulateMedia({ colorScheme });
    await page.waitForTimeout(350);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, `${name} overflows sideways`);
    if (directory) await page.screenshot({ path: path.join(directory, `${name}-${viewport.width}-${colorScheme}.png`) });
  }
  await page.setViewportSize(was);
  await page.emulateMedia({ colorScheme: "light" });
  // Colours fade back before anything is scanned.
  await page.waitForTimeout(350);
}

async function staff(language: Language, device = {}) {
  const f = await open(await browsers.get(), "staff", language, undefined, device);
  await f.page.getByRole("dialog").getByRole("button", { name: copy(language, "closeDialog"), exact: true }).click();
  // A page loads many parts, and this machine is often full.
  f.page.setDefaultNavigationTimeout(30_000);
  return f;
}

test("news and versions: a close picks the version, news starts from it, and the customer reads and closes it", { timeout: 300_000 }, async () => {
  const f = await project();
  await convex.mutation(api.versions.add, { token: staffToken, projectId: f.projectId, name: "26.12.02", day: Date.now() - 86_400_000, note: "Printing" });
  const words = staffCopy.en;
  const empty = `Café Nine ${f.key}`;
  await convex.mutation(api.businesses.create, { token: staffToken, projectId: f.projectId, name: empty });
  const desk = await staff("en");
  try {
    const { page } = desk;
    await page.goto(`${baseURL}/staff?project=${f.key}&view=queue&ticket=${f.id}`);
    await page.getByRole("button", { name: `${copy("en", "queueResolve")} · ${f.reference}`, exact: true }).click();
    const close = page.getByRole("dialog", { name: words.closeTitle(f.reference), exact: true });
    await close.getByLabel(words.closingProblem).fill("The receipt showed yesterday.");
    await close.getByLabel(words.closingChanged).fill(CHANGED);
    const pick = close.getByRole("button", { name: "26.12.02", exact: true });
    await pick.waitFor();
    assert.equal(await pick.getAttribute("aria-pressed"), "false");
    await pick.click();
    await shots(page, "close-with-version");
    await expectAccessible(page, "closing sheet with a version");
    await close.getByRole("button", { name: words.closeSend, exact: true }).click();
    await page.locator("[data-closing]").getByText("Fixed in version 26.12.02").waitFor();
  } finally { await desk.context.close(); }

  for (const language of ["th", "en"] as const) {
    const s = await staff(language);
    try {
      const { page } = s, t = noticeCopy[language], v = versionCopy[language];
      await page.goto(`${baseURL}/staff?project=${f.key}`);
      await page.getByRole("button", { name: staffCopy[language].manageProject, exact: true }).click();
      await page.getByRole("menuitem", { name: staffCopy[language].newsAndVersions, exact: true }).click();
      const tool = page.getByRole("dialog", { name: staffCopy[language].newsAndVersions, exact: true });
      const row = tool.locator('[data-version="26.12.02"]');
      await row.getByText(v.fixed(1)).click();
      await row.getByText(CHANGED).waitFor();
      await row.getByRole("button", { name: `${v.change} 26.12.02`, exact: true }).waitFor();
      await shots(page, `news-page-${language}`);
      await expectAccessible(page, "News and versions");
      await row.getByRole("button", { name: v.writeNews, exact: true }).click();
      const sheet = page.getByRole("dialog", { name: t.writeNews, exact: true });
      // The Project has a group, and news from here still goes to the app alone until LINE is ticked.
      assert.equal(await sheet.getByRole("checkbox", { name: t.toApp, exact: true }).isChecked(), true);
      assert.equal(await sheet.getByRole("checkbox", { name: t.toLine, exact: true }).isChecked(), false);
      assert.equal(await sheet.getByLabel(t.titleEn, { exact: true }).inputValue(), versionCopy.en.newsTitle("26.12.02"));
      assert.match(await sheet.getByLabel(t.textTh, { exact: true }).inputValue(), /The receipt prints the right day now\./);
      const file = sheet.locator('input[type="file"]');
      if (await file.count()) {
        await file.setInputFiles({ name: "picture.png", mimeType: "image/png", buffer: Buffer.from(await picture.arrayBuffer()) });
        await sheet.getByRole("button", { name: t.removePicture, exact: true }).waitFor();
      }
      await sheet.getByRole("button", { name: t.chosen, exact: true }).click();
      const search = sheet.getByRole("combobox", { name: t.who, exact: true });
      // By a person's name too. A customer with nobody who signs in can be chosen, and says so.
      // An earlier test may have put Alice with another customer, whose name then stands here.
      const { customers } = await convex.query(api.businesses.list, { token: seed.sessions[0], projectId: f.projectId });
      const hers = customers.find(customer => customer.people.some(person => person.name === "Alice"))!.name;
      for (const [typed, chosen] of [["Alice", hers], [empty, empty]]) {
        await search.fill(typed);
        await page.getByRole("option", { name: typed }).click();
        await sheet.getByRole("button", { name: t.removeCustomer(chosen), exact: true }).waitFor();
      }
      await sheet.getByText(t.nobodyReads, { exact: true }).waitFor();
      await sheet.getByText(t.chosenCount(2), { exact: true }).waitFor();
      await shots(page, `news-form-${language}`);
      await expectAccessible(page, "news form");
      if (language === "en") {
        await sheet.getByRole("button", { name: t.send, exact: true }).click();
        await tool.getByRole("button", { name: t.takeBack, exact: true }).waitFor({ timeout: 30_000 });
        await shots(page, "news-page-sent");
      }
      assert.deepEqual(s.errors, []);
    } finally { await s.context.close(); }
  }

  const own = await ownTicket(f.projectId, f.key);
  const team = await staff("en");
  try {
    const { page } = team;
    await page.goto(`${baseURL}/staff?project=${f.key}&view=queue&ticket=${own.id}`);
    await page.getByRole("button", { name: `${copy("en", "queueResolve")} · ${own.reference}`, exact: true }).click();
    const ask = page.getByRole("dialog", { name: words.closeTitle(own.reference), exact: true });
    await ask.getByRole("button", { name: "26.12.02", exact: true }).click();
    assert.equal(await ask.getByRole("textbox").count(), 0);
    await shots(page, "resolve-with-version");
    await expectAccessible(page, "resolving a team Ticket with a version");
    await ask.getByRole("button", { name: copy("en", "queueResolve"), exact: true }).click();
    await ask.waitFor({ state: "hidden" });
    await until(async () => {
      const lines = await convex.query(api.closings.forTicket, { token: staffToken, ticketId: own.id });
      return !!lines && "version" in lines && lines.version === "26.12.02";
    }, "the version");
    assert.deepEqual(team.errors, []);
  } finally { await team.context.close(); }

  const title = (language: Language) => versionCopy[language].newsTitle("26.12.02");
  const reader = async (language: Language, look: (page: Page) => Promise<void>) => {
    const c = await open(await browsers.get(), "customer", language, undefined, { viewport: looks[0].viewport });
    try {
      c.page.setDefaultNavigationTimeout(30_000);
      await c.page.goto(`${baseURL}/customer?project=${f.key}`);
      await look(c.page);
      assert.deepEqual(c.errors, []);
    } finally { await c.context.close(); }
  };
  const read = async (page: Page, language: Language) => {
    const dialog = page.getByRole("dialog", { name: title(language), exact: true });
    await dialog.getByText(CHANGED, { exact: false }).waitFor();
    await shots(page, `news-open-${language}`);
    await expectAccessible(page, "a piece of news");
    await dialog.getByRole("button", { name: copy(language, "closeDialog"), exact: true }).click();
  };
  // Opening it reads it, so Thai only looks at the line first.
  await reader("th", async page => {
    await page.locator("[data-news-line]").getByText(title("th")).waitFor();
    await shots(page, "news-line-th");
  });
  await reader("en", async page => {
    const line = page.locator("[data-news-line]");
    await line.getByText(title("en")).waitFor();
    await shots(page, "news-line-en");
    await expectAccessible(page, "customer list with news");
    await line.getByRole("button", { name: title("en") }).click();
    await read(page, "en");
    await line.waitFor({ state: "hidden" });
  });
  await reader("th", async page => {
    const under = page.getByText(`${customerNewsCopy.th.news} (1)`);
    await under.click();
    assert.equal(await page.locator("[data-news-line]").count(), 0);
    await page.getByRole("button", { name: title("th") }).click();
    await read(page, "th");
  });
});
