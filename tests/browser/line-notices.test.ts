// News for many groups on the LINE page, with the local fixture bot: LINE is simulated.
// Set STAFF_SHOTS to a directory to also keep screenshots of each screen.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { after } from "node:test";
import type { FunctionReference } from "convex/server";
import type { Page } from "playwright";
import { api, internal } from "../../convex/_generated/api";
import { loadPorts } from "../../scripts/worktree-ports.mjs";
import { noticeCopy } from "../../src/features/line/notice-copy";
import { expectAccessible } from "./a11y";
import { baseURL, convex, copy as words, localIdentityAdmin, open, seed, suiteBrowser, workflowTest as test } from "./harness";

const browsers = suiteBrowser();
after(() => browsers.close());
const token = () => seed.sessions[0];

/** A Project of its own whose bot is in approved groups with these names. */
async function groups(names: string[]) {
  const key = `N${crypto.randomUUID().replace(/-/g, "").slice(0, 7).toUpperCase()}`;
  const project = await convex.mutation(api.projects.createProject, { token: token(), name: `LINE ${key}`, key });
  const admin = localIdentityAdmin();
  const { slug } = await admin(internal.line_local.seed, { projectKey: key });
  await admin(internal.line_local.replay as unknown as FunctionReference<"mutation", "internal", { sitePort: number; botSelector: string; fixture: string }>, {
    sitePort: Number(loadPorts().CONVEX_SITE_PORT), botSelector: slug,
    fixture: JSON.stringify(names.map((_, index) => ({ type: "join", webhookEventId: crypto.randomUUID(), timestamp: Date.now(), source: { type: "group", groupId: `C${key}-${index}` }, replyToken: "fixture-reply-token" }))),
  });
  const [bot] = await convex.query(api.line.listBots, { token: token(), projectId: project._id });
  const chats = () => convex.query(api.line.listChats, { token: token(), botId: bot._id });
  // The webhook answers first and adds the chats a moment later.
  for (let tries = 0; (await chats()).length < names.length; tries++) {
    assert.ok(tries < 100, "the bot joined the groups");
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  for (const [index, chat] of (await chats()).entries()) await convex.mutation(api.line.updateChat,
    { token: token(), chatId: chat._id, joinedAt: chat.joinedAt, approve: true, notify: "own", allowCreate: true, displayNameOverride: names[index] });
  after(async () => { await admin(internal.projects.setArchived, { projectId: project._id, archived: true }); });
  return { key, projectId: project._id };
}

async function shot(page: Page, name: string) {
  const directory = process.env.STAFF_SHOTS;
  if (!directory) return;
  mkdirSync(directory, { recursive: true });
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(directory, `${name}.png`) });
}

test("LINE news to groups: written once, taken back, sent, and ended with one tap", { timeout: 240_000 }, async () => {
  const copy = noticeCopy.en, { key, projectId } = await groups(["Baan Coffee", "Noodle House"]);
  const { page, context, errors } = await open(await browsers.get(), "staff", "en", undefined, { viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true });
  const button = (name: string | RegExp) => page.getByRole("button", { name, exact: true });
  // At night in Thailand there are two ways to send.
  const sendNow = () => page.getByRole("dialog").getByRole("button", { name: /^Send( now)?$/ });
  const notices = async () => (await convex.query(api.line_notices.list, { token: token(), projectId })).notices;
  try {
    await page.goto(`${baseURL}/staff/settings/line?project=${key}`);
    await button(copy.write).tap();
    const sheet = page.getByRole("dialog", { name: copy.write, exact: true });
    await sheet.getByRole("checkbox", { name: "Noodle House" }).waitFor();
    // Both groups read Thai, so only Thai is asked for.
    assert.equal(await sheet.getByLabel(copy.textEn, { exact: true }).count(), 0);
    await sheet.getByText("6 messages, 288 left", { exact: true }).waitFor();
    await sendNow().tap();
    await sheet.getByText(copy.needsTh, { exact: true }).waitFor();
    await sheet.getByLabel(copy.textTh, { exact: true }).fill("จ่ายด้วยบัตรช้าทุกร้าน ทีมกำลังแก้ไข");
    await sheet.getByLabel(copy.nextAt, { exact: true }).fill("23:45");
    await shot(page, "notice-phone-sheet");
    await expectAccessible(page, "LINE news to groups sheet");

    await sendNow().tap();
    await button(copy.undo).and(page.locator(":focus")).waitFor();
    await shot(page, "notice-phone-waiting");
    await button(copy.undo).tap();
    await button(copy.undo).waitFor({ state: "hidden" });
    assert.deepEqual(await notices(), []);

    await button(copy.write).tap();
    await sheet.getByRole("checkbox", { name: "Noodle House" }).waitFor();
    await sheet.getByLabel(copy.textTh, { exact: true }).fill("จ่ายด้วยบัตรช้าทุกร้าน ทีมกำลังแก้ไข");
    await sendNow().tap();
    await page.getByText("Sent to 2", { exact: true }).waitFor({ timeout: 30_000 });
    await shot(page, "notice-phone-sent");

    await button(copy.worksAgain).tap();
    const ending = page.getByRole("dialog", { name: copy.worksAgain, exact: true });
    await ending.getByText("6 messages, 288 left", { exact: true }).waitFor();
    assert.equal(await ending.getByLabel(copy.textTh, { exact: true }).inputValue(), "ใช้งานได้ตามปกติแล้ว ไม่ต้องทำอะไรเพิ่ม");
    await shot(page, "notice-phone-ending");
    await sendNow().tap();
    await page.getByText(/ · Working again$/).waitFor({ timeout: 30_000 });
    assert.equal(await button(copy.worksAgain).count(), 0);
    await page.getByText("Sent to 2", { exact: true }).tap();
    await page.getByText("Noodle House", { exact: true }).waitFor();
    await shot(page, "notice-phone-ended");
    await expectAccessible(page, "LINE page with a notice");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }

  // A promise of more news that nobody kept is marked on the page, once its time has passed.
  const counted = await convex.action(api.line_notices.count, { token: token(), projectId });
  // Soon enough to wait for its reminder, and after the ten seconds in which it can be taken back.
  const nextAt = Date.now() + 40_000;
  await convex.action(api.line_notices.send, { token: token(), projectId, kind: "problem", textTh: "ระบบช้า กำลังตรวจสอบ", nextAt,
    chats: counted.chats.map(({ chatId, joinedAt }) => ({ chatId, joinedAt })), morning: false, requestId: crypto.randomUUID() });
  for (let tries = 0; !(await notices())[0].canEnd; tries++) {
    assert.ok(tries < 100, "the notice went out");
    await new Promise(resolve => setTimeout(resolve, 300));
  }

  // The same page in Thai, on a computer, in the dark, with the keyboard.
  const thai = noticeCopy.th;
  const desktop = await open(await browsers.get(), "staff", "th", undefined, { viewport: { width: 1280, height: 800 } });
  try {
    await desktop.page.emulateMedia({ colorScheme: "dark" });
    await desktop.page.clock.setFixedTime(nextAt + 60_000);
    await desktop.page.goto(`${baseURL}/staff/settings/line?project=${key}`);
    await desktop.page.getByRole("button", { name: thai.write, exact: true }).press("Enter");
    const sheet = desktop.page.getByRole("dialog", { name: thai.write, exact: true });
    await sheet.getByRole("checkbox", { name: "Noodle House" }).press("Space");
    await sheet.getByLabel(thai.textTh, { exact: true }).fill("คืนนี้ปิดปรับปรุง 23:00–23:30 น.");
    await sheet.getByRole("button", { name: thai.planned, exact: true }).press("Enter");
    await sheet.getByText("3 ข้อความ เหลือ 288", { exact: true }).waitFor();
    await shot(desktop.page, "notice-desktop-th-sheet");
    await expectAccessible(desktop.page, "LINE news to groups sheet in Thai");
    await desktop.page.keyboard.press("Escape");
    await sheet.waitFor({ state: "hidden" });
    await desktop.page.getByText(/^เลยเวลาแจ้งข่าว /).waitFor();
    await shot(desktop.page, "notice-desktop-th-page");
    await expectAccessible(desktop.page, "LINE page with notices in Thai");
    assert.deepEqual(desktop.errors, []);
  } finally { await desktop.context.close(); }

  // When the promised time passes, whoever sent the notice finds a reminder in the inbox.
  const inbox = async () => (await convex.query(api.staff_inbox.page, { token: token(), projectId, paginationOpts: { numItems: 20, cursor: null } })).page;
  for (let tries = 0; !(await inbox()).some(item => item.kind === "news_late"); tries++) {
    assert.ok(tries < 200, "the reminder came");
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  // A Ticket row beside it, so that both kinds of row show.
  const me = await convex.query(api.identity.viewer, { token: token() });
  assert.ok(me?.kind === "staff");
  const ticketId = await convex.mutation(api.tickets.createTicket, { token: token(), requestId: crypto.randomUUID(), projectId, title: "Printer offline", description: "", media: [] });
  const ticket = await convex.query(api.tickets.getTicket, { token: token(), id: ticketId });
  await convex.mutation(api.ticket_routing.assign, { token: token(), ticketId, assignee: me.staffId, held: false, expectedVersion: ticket!.version });
  for (const [name, language, viewport] of [
    ["inbox-computer", "en", { width: 1280, height: 800 }], ["inbox-phone-360-th", "th", { width: 360, height: 780 }], ["inbox-phone", "en", { width: 390, height: 844 }],
  ] as const) {
    const phone = viewport.width < 500;
    const view = await open(await browsers.get(), "staff", language, undefined, { viewport, hasTouch: phone, isMobile: phone });
    try {
      await view.page.goto(`${baseURL}/staff?project=${key}`);
      await view.page.getByRole("button", { name: new RegExp(`^${words(language, "ticketInbox")}`) }).click();
      const dialog = view.page.getByRole("dialog", { name: words(language, "ticketInbox") });
      const row = dialog.getByRole("button", { name: /^LINE · / });
      await row.waitFor();
      await shot(view.page, name);
      await expectAccessible(view.page, `${name} with a late notice`);
      // A tap opens the LINE page at Write to groups, with the notice in view, and reads the row.
      if (name === "inbox-phone") {
        await row.tap();
        const write = view.page.getByRole("button", { name: noticeCopy.en.write, exact: true });
        await write.and(view.page.locator(":focus")).waitFor();
        await view.page.getByText("ระบบช้า กำลังตรวจสอบ", { exact: true }).waitFor();
        await shot(view.page, "inbox-phone-opened");
        for (let tries = 0; !(await inbox()).find(item => item.kind === "news_late")!.read; tries++) {
          assert.ok(tries < 100, "the row was read");
          await new Promise(resolve => setTimeout(resolve, 100));
        }
      }
      assert.deepEqual(view.errors, []);
    } finally { await view.context.close(); }
  }
});
