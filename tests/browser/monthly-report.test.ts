// The monthly report: staff send the drafts, the customer reads and prints theirs. LINE is simulated.
// Set STAFF_SHOTS to a directory to also keep screenshots of each screen and the printed page.
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { after } from "node:test";
import type { FunctionReference } from "convex/server";
import type { Page } from "playwright";
import { api, internal } from "../../convex/_generated/api";
import { loadPorts } from "../../scripts/worktree-ports.mjs";
import { reportCopy } from "../../src/features/reports/report-copy";
import { staffReportCopy } from "../../src/features/reports/staff-report-copy";
import { inboxCopy } from "../../src/features/tickets/inbox-copy";
import { monthName, monthStart, monthYear } from "../../shared/customer-report";
import { addDays, bangkokDay } from "../../shared/planned-day";
import { expectAccessible } from "./a11y";
import { baseURL, convex, copy as words, localIdentityAdmin, open, seed, suiteBrowser, workflowTest as test } from "./harness";

const browsers = suiteBrowser();
after(() => browsers.close());
const [staff, alice, bob] = seed.sessions;
const month = monthStart(Date.now());

/** A Project of its own with two customers, one of them in a LINE group, each with something fixed this month. */
async function fixedMonth() {
  const key = `M${crypto.randomUUID().replace(/-/g, "").slice(0, 7).toUpperCase()}`;
  const project = await convex.mutation(api.projects.createProject, { token: staff, name: `Cafe ${key}`, key });
  const projectId = project._id, admin = localIdentityAdmin();
  after(async () => { await admin(internal.projects.setArchived, { projectId, archived: true }); });

  // The inbox line goes to the intake team.
  const directory = await convex.query(api.identity.listStaffDirectory, { token: staff });
  const [owner, member] = ["Local Owner", "Local Staff"].map(name => directory.find(person => person.name === name)!.staffId);
  const settings = await convex.query(api.ticket_routing.getSettings, { token: staff, projectId });
  await convex.mutation(api.ticket_routing.saveConfiguration, {
    token: staff, projectId, expectedGeneration: settings!.policy.policyGeneration,
    areas: [{ code: "hardware", en: "Hardware", th: "ฮาร์ดแวร์", primary: [owner], fallback: [member], active: true }],
    products: [{ code: "printer", en: "Printer", th: "เครื่องพิมพ์", meaning: "Receipt printer" }],
    symptoms: [{ code: "blank", en: "Blank receipt", th: "ใบเสร็จว่าง", meaning: "Blank paper" }],
    rules: [{ product: "printer", symptom: "blank", area: "hardware" }], intake: [owner], backup: member,
  });
  const customers = [];
  for (const token of [alice, bob]) {
    const invite = await convex.mutation(api.identity.createCustomerInvitation, { token: staff, projectId, eligibilityConfirmed: true });
    await convex.mutation(api.identity.joinWithInvitation, { token, invitation: invite.secret });
    const viewer = await convex.query(api.identity.viewer, { token });
    assert.ok(viewer?.kind === "customer");
    customers.push(viewer.customerId);
  }

  const { slug } = await admin(internal.line_local.seed, { projectKey: key });
  await admin(internal.line_local.replay as unknown as FunctionReference<"mutation", "internal", { sitePort: number; botSelector: string; fixture: string }>, {
    sitePort: Number(loadPorts().CONVEX_SITE_PORT), botSelector: slug,
    fixture: JSON.stringify([{ type: "join", webhookEventId: crypto.randomUUID(), timestamp: Date.now(), source: { type: "group", groupId: `C${key}` }, replyToken: "fixture-reply-token" }]),
  });
  const [bot] = await convex.query(api.line.listBots, { token: staff, projectId });
  const chats = () => convex.query(api.line.listChats, { token: staff, botId: bot._id });
  for (let tries = 0; !(await chats()).length; tries++) {
    assert.ok(tries < 100, "the bot joined the group");
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  const [chat] = await chats();
  await convex.mutation(api.line.updateChat, { token: staff, chatId: chat._id, joinedAt: chat.joinedAt, approve: true, notify: "own", allowCreate: true,
    displayNameOverride: "Baan Coffee", ownerCustomerId: customers[0] });

  async function issue(token: string, title: string, changed?: string) {
    const id = await convex.mutation(api.tickets.createTicket, { token, requestId: crypto.randomUUID(), projectId, title, description: "", media: [] });
    if (changed) {
      const { version } = (await convex.query(api.tickets.getTicket, { token: staff, id }))!;
      await convex.mutation(api.tickets.updateTicketStatus, { token: staff, id, status: "done", expectedVersion: version, closing: { problem: "Fixture", changed } });
    }
    return id;
  }
  await issue(alice, "เครื่องพิมพ์ใบเสร็จพิมพ์ออกมาว่าง", "เปลี่ยนสายของเครื่องพิมพ์ใหม่");
  await issue(alice, "Card reader takes a long time to answer at lunch", "Moved the reader to its own network.");
  await issue(alice, "ยอดสรุปสิ้นวันไม่ตรงกับเงินในลิ้นชัก", "แก้การนับบิลที่ยกเลิกแล้ว");
  const waiting = await issue(alice, "Kitchen screen goes dark after an hour");
  const { version } = (await convex.query(api.tickets.getTicket, { token: staff, id: waiting }))!;
  await convex.mutation(api.tickets.updatePlannedFor, { token: staff, id: waiting, plannedFor: addDays(bangkokDay(Date.now()), 9), expectedVersion: version });
  await issue(bob, "Drawer sticks", "Oiled the rail.");
  // Archived after the drafts are made, so that one of them is held back.
  const dropped = await issue(alice, "Label printer is offline");
  for (const customerId of customers) await admin(internal.customer_reports.draft, { projectId, month, customerId });
  // The report is the customer's, and the customer has a name of its own beside the names of its people.
  const customer = (await convex.query(api.tickets.getTicket, { token: staff, id: dropped }))!.customer!.name;
  return { key, projectId, dropped, customer };
}

async function shot(page: Page, name: string, fullPage = false) {
  const directory = process.env.STAFF_SHOTS;
  if (!directory) return;
  mkdirSync(directory, { recursive: true });
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(directory, `${name}.png`), fullPage });
}

const views = [
  ["computer", "en", { width: 1280, height: 900 }], ["phone", "en", { width: 390, height: 844 }], ["phone-360-th", "th", { width: 360, height: 780 }],
] as const;
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

test("monthly report: a line changed, all sent, taken back, sent, and read and printed by the customer", { timeout: 240_000 }, async () => {
  const { key, projectId, dropped, customer } = await fixedMonth();
  const copy = staffReportCopy.en;
  const reports = () => convex.query(api.customer_reports.list, { token: staff, projectId });
  const inboxName = (language: "en" | "th") => inboxCopy[language].reports(monthName(month, language), 2);

  /** Opens the drafts from the line in the inbox. */
  async function drafts(name: string, language: "en" | "th", viewport: { width: number; height: number }) {
    const small = viewport.width < 500;
    const view = await open(await browsers.get(), "staff", language, undefined, { viewport, hasTouch: small, isMobile: small });
    await view.page.goto(`${baseURL}/staff?project=${key}&view=board`);
    await view.page.getByRole("button", { name: new RegExp(`^${words(language, "ticketInbox")}`) }).click();
    const row = view.page.getByRole("button", { name: new RegExp(inboxName(language)) });
    await row.waitFor();
    if (name === "computer") await shot(view.page, "staff-inbox-computer");
    await row.click();
    const dialog = view.page.getByRole("dialog", { name: staffReportCopy[language].title, exact: true });
    await dialog.getByRole("button", { name: staffReportCopy[language].sendAll(2), exact: true }).waitFor();
    return { ...view, dialog };
  }

  const first = await drafts("computer", "en", views[0][2]);
  try {
    const { page, dialog } = first;
    const button = (name: string) => dialog.getByRole("button", { name, exact: true });
    const mine = dialog.getByRole("listitem").filter({ hasText: customer });
    await mine.getByText("Also to LINE: Baan Coffee", { exact: true }).waitFor();
    const { version } = (await convex.query(api.tickets.getTicket, { token: staff, id: dropped }))!;
    await convex.mutation(api.tickets.archiveTicket, { token: staff, id: dropped, expectedVersion: version });
    // Pressed, it stays a draft and says why; made again, it can go.
    await mine.getByRole("button", { name: /^Send to / }).click();
    await mine.getByText(copy.blocked, { exact: true }).waitFor();
    await button(copy.sendAll(1)).waitFor();
    assert.equal(await mine.getByRole("button", { name: /^Send to / }).count(), 0);
    await shot(page, "staff-blocked-computer");
    await expectAccessible(page, "a monthly report that is held back");
    await mine.getByRole("button", { name: copy.remake, exact: true }).click();
    await button(copy.sendAll(2)).waitFor();
    await mine.getByRole("button", { name: copy.edit, exact: true }).click();
    // A change still open would not be in what goes.
    assert.equal(await button(copy.sendAll(2)).isDisabled(), true);
    await mine.getByLabel(copy.lineEn(1), { exact: true }).fill("We fixed three things, the receipt printer among them.");
    await shot(page, "staff-edit-computer");
    await expectAccessible(page, "editing a monthly report");
    await mine.getByRole("button", { name: copy.save, exact: true }).click();
    await mine.getByText("We fixed three things, the receipt printer among them.", { exact: true }).waitFor();
    await mine.getByText(copy.list(4), { exact: true }).click();
    await shot(page, "staff-list-computer");
    await expectAccessible(page, "monthly report drafts");

    for (const [name, language, viewport] of views.slice(1)) {
      const view = await drafts(name, language, viewport);
      try {
        await shot(view.page, `staff-list-${name}`);
        assert.equal(await sideways(view.page), 0);
        await expectAccessible(view.page, `monthly report drafts, ${name}`);
        assert.deepEqual(view.errors, []);
      } finally { await view.context.close(); }
    }

    await button(copy.sendAll(2)).click();
    await button(copy.undo).and(page.locator(":focus")).waitFor();
    await shot(page, "staff-waiting-computer");
    await button(copy.undo).click();
    await button(copy.sendAll(2)).waitFor();
    assert.deepEqual((await reports()).map(report => report.state), ["draft", "draft"]);

    await button(copy.sendAll(2)).click();
    await dialog.getByText(/^Sent by Local Owner · /).nth(1).waitFor({ timeout: 30_000 });
    await shot(page, "staff-sent-computer");
    assert.deepEqual(first.errors, []);
  } finally { await first.context.close(); }

  const report = (await reports()).find(item => item.customer === customer)!;
  for (const [name, language, viewport] of views) {
    const small = viewport.width < 500;
    const view = await open(await browsers.get(), "customer", language, undefined, { viewport, hasTouch: small, isMobile: small });
    try {
      const { page } = view, said = reportCopy[language];
      const title = said.title(monthYear(month, language));
      if (name === "phone-360-th") {
        // As the link in LINE opens it.
        await page.goto(`${baseURL}/customer?project=${key}&page=${report.id}`);
      } else {
        await page.goto(`${baseURL}/customer?project=${key}`);
        await page.getByText(`${said.list} (1)`, { exact: true }).click();
        if (name === "computer") await shot(page, "customer-under-list-computer");
        await page.getByRole("button", { name: monthYear(month, language), exact: true }).click();
      }
      await page.getByRole("heading", { level: 1, name: title, exact: true }).waitFor();
      await page.getByText(language === "en" ? "We fixed three things, the receipt printer among them." : report.lines.th[0], { exact: true }).waitFor();
      await page.getByText("Card reader takes a long time to answer at lunch", { exact: true }).waitFor();
      await shot(page, `customer-page-${name}`, true);
      assert.equal(await sideways(page), 0);
      await expectAccessible(page, `monthly report page, ${name}`);
      if (name === "computer") {
        await page.emulateMedia({ media: "print" });
        await shot(page, "customer-page-print-media", true);
        assert.equal(await page.getByRole("button", { name: said.print, exact: true }).isVisible(), false);
        const pdf = await page.pdf({ preferCSSPageSize: true });
        if (process.env.STAFF_SHOTS) writeFileSync(path.join(process.env.STAFF_SHOTS, "customer-page-printed.pdf"), pdf);
        await page.emulateMedia({ media: "screen" });
      }
      if (name !== "phone-360-th") {
        await page.getByRole("button", { name: said.back, exact: true }).click();
        await page.getByText(`${said.list} (1)`, { exact: true }).waitFor();
      }
      assert.deepEqual(view.errors, []);
    } finally { await view.context.close(); }
  }
});
