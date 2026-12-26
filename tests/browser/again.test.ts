// An issue that came back and what was agreed about it in LINE: what staff read on a computer and on a phone
// in Thai, and what the customer reads. Set STAFF_SHOTS to a directory to also keep screenshots.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { after } from "node:test";
import type { FunctionReference } from "convex/server";
import type { Page } from "playwright";
import { api, internal } from "../../convex/_generated/api";
import { agreementCopy } from "../../src/features/tickets/agreement-copy";
import { staffCopy } from "../../src/lib/staff-copy";
import { loadPorts } from "../../scripts/worktree-ports.mjs";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { expectAccessible } from "./a11y";
import { baseURL, convex, copy, localIdentityAdmin, open, openPart, seed, suiteBrowser, workflowTest as test } from "./harness";

const browsers = suiteBrowser();
after(() => browsers.close());
const phone = { viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true };
const staffToken = () => seed.sessions[0];
/** On a busy computer the pictures and fonts of a whole load take longer than what is waited for next. */
const loaded = { waitUntil: "domcontentloaded", timeout: 30_000 } as const;

async function shot(page: Page, name: string) {
  const directory = process.env.STAFF_SHOTS;
  if (!directory) return;
  mkdirSync(directory, { recursive: true });
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(directory, `${name}.png`) });
}
const fits = async (page: Page) => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, "page overflows sideways");
async function until(done: () => Promise<boolean>, what: string) {
  for (let tries = 0; !await done(); tries++) {
    assert.ok(tries < 100, `waited for ${what}`);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}

/** A Project with a LINE group, and an issue in it that was fixed once, came back, and has two points agreed. */
async function cameBack() {
  const key = `G${crypto.randomUUID().replace(/-/g, "").slice(0, 7).toUpperCase()}`;
  const project = await convex.mutation(api.projects.createProject, { token: staffToken(), name: `Again ${key}`, key });
  const admin = localIdentityAdmin();
  after(async () => { await admin(internal.projects.setArchived, { projectId: project._id, archived: true }); });
  const invite = await convex.mutation(api.identity.createCustomerInvitation, { token: staffToken(), projectId: project._id, eligibilityConfirmed: true });
  await convex.mutation(api.identity.joinWithInvitation, { token: seed.sessions[1], invitation: invite.secret });
  const { slug } = await admin(internal.line_local.seed, { projectKey: key });
  await admin(internal.line_local.replay as unknown as FunctionReference<"mutation", "internal", { sitePort: number; botSelector: string; fixture: string }>, {
    sitePort: Number(loadPorts().CONVEX_SITE_PORT), botSelector: slug,
    fixture: JSON.stringify([{ webhookEventId: crypto.randomUUID(), timestamp: Date.now(), source: { type: "group", groupId: key }, replyToken: "fixture-reply-token", type: "join" }]),
  });
  const [bot] = await convex.query(api.line.listBots, { token: staffToken(), projectId: project._id });
  await until(async () => (await convex.query(api.line.listChats, { token: staffToken(), botId: bot._id })).length > 0, "the group");

  const id = await convex.mutation(api.tickets.createTicket, { token: seed.sessions[1], projectId: project._id, title: "Receipt printer stopped",
    description: "Nothing comes out of the kitchen printer.", media: [], requestId: crypto.randomUUID() });
  const change = async (status: "in_progress" | "done", closing?: { problem: string; changed: string; todo: string }) => {
    const { version } = (await convex.query(api.tickets.getTicket, { token: staffToken(), id }))!;
    await convex.mutation(api.tickets.updateTicketStatus, { token: staffToken(), id, status, expectedVersion: version, ...(closing ? { closing } : {}) });
  };
  await change("in_progress");
  await change("done", { problem: "Nothing printed.", changed: "A new cable to the printer.", todo: "Restart the printer once." });
  await change("in_progress");
  await admin(internal.line_local.link, { ticketId: id });
  const agree = (points: string[]) => admin(internal.line_local.agree, { ticketId: id, points, name: "Nok" });
  await agree(["Keep the old cable"]);
  await agree(["Send the logo in blue", "Ready by Friday", "ราคา ๕๐๐ บาท"]);
  const { ticketNumber } = (await convex.query(api.tickets.getTicket, { token: staffToken(), id }))!;
  return { id, key, reference: formatTicketNumber(ticketNumber, key) };
}

test("again: staff read what was done last time and what was agreed, take it back and undo, in Thai on a phone and on a computer", async () => {
  const ticket = await cameBack();

  for (const [language, device, name] of [["en", {}, "desktop-en"], ["th", {}, "desktop-th"], ["th", phone, "phone-th"]] as const) {
    const f = await open(await browsers.get(), "staff", language, undefined, device);
    // The page's own session is new; the file's may have run out by now.
    const current = async () => (await convex.query(api.agreements.forTicket, { token: f.token, ticketId: ticket.id }))!.current;
    const { page } = f, words = agreementCopy[language], again = language === "th" ? "เป็นซ้ำ" : "Again";
    try {
      await f.page.getByRole("dialog").getByRole("button", { name: copy(language, "closeDialog"), exact: true }).click();
      await page.goto(`${baseURL}/staff?project=${ticket.key}&view=queue`, loaded);
      const row = page.locator(`[data-ticket-row="${ticket.id}"]`);
      await row.getByText(again, { exact: true }).waitFor();
      await fits(page);
      await shot(page, `again-list-${name}`);

      await page.goto(`${baseURL}/staff?project=${ticket.key}&view=queue&ticket=${ticket.id}`, loaded);
      const last = page.locator("[data-closing]");
      await last.getByText("A new cable to the printer.").waitFor();
      await last.getByText(language === "th" ? "ครั้งก่อน" : "Last time", { exact: true }).waitFor();
      const agreed = page.getByRole("region", { name: words.staffTitle, exact: true });
      await agreed.getByText("Send the logo in blue").waitFor();
      // A date and an amount are only the customer's wish.
      assert.equal(await agreed.getByText(words.wish, { exact: true }).count(), 2);
      assert.equal(await agreed.getByText("Keep the old cable").count(), 0);
      await fits(page);
      await shot(page, `again-ticket-${name}`);
      await agreed.scrollIntoViewIfNeeded();
      await shot(page, `agreed-ticket-${name}`);
      await expectAccessible(page, `issue that came back with an agreement, ${name}`);

      const before = await current();
      const button = agreed.getByRole("button", { name: words.takeBack, exact: true });
      if (name === "desktop-en") await button.press("Enter"); else await button.click();
      await agreed.waitFor({ state: "hidden" });
      assert.equal(await current(), null);
      const notice = page.locator("[data-sonner-toast]").filter({ hasText: words.takenBack });
      await shot(page, `agreed-taken-back-${name}`);
      await notice.getByRole("button", { name: copy(language, "undo"), exact: true }).click();
      await agreed.getByText("Send the logo in blue").waitFor();
      assert.equal(await current(), before);

      const history = await openPart(page, copy(language, "detailHistory"));
      await history.getByText("Keep the old cable").waitFor();
      await history.getByText(`${words.written} · ${words.replaced}`).waitFor();
      await history.getByText("Keep the old cable").scrollIntoViewIfNeeded();
      await fits(page);
      await shot(page, `agreed-history-${name}`);
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  }

  for (const [language, device, name] of [["th", phone, "phone-th"], ["en", {}, "desktop-en"]] as const) {
    const f = await open(await browsers.get(), "customer", language, undefined, device);
    const words = agreementCopy[language];
    try {
      await f.page.goto(`${baseURL}/customer?project=${ticket.key}&ticket=${ticket.id}`, loaded);
      const agreed = f.page.getByRole("region", { name: words.title, exact: true });
      await agreed.getByText("Send the logo in blue").waitFor();
      assert.equal(await agreed.getByRole("button").count(), 0);
      // What was done last time, and the history of what was agreed, are for staff.
      assert.equal(await f.page.getByText(language === "th" ? "ครั้งก่อน" : "Last time", { exact: true }).count(), 0);
      assert.equal(await f.page.getByText(staffCopy[language].closingChanged, { exact: true }).count(), 0);
      await agreed.scrollIntoViewIfNeeded();
      await fits(f.page);
      await shot(f.page, `agreed-customer-${name}`);
      await expectAccessible(f.page, `customer issue with what was agreed, ${name}`);
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  }
});
