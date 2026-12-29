// Notes only the team sees: written beside the reply with their own words, `@` names somebody, the
// alert opens the note, and the customer never sees it. STAFF_SHOTS=<folder> keeps pictures.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { after } from "node:test";
import type { Page } from "playwright";
import { api } from "../../convex/_generated/api";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { expectAccessible } from "./a11y";
import { baseURL, convex, copy, open, seed, suiteBrowser, workflowTest as test, type Language } from "./harness";

const browsers = suiteBrowser();
after(() => browsers.close());
const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const loaded = { waitUntil: "domcontentloaded", timeout: 30_000 } as const;
const words = {
  en: { note: "Team note", reply: "Reply", save: "Save note", edit: "Edit", remove: "Delete", saveEdit: "Save", undo: "Undo", edited: "Edited", why: "Named you in a team note" },
  th: { note: "โน้ตทีม", reply: "ตอบกลับ", save: "บันทึกโน้ต", edit: "แก้ไข", remove: "ลบ", saveEdit: "บันทึก", undo: "เลิกทำ", edited: "แก้ไขแล้ว", why: "แท็กคุณในโน้ตทีม" },
};

async function shot(page: Page, name: string) {
  const directory = process.env.STAFF_SHOTS;
  if (!directory) return;
  mkdirSync(directory, { recursive: true });
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(directory, `${name}.png`) });
}
const fits = async (page: Page) => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, "page overflows sideways");

async function flow(language: Language, device: typeof phone | Record<string, never>) {
  const w = words[language], secret = `Spare key is with Nok ${crypto.randomUUID().slice(0, 8)}`;
  const id = (await convex.mutation(api.tickets.createTextTicket, { token: seed.sessions[1], projectKey: "POS", title: `Printer at Rim Nam Dental ${language}`,
    description: "Nothing prints since this morning", requestId: crypto.randomUUID() })).ticket._id;
  const address = `${baseURL}/staff?project=POS&ticket=${id}`;
  const browser = await browsers.get();
  const staff = await open(browser, "staff", language, undefined, device);
  const { page } = staff;
  await page.goto(address, loaded);
  const chat = page.locator("[data-chat]");
  const tab = (name: string) => chat.getByRole("group").getByRole("button", { name, exact: true });
  await tab(w.reply).waitFor({ timeout: 30_000 });
  assert.equal(await tab(w.reply).getAttribute("aria-pressed"), "true");

  // Each box keeps its own words, and a note has no Send.
  const reply = chat.locator("textarea");
  await reply.fill("We are on it");
  await tab(w.note).click();
  const box = chat.getByRole("textbox", { name: w.note });
  await box.waitFor();
  assert.equal(await box.inputValue(), "");
  await box.pressSequentially(`${secret} @Local S`);
  await page.getByRole("option", { name: "Local Staff" }).waitFor();
  await shot(page, `note-mention-${language}`);
  await box.press("Enter");
  assert.match(await box.inputValue(), /@Local Staff $/);
  await tab(w.reply).click();
  assert.equal(await reply.inputValue(), "We are on it");
  await tab(w.note).click();
  assert.match(await box.inputValue(), /@Local Staff $/);
  await shot(page, `note-box-${language}`);
  await chat.getByRole("button", { name: w.save }).click();
  const note = chat.locator("[data-note-id]");
  await note.getByText(secret).waitFor();
  assert.equal(await box.inputValue(), "");

  await note.getByRole("button", { name: w.edit }).click();
  await note.locator("textarea").fill(`${secret} at the front desk @Local Staff`);
  await note.getByRole("button", { name: w.saveEdit, exact: true }).click();
  await note.getByText(w.edited).waitFor();
  await note.getByRole("button", { name: w.remove }).click();
  await note.waitFor({ state: "detached" });
  await page.getByRole("button", { name: w.undo }).last().click();
  await note.getByText(secret).waitFor();
  // Reply is chosen again when the Ticket is opened again, and the reply's words are still there.
  await tab(w.note).click();
  await page.goto(address, loaded);
  await tab(w.reply).waitFor({ timeout: 30_000 });
  assert.equal(await tab(w.reply).getAttribute("aria-pressed"), "true");
  assert.equal(await reply.inputValue(), "We are on it");
  await note.getByText(secret).waitFor();
  await page.getByRole("button", { name: w.undo }).waitFor({ state: "detached" });
  await fits(page);
  await note.scrollIntoViewIfNeeded();
  await shot(page, `note-chat-${language}`);
  await expectAccessible(page, "team note in the chat");
  await staff.context.close();

  // The named person has one alert, and it opens the note.
  const other = await open(browser, "staff", language, undefined, device, "staff@local.test");
  await other.page.getByRole("button", { name: copy(language, "closeDialog") }).click().catch(() => other.page.keyboard.press("Escape"));
  await other.page.goto(`${baseURL}/staff?project=POS`, loaded);
  await other.page.getByRole("button", { name: new RegExp(`^${copy(language, "ticketInbox")}`) }).click({ timeout: 30_000 });
  const reference = formatTicketNumber((await convex.query(api.tickets.getTicket, { token: seed.sessions[0], id }))!.ticketNumber, "POS");
  const row = other.page.getByRole("dialog").getByRole("button", { name: new RegExp(`${reference}.*${w.why}`) });
  await row.waitFor();
  await shot(other.page, `note-inbox-${language}`);
  await row.click();
  const opened = other.page.locator("[data-note-id]");
  await opened.getByText(secret).waitFor({ timeout: 30_000 });
  await other.page.waitForFunction(() => document.activeElement?.hasAttribute("data-note-id"));
  // Only the writer edits or deletes.
  assert.equal(await opened.getByRole("button", { name: w.edit }).count(), 0);
  await shot(other.page, `note-opened-${language}`);
  await other.context.close();

  const customer = await open(browser, "customer", language, undefined, device);
  await customer.page.goto(`${baseURL}/customer?project=POS&ticket=${id}`, loaded);
  await customer.page.locator("[data-opening]").getByText("Nothing prints since this morning").waitFor({ timeout: 30_000 });
  assert.equal(await customer.page.getByText(secret).count(), 0);
  await customer.context.close();
}

test("a Ticket without a customer takes notes and has no reply", async () => {
  const id = (await convex.mutation(api.tickets.createTextTicket, { token: seed.sessions[0], projectKey: "POS", title: "Our own cabling at Café Nine", description: "", requestId: crypto.randomUUID() })).ticket._id;
  const staff = await open(await browsers.get(), "staff", "en", undefined, phone);
  await staff.page.goto(`${baseURL}/staff?project=POS&ticket=${id}`, loaded);
  const box = staff.page.getByRole("textbox", { name: words.en.note });
  await box.fill("Cable is ordered", { timeout: 30_000 });
  await box.press("Control+Enter");
  await staff.page.locator("[data-note-id]").getByText("Cable is ordered").waitFor();
  assert.equal(await box.inputValue(), "");
  assert.equal(await staff.page.getByRole("group").getByRole("button", { name: words.en.reply, exact: true }).count(), 0);
  await fits(staff.page);
  await shot(staff.page, "note-without-customer");
  await expectAccessible(staff.page, "notes of a Ticket without a customer");
  await staff.context.close();
});

test("a team note on a computer is written apart from the reply, names somebody and opens from their alert", () => flow("en", {}));
test("a team note on a phone in Thai", () => flow("th", phone));
