// The day a Ticket will be ready: staff set and move it, the customer reads it.
// STAFF_SHOTS=<folder> keeps pictures of each screen.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { after } from "node:test";
import type { BrowserContextOptions, Page } from "playwright";
import { api } from "../../convex/_generated/api";
import { staffCopy } from "../../src/lib/staff-copy";
import { ticketHistoryCopy } from "../../src/lib/ticket-history-copy";
import { addDays, bangkokDay, dayName, shortDay } from "../../shared/planned-day";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { expectAccessible } from "./a11y";
import { baseURL, convex, copy, open, seed, suiteBrowser, workflowTest as test } from "./harness";

const browsers = suiteBrowser();
after(() => browsers.close());
const words = staffCopy.en;

async function shot(page: Page, name: string) {
  const directory = process.env.STAFF_SHOTS;
  if (!directory) return;
  mkdirSync(directory, { recursive: true });
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(directory, `${name}.png`) });
}

async function flow(size: "computer" | "phone", device?: Pick<BrowserContextOptions, "viewport" | "hasTouch" | "isMobile">) {
  const staff = await open(await browsers.get(), "staff", "en", undefined, device);
  const customer = await open(await browsers.get(), "customer", "en", undefined, device);
  const { ticket } = await convex.mutation(api.tickets.createTextTicket, {
    token: seed.sessions[1], projectKey: "POS", title: `Receipt prints blank (${size})`, description: "Since this morning", requestId: crypto.randomUUID(),
  });
  const reference = formatTicketNumber(ticket.ticketNumber, "POS");
  const tomorrow = addDays(bangkokDay(Date.now()), 1), later = addDays(bangkokDay(Date.now()), 7);
  const { page } = staff;
  const moved = `${ticketHistoryCopy.en.readyDay} ${dayName(tomorrow, "en")} → ${dayName(later, "en")} · We want to test it with your printer first.`;
  const button = (name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" });
  const planned = async () => (await convex.query(api.tickets.getTicket, { token: staff.token, id: ticket._id }))!.plannedFor;
  try {
    await page.goto(`${baseURL}/staff?project=POS&view=queue&ticket=${ticket._id}`);
    await button(words.setDay).click();
    await button(new RegExp(`^${words.tomorrow}`)).waitFor();
    await expectAccessible(page, "choosing the ready day");
    await shot(page, `day-${size}-first`);
    // A first day is one tap, and Undo takes it back.
    await button(new RegExp(`^${words.tomorrow}`)).click();
    await button(words.readyOn(shortDay(tomorrow, "en"))).waitFor();
    assert.equal(await planned(), tomorrow);
    await page.locator("[data-sonner-toast]").filter({ hasText: reference }).getByRole("button", { name: copy("en", "undo"), exact: true }).click();
    await button(words.setDay).click();
    await button(new RegExp(`^${words.tomorrow}`)).click();

    // Moving it asks why, and saving is a second step.
    await button(words.readyOn(shortDay(tomorrow, "en"))).click();
    await button(new RegExp(`^${words.nextWeek}`)).click();
    await page.getByLabel(words.why, { exact: true }).fill("We want to test it with your printer first.");
    assert.equal(await planned(), tomorrow);
    await shot(page, `day-${size}-move`);
    await button(words.setDayTo(dayName(later, "en"))).click();
    await button(words.readyOn(shortDay(later, "en"))).waitFor();
    assert.equal(await planned(), later);

    // The history says from when to when, and why.
    await button(copy("en", "detailHistory")).click();
    await page.getByText(moved, { exact: true }).waitFor();
    await shot(page, `day-${size}-history`);
    await button(copy("en", "detailHistory")).click();

    // The list names the day only when it is close.
    await button(words.readyOn(shortDay(later, "en"))).click();
    await button(new RegExp(`^${words.tomorrow}`)).click();
    await button(words.setDayTo(dayName(tomorrow, "en"))).click();
    await button(words.readyOn(shortDay(tomorrow, "en"))).waitFor();
    if (size === "phone") await page.goto(`${baseURL}/staff?project=POS&view=queue`);
    await page.locator(`#staff-ticket-results [data-ticket-row="${ticket._id}"]`).getByText(words.readyOn(shortDay(tomorrow, "en"))).waitFor();
    await shot(page, `day-${size}-list`);

    // A quiet Ticket opens with the cursor in the reply box.
    await page.goto(`${baseURL}/staff?project=POS&view=queue&ticket=${ticket._id}&section=reply`);
    await page.waitForFunction(() => document.activeElement?.tagName === "TEXTAREA");

    await customer.page.goto(`${baseURL}/customer?project=POS&ticket=${ticket._id}`);
    await customer.page.getByText(copy("en", "plannedFor", { day: dayName(tomorrow, "en") }, "customer"), { exact: true }).waitFor();
    await expectAccessible(customer.page, "an issue with its planned day");
    await shot(customer.page, `day-${size}-customer`);
    await customer.page.getByRole("button", { name: copy("en", "detailHistory", {}, "customer"), exact: true }).click();
    await customer.page.getByText(moved, { exact: true }).waitFor();
    await shot(customer.page, `day-${size}-customer-history`);
    assert.deepEqual([...staff.errors, ...customer.errors], []);
  } finally {
    const current = (await convex.query(api.tickets.getTicket, { token: staff.token, id: ticket._id }))!;
    await convex.mutation(api.tickets.archiveTicket, { token: staff.token, id: ticket._id, expectedVersion: current.version });
    await staff.context.close();
    await customer.context.close();
  }
}

test("ready day: set, undone, moved with a reason, listed and read by the customer", () => flow("computer"));
test("ready day on a phone", () => flow("phone", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }));
