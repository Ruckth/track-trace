// A colleague in a customer's LINE group, marked as Team from a message and taken back on the LINE page.
// Set STAFF_SHOTS to a directory to also keep screenshots of each screen.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { after } from "node:test";
import type { Page } from "playwright";
import { api, internal } from "../../convex/_generated/api";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { expectAccessible } from "./a11y";
import { baseURL, convex, copy, localIdentityAdmin, open, seed, suiteBrowser, workflowTest as test } from "./harness";
import { lineGroup } from "./line-group";

const browsers = suiteBrowser();
after(() => browsers.close());
const phone = { viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true };
const computer = { viewport: { width: 1280, height: 900 } };

async function shot(page: Page, name: string) {
  const directory = process.env.STAFF_SHOTS;
  if (!directory) return;
  mkdirSync(directory, { recursive: true });
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(directory, `${name}.png`) });
}
const fits = async (page: Page, where: string) =>
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, `nothing is wider than ${where}`);

/** A customer's issue of a group, with words somebody in the group added to it. */
async function written(letter: string) {
  const [token, customerToken] = seed.sessions;
  const group = await lineGroup(letter);
  const invite = await convex.mutation(api.identity.createCustomerInvitation, { token, projectId: group.projectId, eligibilityConfirmed: true });
  await convex.mutation(api.identity.joinWithInvitation, { token: customerToken, invitation: invite.secret });
  const [member] = await convex.query(api.projects.listProjectMembers, { token, projectId: group.projectId });
  await convex.mutation(api.line.updateChat, { token, chatId: group.chat._id, joinedAt: group.chat.joinedAt, approve: true, allowCreate: false, notify: "own", ownerCustomerId: member.customerId, displayNameOverride: "Baan Coffee" });
  const id = await convex.mutation(api.tickets.createTicket, { token: customerToken, projectId: group.projectId, title: "Printer offline", description: "The printer stops after midnight.", requestId: crypto.randomUUID(), media: [] });
  await group.link(id);
  await localIdentityAdmin()(internal.line_local.wrote, { ticketId: id, name: "Boy", words: "I checked the cable" });
  const ticket = (await convex.query(api.tickets.getTicket, { token, id }))!;
  return { ...group, id, reference: formatTicketNumber(ticket.ticketNumber, group.key) };
}

test("LINE Team: marked from a message with Undo, and taken back in the chat's settings", { timeout: 180_000 }, async () => {
  for (const [device, name, letter] of [[computer, "desktop", "T"], [phone, "phone", "U"]] as const) {
    const issue = await written(letter);
    const f = await open(await browsers.get(), "staff", "en", undefined, device);
    try {
      const { page } = f;
      await page.getByRole("dialog").getByRole("button", { name: copy("en", "closeDialog"), exact: true }).click();
      await page.goto(`${baseURL}/staff?project=${issue.key}&view=queue&ticket=${issue.id}`);
      const detail = page.locator("#staff-ticket-detail");
      const plain = detail.getByText("Customer · LINE · Boy", { exact: true }), team = detail.getByText("LINE · Boy · Team", { exact: true });
      const mark = detail.getByRole("button", { name: "Mark as Team: Boy", exact: true });
      await plain.first().waitFor();
      await mark.first().scrollIntoViewIfNeeded();
      await fits(page, name);
      await shot(page, `team-offer-${name}`);
      await expectAccessible(page, `Ticket with a LINE name ${name}`);

      await mark.first().click();
      await team.first().waitFor();
      assert.equal(await mark.count(), 0);
      await page.getByText("Boy is Team", { exact: true }).waitFor();
      await shot(page, `team-marked-${name}`);
      await page.getByRole("button", { name: copy("en", "undo"), exact: true }).click();
      await plain.first().waitFor();
      // By keyboard the second time.
      await mark.first().focus();
      await page.keyboard.press("Enter");
      await team.first().waitFor();
      // The button is gone, and the keyboard is still at the entry it was on.
      await detail.locator("li[tabindex]:focus", { hasText: "LINE · Boy · Team" }).waitFor();
      await expectAccessible(page, `Ticket with a Team name ${name}`);

      await page.goto(`${baseURL}/staff/settings/line?project=${issue.key}`);
      await page.getByRole("button", { name: new RegExp(`^Replay bot ${issue.key}`) }).click();
      await page.getByRole("button", { name: "Edit", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Edit chat" });
      const toggle = dialog.getByRole("button", { name: "Team: Boy", exact: true });
      await toggle.waitFor();
      assert.equal(await toggle.getAttribute("aria-pressed"), "true");
      await toggle.scrollIntoViewIfNeeded();
      await fits(page, name);
      await shot(page, `team-list-${name}`);
      await expectAccessible(page, `people of a chat ${name}`);
      await toggle.focus();
      await page.keyboard.press("Space");
      await dialog.locator('button[aria-pressed="false"]:focus', { hasText: "Team" }).waitFor();

      await page.goto(`${baseURL}/staff?project=${issue.key}&view=queue&ticket=${issue.id}`);
      await plain.first().waitFor();
      assert.deepEqual(f.errors.filter(message => !/Service worker is disabled/.test(message)), []);
    } finally { await f.context.close(); }
  }
});
