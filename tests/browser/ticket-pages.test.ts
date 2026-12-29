// A Result in the staff workspace, with the real page Worker on this computer:
// published through the HTTP route, opened over its Ticket, and closed to customers.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after } from "node:test";
import sharp from "sharp";
import type { Id } from "../../convex/_generated/dataModel";
import type { Locator } from "playwright";
import { pageChoices } from "../../shared/page-questions";
import { questionCopy } from "../../src/features/questions/question-copy";
import { api } from "../../convex/_generated/api";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { outsideLine, TEMPLATE_SANDBOX, templateFormData } from "../../shared/ticket-pages";
import { checkContent } from "../check-sample";
import { expectAccessible } from "./a11y";
import { answer, baseURL, convex, copy, fresh, open, openDetailsPart, openPart, seed, suiteBrowser, workflowTest as test, type Language } from "./harness";
import { touchBox } from "./touch";

const browsers = suiteBrowser();
after(() => browsers.close());
const example = new URL("../../scripts/ticket/examples/result/", import.meta.url);

type Content = { template: string; parts: { type: string; sections?: { items: { moves: Record<string, unknown>[] }[] }[] }[] };
/** The steps of the sample Result as a Guide in two sections and two languages. */
function asGuide(content: Content) {
  const steps = content.parts.find(part => part.type === "steps")!.sections!.flatMap(section => section.items), words = (th: string, en: string) => ({ th, en });
  const items = steps.map(({ moves }, index) => ({ do: words(`ทำขั้น ${index + 1}`, `Do part ${index + 1}`), moves: moves.map(({ say: _say, ...move }) => move) }));
  return { ...content, template: "guide", summary: words("ทำตามรูป", "Follow the pictures"), status: undefined, parts: [
    { type: "start", items: [{ label: words("จ่ายเงิน", "Pay"), icon: "wallet", section: "pay" }] },
    { type: "steps", sections: [{ name: words("ตั้งค่า", "Set it up"), items: items.slice(0, 3) }, { id: "pay", name: words("จ่ายเงิน", "Pay"), items: items.slice(3) }] },
  ] };
}

const plans = new URL("../fixtures/page-plans/", import.meta.url);
/** The booking plan: a live design, choices and a price. Its pictures are plain colours. */
async function asPlan() {
  const colour = (background: string) => sharp({ create: { width: 320, height: 240, channels: 3, background } }).png().toBuffer();
  const pictures = await Promise.all(["n-1", "n-2", "n-3", "n-cover"].map(async (name, index) => ({ path: `${name}.png`, bytes: await colour(["#c9a2b4", "#a2b4c9", "#b4c9a2", "#d8c8b0"][index]) })));
  return { content: JSON.parse(await readFile(new URL("booking.json", plans), "utf8")) as object, files: [...pictures, { path: "booking.html", bytes: await readFile(new URL("booking.html", plans)) }] };
}

async function publish(token: string, id: Id<"tickets">, key = crypto.randomUUID(), change: (content: Content) => object = content => content, plan?: Awaited<ReturnType<typeof asPlan>>, replace?: Id<"ticketPages">) {
  const { siteUrl } = await convex.query(api.pages.publishTarget, { token });
  const ticket = (await convex.query(api.tickets.getTicket, { token, id }))!, reference = formatTicketNumber(ticket.ticketNumber, ticket.projectKey);
  const names = ["before.avif", "pay.avif", "settings.avif", "slip.avif"];
  // A name of its own, so what an earlier test left on the Ticket is never mistaken for this page.
  const title = `Deposits ${crypto.randomUUID().slice(0, 8)}`;
  const files = plan?.files ?? await Promise.all(names.map(async path => ({ path, bytes: await readFile(new URL(path, example)) })));
  const content = plan?.content ?? change(JSON.parse(await readFile(new URL("result.json", example), "utf8")) as Content);
  const body = templateFormData(JSON.stringify({ ...content, title }), files.map(({ path, bytes }) => ({ path, blob: new Blob([new Uint8Array(bytes)]) })));
  const response = await fetch(`${siteUrl}/v1/tickets/${reference}/pages`, { method: "POST", body, headers: { Authorization: `Bearer ${await fresh(token)}`, "Idempotency-Key": key, ...(replace ? { "X-Ticket-Page-Replace": replace } : {}) } });
  const page = await response.json() as { pageId: Id<"ticketPages">; appUrl: string; code?: string };
  assert.equal(response.status, 201, JSON.stringify(page));
  return { ...page, title, reference, project: ticket.projectKey };
}

/** Playwright's own service-worker probe cannot run inside the locked frame (see hostedPageErrors). */
const real = (errors: string[]) => errors.filter(message => !/Service worker is disabled because the context is sandboxed/.test(message));
for (const [language, viewport] of [["en", { width: 1280, height: 800 }], ["th", { width: 390, height: 844 }]] as const satisfies [Language, object][]) {
  test(`staff open a Result over its Ticket and Back closes it (${language})`, async () => {
    const { page, context, token, errors } = await open(await browsers.get(), "staff", language, undefined, { viewport });
    try {
      const id = seed.tickets[1], published = await publish(token, id), { title } = published;
      await page.goto(`${baseURL}/staff?project=${published.project}&view=queue&ticket=${id}`);
      const detail = page.locator("#staff-ticket-detail");
      const pages = await openPart(detail, copy(language, "pagesTitle"));
      const row = pages.getByRole("listitem").filter({ hasText: title });
      await row.getByText(copy(language, "pageStaffOnly")).waitFor();
      // From the top: a button that is half scrolled under the fixed bar would count as too small.
      await pages.evaluate(part => { for (let area = part.parentElement; area; area = area.parentElement) area.scrollTop = 0; });
      await expectAccessible(page, `page rows ${language}`);
      await row.getByRole("button", { name: copy(language, "openPageNamed", { name: title }), exact: true }).click();

      const viewer = page.getByRole("dialog", { name: title });
      await viewer.waitFor();
      const frame = viewer.locator("iframe");
      assert.equal(await frame.getAttribute("sandbox"), TEMPLATE_SANDBOX);
      const shown = viewer.frameLocator("iframe");
      await shown.getByRole("heading", { level: 1, name: title }).waitFor();
      // Every picture arrives through the Worker, also the ones the first pass did not wait for.
      await shown.locator("img").first().waitFor();
      // The same page may also be loaded out of sight, so ask for the frame on the screen.
      const inside = (await (await frame.elementHandle())!.contentFrame())!;
      await inside.waitForFunction(() => [...document.images].filter(image => image.src).every(image => { image.loading = "eager"; return image.complete && image.naturalWidth > 0; }));
      const box = (await frame.boundingBox())!;
      assert.ok(box.width >= viewport.width - 2 && box.height > viewport.height - 80, `the page takes the screen: ${JSON.stringify(box)}`);
      assert.match(page.url(), /[?&]page=/);

      await page.goBack();
      await viewer.waitFor({ state: "hidden" });
      await detail.getByRole("heading", { level: 2 }).waitFor();
      await page.goForward();
      await viewer.waitFor();
      await page.keyboard.press("Escape");
      await viewer.waitFor({ state: "hidden" });
      await detail.waitFor();
      assert.doesNotMatch(page.url(), /[?&]page=/);

      // The address the command prints opens the same page.
      await page.goto(published.appUrl.replace(/^https?:\/\/[^/]+/, baseURL));
      await page.getByRole("dialog", { name: title }).waitFor();
      await page.getByRole("dialog", { name: title }).getByRole("button", { name: copy(language, "closeDialog") }).click();
      await page.getByRole("dialog", { name: title }).waitFor({ state: "hidden" });
      // On a computer that address opens the Board, where the Ticket is a dialog of its own. It stays.
      await (language === "en" ? page.getByRole("dialog", { name: published.reference }) : detail).waitFor();
      await page.goto(`${baseURL}/staff?project=${published.project}&view=queue&ticket=${id}`);

      // Taken away: the open page's address ends, and a new one is refused.
      // The page loaded again, so its parts have other ids than before.
      const pagesNow = await openPart(detail, copy(language, "pagesTitle"));
      await pagesNow.getByRole("button", { name: copy(language, "removePageNamed", { name: title }), exact: true }).click();
      await answer(page, copy(language, "removePage"), "confirm");
      await page.getByText(copy(language, "pageRemoved")).waitFor();
      assert.equal(await convex.mutation(api.pages.openPage, { token, id, pageId: published.pageId }), null);
      await page.goto(published.appUrl.replace(/^https?:\/\/[^/]+/, baseURL));
      await page.getByRole("dialog", { name: copy(language, "pagesTitle"), exact: true }).getByText(copy(language, "pageUnavailable")).waitFor();
      assert.deepEqual(real(errors), []);
    } finally { await context.close(); }
  });
}

test("staff open a Check, see what is left and go back with one press", async () => {
  const { page, context, token, errors } = await open(await browsers.get(), "staff", "en", undefined, { viewport: { width: 390, height: 844 } });
  try {
    const id = seed.tickets[1], published = await publish(token, id, undefined, () => checkContent()), { title } = published;
    await page.goto(`${baseURL}/staff?project=${published.project}&ticket=${id}&page=${published.pageId}`);
    const viewer = page.getByRole("dialog", { name: title }), shown = viewer.frameLocator("iframe");
    await shown.getByText("22 problems found").waitFor();
    await shown.getByRole("button", { name: "After fixes" }).click();
    await shown.getByText("3 left of 22").waitFor();
    await viewer.getByRole("button", { name: "Back to the Ticket" }).click();
    await viewer.waitFor({ state: "hidden" });
    await page.locator("#staff-ticket-detail").waitFor();
    assert.deepEqual(real(errors), []);
  } finally { await context.close(); }
});

test("a page that is open changes to its new version, for the customer too, and its link stays", async () => {
  const staff = seed.sessions[0], id = seed.tickets[1], first = await publish(staff, id);
  const share = (audience: "customer" | "link") => convex.mutation(api.pages.sharePage, { token: staff, id, pageId: first.pageId, audience, requestId: crypto.randomUUID() });
  await share("customer");
  const link = (await share("link")).page.url!;
  const { page, context, errors } = await open(await browsers.get(), "customer", "en", undefined, { viewport: { width: 390, height: 844 } });
  try {
    await page.goto(`${baseURL}/customer?project=${first.project}&ticket=${id}&page=${first.pageId}`);
    const shown = page.getByRole("dialog", { name: first.title }).frameLocator("iframe");
    await shown.getByRole("heading", { name: first.title }).waitFor();
    const second = await publish(staff, id, undefined, undefined, undefined, first.pageId);
    assert.equal(second.pageId, first.pageId);
    const newer = page.getByRole("dialog", { name: second.title }).frameLocator("iframe");
    await newer.getByRole("heading", { name: second.title }).waitFor();
    await newer.locator(".lay.on img").first().evaluate((image: HTMLImageElement) => image.decode());
    // The address that was given out shows the new one as well. The Worker may remember the old one for a moment.
    const other = await context.newPage();
    for (const ends = Date.now() + 20_000; ; await other.waitForTimeout(500)) {
      await other.goto(link);
      if (await other.getByRole("heading", { name: second.title }).count() || Date.now() > ends) break;
    }
    assert.equal(await other.getByRole("heading", { name: second.title }).count(), 1);
    assert.deepEqual(real(errors), []);
  } finally { await context.close(); }
});

test("a customer sees no trace of a Result that only staff can open", async () => {
  const staff = seed.sessions[0], id = seed.tickets[1];
  // A page an earlier test shared is loaded ahead for this customer, in a frame of its own.
  for (const old of await convex.query(api.pages.listTicketPages, { token: staff, id })) if (old.template) await convex.mutation(api.pages.revokeTicketPage, { token: staff, pageId: old._id });
  const published = await publish(staff, id), { title } = published;
  const { page, context, token, errors } = await open(await browsers.get(), "customer");
  try {
    assert.deepEqual((await convex.query(api.pages.listTicketPages, { token, id })).filter(row => row._id === published.pageId), []);
    assert.equal(await convex.mutation(api.pages.openPage, { token, id, pageId: published.pageId }), null);
    await page.goto(`${baseURL}/customer?project=${published.project}&ticket=${id}&page=${published.pageId}`);
    const detail = page.locator("#customer-ticket-detail");
    await detail.waitFor();
    // The address says that nothing opens here, and not what it was.
    const closed = page.getByRole("dialog", { name: copy("en", "pagesTitle", undefined, "customer") });
    await closed.getByText(copy("en", "pageUnavailable", undefined, "customer")).waitFor();
    assert.equal(await page.getByText(title).count(), 0);
    await closed.getByRole("button", { name: copy("en", "closeDialog", undefined, "customer") }).click();
    await openDetailsPart(page, copy("en", "pagesTitle", undefined, "customer"));
    await detail.getByText(copy("en", "customerPagesHint", undefined, "customer")).waitFor();
    assert.equal(await detail.getByText(title).count(), 0);
    assert.equal(await page.locator("iframe").count(), 0);
    assert.deepEqual(real(errors), []);
  } finally { await context.close(); }
});

const WORDS = {
  en: { share: "Share", customer: /^The customer/, confirm: "Share", stop: "Don’t send", staff: /^Only staff/, takeBack: "Take back", takenBack: "Only staff can open the page now", state: "Customer can open", shared: "Page shared", link: /^Anyone with the link/, more: "More", failed: /Couldn’t open the share menu/, sendTo: "Send the link", email: "Email", copy: "Copy", seeChange: "See what changed", isItFixed: "Is it fixed?", fixedYes: "Yes" },
  th: { share: "แชร์", customer: /^ลูกค้า/, confirm: "แชร์", stop: "เลิกส่ง", staff: /^เฉพาะเจ้าหน้าที่/, takeBack: "เลิกแชร์", takenBack: "ตอนนี้เปิดได้เฉพาะเจ้าหน้าที่", state: "ลูกค้าเปิดได้", shared: "แชร์หน้าแล้ว", link: /^ทุกคนที่มีลิงก์/, more: "อื่น ๆ", failed: /เปิดเมนูแชร์ไม่ได้/, sendTo: "ส่งลิงก์", email: "อีเมล", copy: "คัดลอก", seeChange: "ดูว่าเปลี่ยนอะไร", isItFixed: "ใช้ได้แล้วไหม", fixedYes: "ได้แล้ว" },
} as const;

for (const language of ["en", "th"] as const) {
  test(`a Result is shared after a moment, opened by its customer on a phone, and taken back (${language})`, { timeout: 90_000 }, async () => {
    const words = WORDS[language], browser = await browsers.get(), id = seed.tickets[1], staffToken = seed.sessions[0];
    // Pages of earlier tests would be the newest one.
    for (const old of await convex.query(api.pages.listTicketPages, { token: staffToken, id })) if (old.template) await convex.mutation(api.pages.revokeTicketPage, { token: staffToken, pageId: old._id });
    const published = await publish(staffToken, id), { title } = published, shareName = `${words.share} ${title}`;
    const staff = await open(browser, "staff", language, undefined, { viewport: { width: 1280, height: 800 } });
    const customer = await open(browser, "customer", language, undefined, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const said = (key: Parameters<typeof copy>[1], values?: Record<string, string>) => copy(language, key, values, "customer");
      const thread = async () => (await convex.query(api.conversations.page, { token: customer.token, id, paginationOpts: { numItems: 30, cursor: null } })).page.filter(item => item.link?.kind === "page" && item.link.pageId === published.pageId).length;
      await customer.page.goto(`${baseURL}/customer?project=${published.project}&ticket=${id}`);
      const issue = customer.page.locator("#customer-ticket-detail");
      await issue.getByRole("heading", { level: 2 }).waitFor();

      await staff.page.goto(`${baseURL}/staff?project=${published.project}&view=queue&ticket=${id}`);
      const detail = staff.page.locator("#staff-ticket-detail");
      const pages = await openPart(detail, copy(language, "pagesTitle"));
      const row = pages.getByRole("listitem").filter({ hasText: title });
      const share = async () => {
        await row.getByRole("button", { name: shareName, exact: true }).click();
        const dialog = staff.page.getByRole("dialog");
        assert.ok(await dialog.getByRole("radio", { name: words.customer }).isChecked(), "the customer comes first");
        return dialog;
      };
      const first = await share();
      await expectAccessible(staff.page, `share dialog ${language}`);
      await first.getByRole("button", { name: words.confirm, exact: true }).click();
      // Stopped in time: nobody was told.
      await row.getByRole("button", { name: words.stop }).click();
      await row.getByRole("button", { name: shareName, exact: true }).waitFor();
      assert.equal(await thread(), 0);
      assert.equal(await convex.mutation(api.pages.openPage, { token: customer.token, id, pageId: published.pageId }), null);

      await (await share()).getByRole("button", { name: words.confirm, exact: true }).click();
      await row.getByText(words.state).waitFor({ timeout: 15_000 });
      assert.equal(await thread(), 1);

      // Only a public link can go to another app. Choosing the radio alone grants no access.
      const apps = staff.page.getByRole("dialog").getByRole("group", { name: words.sendTo });
      const dialog = await share();
      assert.equal(await apps.count(), 0);
      await dialog.getByRole("radio", { name: words.link }).check();
      assert.equal(await apps.count(), 0);
      await staff.page.evaluate(() => {
        navigator.canShare = data => !!data?.url;
        navigator.share = () => Promise.reject(new DOMException("", "NotAllowedError"));
      });
      await dialog.getByRole("button", { name: words.confirm, exact: true }).click();
      await staff.page.getByRole("button", { name: words.sendTo, exact: true }).click();
      await apps.waitFor();
      const current = (await convex.query(api.pages.listTicketPages, { token: staffToken, id })).find(page => page._id === published.pageId)!;
      const url = outsideLine(current.url!);
      const href = async (name: string) => new URL((await apps.getByRole("link", { name }).getAttribute("href"))!);
      const [whatsapp, email] = [await href("WhatsApp"), await href(words.email)];
      assert.equal(await apps.getByRole("link", { name: "LINE" }).count(), 0);
      assert.equal(whatsapp.searchParams.get("text"), `${title}\n${url}`);
      assert.ok(email.protocol === "mailto:" && email.searchParams.get("subject") === title && email.searchParams.get("body") === url);
      await expectAccessible(staff.page, `share with an app ${language}`);
      await staff.context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(baseURL).origin });
      await staff.page.evaluate(() => navigator.clipboard.writeText("keep this"));
      await apps.getByRole("button", { name: words.more, exact: true }).click();
      await staff.page.getByText(words.failed).waitFor();
      assert.equal(await staff.page.evaluate(() => navigator.clipboard.readText()), "keep this");
      await apps.getByRole("button", { name: words.copy, exact: true }).click();
      assert.equal(await staff.page.evaluate(() => navigator.clipboard.readText()), url);
      await staff.page.getByText(copy(language, "linkCopied")).waitFor();
      await dialog.getByRole("radio", { name: words.customer }).check();
      assert.equal(await apps.count(), 0);
      await dialog.getByRole("button", { name: words.confirm, exact: true }).click();
      await row.getByText(words.state).waitFor();
      assert.equal(await thread(), 1);

      // The customer gets it without a reload, in a message with a picture and one large button.
      const message = issue.locator("[data-message-id]").filter({ hasText: title });
      const button = message.getByRole("button", { name: said("openPageNamed", { name: title }), exact: true });
      await button.waitFor();
      assert.ok(await message.locator("img").evaluate((image: HTMLImageElement) => image.decode().then(() => image.naturalWidth === 144)));
      assert.ok((await touchBox(button)).height >= 44);
      await expectAccessible(customer.page, `shared page message ${language}`);
      // While the message is being read, the page is loaded out of sight.
      const ahead = customer.page.locator("iframe[data-page-ahead]");
      await ahead.waitFor({ state: "attached" });
      const address = (await ahead.getAttribute("src"))!;
      await button.tap();
      const viewer = customer.page.getByRole("dialog", { name: title });
      const shown = viewer.frameLocator("iframe");
      await shown.getByRole("heading", { level: 1, name: title }).waitFor();
      assert.equal((await viewer.locator("iframe").getAttribute("src"))!.split("#")[0], address);
      await expectAccessible(customer.page, `open page ${language}`);
      assert.ok(await customer.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

      // Print is allowed from inside the locked frame.
      const inside = (await (await viewer.locator("iframe").elementHandle())!.contentFrame())!;
      assert.ok(await inside.evaluate(() => new Promise<boolean>(resolve => { addEventListener("beforeprint", () => resolve(true)); setTimeout(() => resolve(false), 3000); print(); })), "print opens");

      await customer.page.goBack();
      await viewer.waitFor({ state: "hidden" });
      await button.waitFor();
      assert.doesNotMatch(customer.page.url(), /[?&]page=/);

      // Done: the result is one tap away from "Is it fixed?", and the question is under the page.
      const before = (await convex.query(api.tickets.getTicket, { token: staffToken, id }))!;
      await convex.mutation(api.tickets.updateTicketStatus, { token: staffToken, id, expectedVersion: before.version, status: "done" });
      await issue.getByRole("group", { name: words.isItFixed }).getByRole("button", { name: words.seeChange }).tap();
      await viewer.getByRole("group", { name: words.isItFixed }).getByRole("button", { name: words.fixedYes, exact: true }).tap();
      await viewer.getByText(words.isItFixed).waitFor({ state: "hidden" });
      await expectAccessible(customer.page, `answered under the page ${language}`);
      assert.equal((await convex.query(api.tickets.getTicket, { token: staffToken, id }))!.customerCheck, "confirmed");

      // Taken back while it is open: the message stays and says so, and nobody was told a second time.
      const shared = await (async () => { await row.getByRole("button", { name: shareName, exact: true }).click(); return staff.page.getByRole("dialog"); })();
      await shared.getByRole("radio", { name: words.staff }).check();
      await shared.getByRole("button", { name: words.takeBack, exact: true }).click();
      await staff.page.getByText(words.takenBack).waitFor();
      await row.getByText(copy(language, "pageStaffOnly")).waitFor();
      await viewer.getByRole("button", { name: said("closeDialog") }).tap();
      await issue.getByText(said("threadPageUnavailable")).first().waitFor();
      assert.equal(await ahead.count(), 0);
      // Undo opens it again, silently.
      await staff.page.getByRole("button", { name: copy(language, "undo") }).click();
      await row.getByText(words.state).waitFor();
      await button.waitFor();
      assert.equal(await thread(), 1);
      assert.deepEqual([...real(staff.errors), ...real(customer.errors)], []);
    } finally {
      await staff.context.close(); await customer.context.close();
      const row = (await convex.query(api.tickets.getTicket, { token: staffToken, id }))!;
      if (row.status === "done") await convex.mutation(api.tickets.updateTicketStatus, { token: staffToken, id, expectedVersion: row.version, status: "in_progress" });
    }
  });
}

test("a Guide opens in the app's language and colours, comes back to the same step, and leads to a new issue", { timeout: 90_000 }, async () => {
  const id = seed.tickets[1], staffToken = seed.sessions[0], published = await publish(staffToken, id, undefined, asGuide), { title } = published;
  await convex.mutation(api.pages.sharePage, { token: staffToken, id, pageId: published.pageId, audience: "customer", requestId: crypto.randomUUID(), silent: true });
  const { page, context, errors } = await open(await browsers.get(), "customer", "en", undefined, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  try {
    await page.emulateMedia({ colorScheme: "dark" });
    const address = `${baseURL}/customer?project=${published.project}&ticket=${id}&page=${published.pageId}`;
    await page.goto(address);
    const viewer = page.getByRole("dialog", { name: title }), shown = viewer.frameLocator("iframe"), at = async (words: string) => {
      const step = shown.locator(".cap .n");
      await step.waitFor();
      // Both languages are in the page; only the words on the screen count.
      for (const end = Date.now() + 10_000; !(await step.innerText().catch(() => "")).startsWith(words);) { assert.ok(Date.now() < end, `${await step.innerText()} instead of ${words}`); await page.waitForTimeout(50); }
    };
    await at("1/5");
    const root = shown.locator("html"), look = () => root.evaluate((html: HTMLElement) => [html.lang, html.dataset.theme, getComputedStyle(document.body).backgroundColor]);
    assert.deepEqual(await look(), ["en", "dark", "rgb(15, 21, 36)"], "the app follows the phone, and the page follows the app");
    await page.emulateMedia({ colorScheme: "light" });
    await page.reload();
    await at("1/5");
    assert.deepEqual(await look(), ["en", "light", "rgb(255, 255, 255)"]);

    // The shortcut jumps to its section, and the app remembers the place.
    await shown.getByRole("link", { name: "Pay" }).tap();
    await at("4/5 · Pay");
    await shown.getByRole("button", { name: "ไทย" }).tap();
    await shown.getByText("ทำขั้น 4").first().waitFor();
    await page.waitForFunction(() => Object.values(localStorage).some(value => value.includes('"language":"th"')));
    await page.reload();
    await at("4/5 · จ่ายเงิน");
    assert.equal(await root.getAttribute("lang"), "th", "the language the reader chose on this page");
    // A link can name a step. After the end it starts from the beginning.
    await page.goto(`${address}&step=2`);
    await at("2/5");
    await shown.getByRole("button", { name: /^ขั้นที่ 5/ }).tap();
    await at("5/5");
    await page.waitForFunction(() => !(localStorage.getItem("track-ease.pages") ?? "").includes('"step"'));
    await page.goto(address);
    await at("1/5");

    // A picture that fails asks the app for more time first.
    let broken = true;
    await context.route(/\/p\/[^/]+\/[0-9a-f]{16}\.avif/, route => broken ? route.abort() : route.fallback());
    await page.reload();
    await at("1/5");
    await shown.getByRole("button", { name: /^ขั้นที่ 5/ }).tap();
    const retry = shown.getByRole("button", { name: "แตะเพื่อลองใหม่" });
    await retry.waitFor();
    broken = false;
    const start = Date.now();
    await retry.tap();
    await retry.waitFor({ state: "hidden" });
    await shown.locator(".lay.on img").evaluate((image: HTMLImageElement) => new Promise<void>(done => { if (image.naturalWidth) done(); else image.onload = () => done(); }));
    assert.ok(Date.now() - start < 4500, "the app answered, so the page did not wait for its own limit");

    await viewer.getByRole("button", { name: copy("en", "newTicket", undefined, "customer"), exact: true }).tap();
    const form = page.getByRole("dialog", { name: copy("en", "newTicket", undefined, "customer") });
    await form.waitFor();
    await page.goBack();
    await form.waitFor({ state: "hidden" });
    // On a computer the form stands beside the list, but a page covers both.
    await page.setViewportSize({ width: 1280, height: 800 });
    await viewer.getByRole("button", { name: copy("en", "newTicket", undefined, "customer"), exact: true }).click();
    await form.waitFor();
    assert.ok(await form.evaluate(element => { const { x, y, width } = element.getBoundingClientRect(); return element.contains(document.elementFromPoint(x + width / 2, y + 20)); }), "in front of the page");
    assert.deepEqual(real(errors).filter(message => !/ERR_FAILED/.test(message)), []);
  } finally { await context.close(); }
});

for (const [language, viewport] of [["th", { width: 390, height: 844 }], ["en", { width: 1280, height: 800 }]] as const satisfies [Language, object][]) test(`a Plan plays inside the app, and a link to its price asks twice (${language})`, async () => {
  const { page, context, token, errors } = await open(await browsers.get(), "staff", language, undefined, { viewport });
  try {
    const id = seed.tickets[1], published = await publish(token, id, undefined, undefined, await asPlan()), { title } = published;
    await page.goto(published.appUrl.replace(/^https?:\/\/[^/]+/, baseURL));
    const viewer = page.getByRole("dialog", { name: title }), shown = viewer.frameLocator("iframe");
    await shown.locator(".dcap .n", { hasText: /^1\/6/ }).waitFor();
    // Two locked frames deep, under the headers of the real page Worker.
    const design = shown.locator(".dev.ph iframe").contentFrame();
    await design.getByText("Mali Nails").first().waitFor();
    assert.ok(await design.locator("img").first().evaluate((image: HTMLImageElement) => image.decode().then(() => image.naturalWidth > 0)));
    await shown.locator('fieldset[data-question="how"] label', { has: page.locator('[value="qr"]') }).click();
    await design.getByText("Scan to pay").waitFor();
    if (language === "th") await shown.locator(".live").evaluate(async live => { live.scrollIntoView({ block: "start" }); const high = live.querySelector(".lead2")!.getBoundingClientRect().bottom - live.getBoundingClientRect().top; if (high > innerHeight) throw new Error(`${high} points high in ${innerHeight}`); });
    await viewer.getByRole("button", { name: copy(language, "closeDialog") }).click();
    await viewer.waitFor({ state: "hidden" });

    await page.goto(`${baseURL}/staff?project=${published.project}&view=queue&ticket=${id}`);
    const pages = await openPart(page.locator("#staff-ticket-detail"), copy(language, "pagesTitle"));
    await pages.getByRole("listitem").filter({ hasText: title }).getByRole("button", { name: `${WORDS[language].share} ${title}`, exact: true }).click();
    const dialog = page.getByRole("dialog"), warning = dialog.getByRole("status").filter({ hasText: language === "th" ? "หน้านี้มีราคา" : "This page shows a price" });
    await dialog.getByRole("radio", { name: WORDS[language].customer }).waitFor();
    assert.equal(await warning.count(), 0, "the customer may see their price");
    await dialog.getByRole("radio", { name: language === "th" ? /ลิงก์/ : /link/i }).check();
    await warning.waitFor();
    await expectAccessible(page, `share a price ${language}`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(real(errors), []);
  } finally { await context.close(); }
});

for (const [language, viewport] of [["en", { width: 390, height: 844 }], ["th", { width: 1280, height: 800 }]] as const satisfies [Language, object][]) test(`a customer tries a Plan while answering its questions (${language})`, { timeout: 120_000 }, async () => {
  const phone = viewport.width < 600, [staffToken, alice] = seed.sessions, words = questionCopy[language], pageWords = WORDS[language];
  // An issue of its own: the answers move it, and other tests count what waits.
  const { projectId } = (await convex.query(api.tickets.getTicket, { token: staffToken, id: seed.tickets[1] }))!;
  const id = await convex.mutation(api.tickets.createTicket, { token: alice, projectId, title: `Deposits please ${language}`, description: "Can customers pay first?", media: [], requestId: crypto.randomUUID() });
  const published = await publish(staffToken, id, undefined, undefined, await asPlan()), { title } = published;
  await convex.mutation(api.pages.sharePage, { token: staffToken, id, pageId: published.pageId, audience: "customer", requestId: crypto.randomUUID() });
  const { page, context, errors } = await open(await browsers.get(), "customer", language, undefined, { viewport, ...(phone ? { hasTouch: true, isMobile: true } : {}) });
  const staff = await open(await browsers.get(), "staff", language, undefined, { viewport: { width: 1280, height: 800 } });
  try {
    await page.goto(`${baseURL}/customer?project=${published.project}&ticket=${id}`);
    const issue = page.locator("#customer-ticket-detail"), message = issue.locator("[data-message-id]").filter({ hasText: title });
    // One message for both: the page, and how many questions wait.
    await message.getByText(words.manyQuestions.replace("{n}", "5")).waitFor();
    assert.equal(await issue.locator("[data-message-id]").count(), 1);
    await expectAccessible(page, `plan message ${language}`);
    await message.getByRole("button", { name: words.open, exact: true }).click();

    const view = page.locator("[data-answer-view]"), pane = view.locator("[data-answer-page]"), shown = pane.locator("iframe").contentFrame(), design = shown.locator(".dev.ph iframe").contentFrame();
    const choice = (label: string) => view.locator("label[data-slot=choice]").filter({ hasText: label }), press = (name: string) => view.getByRole("button", { name, exact: true }).click();
    const question = (text: string) => view.getByRole("heading", { name: text, exact: true }).waitFor();
    await question("Which services take a deposit?");
    await design.getByText("Choose a service").waitFor();
    // The design and the whole question are on the screen together.
    const place = async (target: Locator) => (await target.boundingBox())!;
    const box = await place(pane), below = await place(choice("All"));
    if (phone) assert.ok(box.y + box.height <= below.y && below.y + below.height < 780, "the design above, the answers in reach");
    else assert.ok(box.x === 0 && box.width > 800 && box.height === 800 && below.x > box.width, "the whole page beside the question");
    assert.equal(await shown.locator("[data-part=decisions]").isVisible(), false, "it is asked once");
    await expectAccessible(page, `answering a plan ${language}`);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    await choice("All").click();
    // The answer first shows what it does; the next question waits for the reader.
    await page.waitForTimeout(900);
    await question("Which services take a deposit?");
    await press(words.next);
    await question("How do customers pay it?");
    await design.getByText("Pay the deposit").waitFor();
    await choice("QR code").click();
    await design.getByText("Scan to pay").waitFor();
    // "Not sure" is an answer too, and shows the plan as it was proposed.
    await choice(words.unsure).click();
    await design.getByText("Pay the deposit").waitFor();
    await choice("QR code").click();
    await design.getByText("Scan to pay").waitFor();
    await press(words.next);
    await question("How much?");
    if (phone) {
      // Writing needs the room of the design for the keyboard.
      await choice(words.other).click();
      await view.locator("textarea, input:not([type=radio], [type=checkbox])").first().fill("300");
      await pane.waitFor({ state: "hidden" });
      await choice("Half the price").click();
      await pane.waitFor();
      await press(language === "th" ? "ดูแผนทั้งหมด" : "Show the whole plan");
      await shown.getByRole("heading", { level: 1, name: title }).waitFor();
      await press(language === "th" ? "กลับไปที่คำถาม" : "Back to the question");
      await question("How much?");
    } else await choice("Half the price").click();
    await press(words.next);
    await choice("Leaf").click();
    await press(words.next);
    await choice("QR payment").click();
    await shown.locator(".bigp", { hasText: "฿32,100" }).waitFor();
    await choice("LINE reminder").click();
    await shown.locator(".bigp", { hasText: "฿38,520" }).waitFor();
    await choice("LINE reminder").click();
    await shown.locator(".bigp", { hasText: "฿32,100" }).waitFor();
    await press(words.send);
    await view.getByText(words.sent, { exact: true }).waitFor();
    await expectAccessible(page, `answered a plan ${language}`);

    // Changed later: the price of the new choice, and Send again.
    await press(words.change);
    await question("Which services take a deposit?");
    await view.getByRole("button", { name: words.questionNumber.replace("{n}", "5") }).click();
    await choice("Support").click();
    await shown.locator("[data-line=month]", { hasText: "฿900" }).waitFor();
    await press(words.send);
    await view.getByText(words.sent, { exact: true }).waitFor();
    const [ask] = await convex.query(api.asks.forTicket, { token: staffToken, ticketId: id });
    assert.deepEqual(pageChoices(ask.questions!, ask.answers!), { answers: { which: "all", how: "qr", much: "half", look: "leaf" }, extras: ["qr", "care"] });

    // The page now shows what was chosen, to the customer and to staff.
    await page.goto(`${baseURL}/customer?project=${published.project}&ticket=${id}&page=${published.pageId}`);
    const viewer = page.getByRole("dialog", { name: title }), theirs = viewer.locator("iframe").contentFrame();
    await theirs.locator(".it[data-id=care]:not(.off)").waitFor();
    assert.equal(await theirs.locator("[data-part=decisions]").isVisible(), false);
    await viewer.getByRole("button", { name: language === "th" ? "ดูคำตอบของคุณ" : "See your answers" }).click();
    await view.getByText("QR code").waitFor();
    await staff.page.goto(published.appUrl.replace(/^https?:\/\/[^/]+/, baseURL));
    const staffViewer = staff.page.getByRole("dialog", { name: title });
    await staffViewer.locator("iframe").contentFrame().locator(".it[data-id=care]:not(.off)").waitFor();

    // An answer stands on this page, so the page stays.
    await staffViewer.getByRole("button", { name: `${pageWords.share} ${title}`, exact: true }).click();
    const dialog = staff.page.getByRole("dialog").last();
    await dialog.getByRole("radio", { name: pageWords.staff }).check();
    await dialog.getByRole("button", { name: pageWords.takeBack, exact: true }).click();
    await staff.page.getByText(copy(language, "pageAnswered")).waitFor();
    assert.deepEqual([...real(errors), ...real(staff.errors)], []);
  } finally { await context.close(); await staff.context.close(); await convex.mutation(api.tickets.archiveTicket, { token: staffToken, id, expectedVersion: (await convex.query(api.tickets.getTicket, { token: staffToken, id }))!.version }); }
});
