// The day a Ticket will be ready: staff set and move it, the customer reads it,
// and the inbox reminds. STAFF_SHOTS=<folder> keeps pictures of each screen.
// Staff screens are always dark and customer screens always light.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { after } from "node:test";
import type { BrowserContextOptions, Page } from "playwright";
import { api, internal } from "../../convex/_generated/api";
import { staffCopy } from "../../src/lib/staff-copy";
import { inboxCopy } from "../../src/features/tickets/inbox-copy";
import { ticketHistoryCopy } from "../../src/lib/ticket-history-copy";
import type { Language } from "../../src/lib/language";
import { addDays, bangkokDay, dayName, shortDay } from "../../shared/planned-day";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { expectAccessible } from "./a11y";
import { baseURL, convex, copy, localIdentityAdmin, open, openDetailsPart, seed, suiteBrowser, workflowTest as test } from "./harness";

const browsers = suiteBrowser();
after(() => browsers.close());
type Device = Pick<BrowserContextOptions, "viewport" | "hasTouch" | "isMobile">;
const phone = (width: number): Device => ({ viewport: { width, height: width < 390 ? 740 : 844 }, hasTouch: true, isMobile: true });

async function shot(page: Page, name: string) {
  const directory = process.env.STAFF_SHOTS;
  if (!directory) return;
  mkdirSync(directory, { recursive: true });
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(directory, `${name}.png`) });
}
const fits = async (page: Page) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "wider than the window");

/** A Ticket of Alice's, taken back into the archive when the test ends. */
async function raise(staffToken: string, title: string) {
  const { ticket } = await convex.mutation(api.tickets.createTextTicket, {
    token: seed.sessions[1], projectKey: "POS", title, description: "Since this morning", requestId: crypto.randomUUID(),
  });
  const read = async () => (await convex.query(api.tickets.getTicket, { token: staffToken, id: ticket._id }))!;
  return { id: ticket._id, reference: formatTicketNumber(ticket.ticketNumber, "POS"), read,
    archive: async () => { await convex.mutation(api.tickets.archiveTicket, { token: staffToken, id: ticket._id, expectedVersion: (await read()).version }); } };
}

async function flow(size: "computer" | "phone" | "small-th", language: Language, device?: Device) {
  const staff = await open(await browsers.get(), "staff", language, undefined, device);
  const customer = await open(await browsers.get(), "customer", language, undefined, device);
  const ticket = await raise(staff.token, `Receipt prints blank (${size})`);
  const words = staffCopy[language], history = ticketHistoryCopy[language];
  const today = bangkokDay(Date.now()), tomorrow = addDays(today, 1), later = addDays(today, 7);
  const { page } = staff;
  const button = (name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" });
  const startsWith = (text: string) => button(new RegExp(`^${text}`));
  const planned = async () => (await ticket.read()).plannedFor;
  const address = `${baseURL}/staff?project=POS&view=queue&ticket=${ticket.id}`;
  const listed = () => page.locator(`#staff-ticket-results [data-ticket-row="${ticket.id}"]`);
  const moved = `${history.readyDay} ${dayName(tomorrow, language)} → ${dayName(later, language)} · We want to test it with your printer first.`;
  try {
    await page.goto(address);
    await button(words.setDay).click();
    await startsWith(words.tomorrow).waitFor();
    await expectAccessible(page, "choosing the ready day");
    await fits(page);
    await shot(page, `day-${size}-first`);
    // A first day is one tap, and Undo takes it back.
    await startsWith(words.tomorrow).click();
    await button(words.readyOn(shortDay(tomorrow, language))).waitFor();
    assert.equal(await planned(), tomorrow);
    await page.locator("[data-sonner-toast]").filter({ hasText: ticket.reference }).getByRole("button", { name: copy(language, "undo"), exact: true }).click();
    await button(words.setDay).click();
    await startsWith(words.tomorrow).click();

    // Moving it asks why, and saving is a second step.
    await button(words.readyOn(shortDay(tomorrow, language))).click();
    await startsWith(words.nextWeek).click();
    await page.getByLabel(words.why, { exact: true }).fill("We want to test it with your printer first.");
    assert.equal(await planned(), tomorrow);
    await fits(page);
    await shot(page, `day-${size}-move`);
    await button(words.setDayTo(dayName(later, language))).click();
    await button(words.readyOn(shortDay(later, language))).waitFor();
    assert.equal(await planned(), later);

    // The history says from when to when, and why.
    await button(copy(language, "detailHistory")).click();
    await page.getByText(moved, { exact: true }).waitFor();
    await fits(page);
    await shot(page, `day-${size}-history`);
    await button(copy(language, "detailHistory")).click();

    // The list names the day only when it is close.
    await button(words.readyOn(shortDay(later, language))).click();
    await startsWith(words.tomorrow).click();
    await button(words.setDayTo(dayName(tomorrow, language))).click();
    await button(words.readyOn(shortDay(tomorrow, language))).waitFor();
    // The Queue shows the longest waiting first, so a new Ticket is found by searching for it.
    await page.goto(`${size === "computer" ? address : `${baseURL}/staff?project=POS&view=queue`}&q=${ticket.reference}`);
    await listed().getByText(words.readyOn(shortDay(tomorrow, language))).waitFor();
    await fits(page);
    await shot(page, `day-${size}-list`);

    await customer.page.goto(`${baseURL}/customer?project=POS&ticket=${ticket.id}`);
    await customer.page.getByText(copy(language, "plannedFor", { day: dayName(tomorrow, language) }, "customer"), { exact: true }).waitFor();
    await expectAccessible(customer.page, "an issue with its planned day");
    await fits(customer.page);
    await shot(customer.page, `day-${size}-customer`);
    await openDetailsPart(customer.page, copy(language, "detailHistory", {}, "customer"));
    await customer.page.getByText(moved, { exact: true }).waitFor();
    await shot(customer.page, `day-${size}-customer-history`);

    // Three days on, the button and the list say the day has passed.
    await page.clock.setFixedTime(Date.now() + 3 * 86_400_000);
    await page.goto(address);
    await button(words.wasDue(shortDay(tomorrow, language))).waitFor();
    await fits(page);
    await shot(page, `day-${size}-passed`);
    assert.deepEqual([...staff.errors, ...customer.errors], []);
  } finally {
    await ticket.archive();
    await staff.context.close();
    await customer.context.close();
  }
}

async function reminders(size: "computer" | "phone" | "small-th", language: Language, device?: Device) {
  const staff = await open(await browsers.get(), "staff", language, undefined, device);
  const words = inboxCopy[language], { page } = staff;
  const admin = localIdentityAdmin();
  const today = bangkokDay(Date.now());
  const tickets = [];
  try {
    for (const [kind, title] of [["asked_when", "Wrong total on the bill"], ["quiet", "Printer offline"], ["due_today", "Dates are wrong"]] as const) {
      const ticket = await raise(staff.token, `${title} (${size})`);
      tickets.push({ ...ticket, kind });
      await convex.mutation(api.agent.change, { token: staff.token, refs: [ticket.reference], assignee: "me" });
      if (kind === "due_today") await convex.mutation(api.tickets.updatePlannedFor, { token: staff.token, id: ticket.id, plannedFor: today, expectedVersion: (await ticket.read()).version });
      assert.equal(await admin(internal.line_local.nudge, { ticketId: ticket.id, kind, ...(kind === "due_today" ? { day: today } : {}) }), true);
    }
    const why = { asked_when: words.askedWhen, quiet: words.quiet, due_today: words.dueToday };
    await page.goto(`${baseURL}/staff?project=POS&view=queue`);
    const inbox = page.getByRole("button", { name: new RegExp(`^${copy(language, "ticketInbox")}`) });
    await inbox.click();
    const dialog = page.getByRole("dialog", { name: copy(language, "ticketInbox") });
    for (const ticket of tickets) await dialog.locator(`[data-ticket-row="${ticket.id}"]`).getByText(why[ticket.kind]).waitFor();
    await expectAccessible(page, "inbox reminders");
    await fits(page);
    await shot(page, `inbox-${size}`);
    // A quiet Ticket opens with the cursor in the reply box.
    const quiet = tickets.find(ticket => ticket.kind === "quiet")!;
    await dialog.locator(`[data-ticket-id="${quiet.id}"]`).click();
    await page.waitForFunction(() => document.activeElement?.tagName === "TEXTAREA");
    await shot(page, `inbox-${size}-quiet-opened`);
    assert.deepEqual(staff.errors, []);
  } finally {
    for (const ticket of tickets) await ticket.archive();
    await staff.context.close();
  }
}

test("ready day: set, undone, moved with a reason, listed and read by the customer", () => flow("computer", "en"));
test("ready day on a phone", () => flow("phone", "en", phone(390)));
test("ready day in Thai on a small phone", () => flow("small-th", "th", phone(360)));
test("ready day reminders in the inbox", () => reminders("computer", "en"));
test("ready day reminders in the inbox on a phone", () => reminders("phone", "en", phone(390)));
test("ready day reminders in the inbox in Thai on a small phone", () => reminders("small-th", "th", phone(360)));
