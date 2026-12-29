// Ready answers, with the local fixture bot: LINE and the AI provider are simulated.
// Set STAFF_SHOTS to a directory to also keep screenshots of each screen.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { after } from "node:test";
import type { FunctionReference } from "convex/server";
import type { Page } from "playwright";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { loadPorts } from "../../scripts/worktree-ports.mjs";
import { answerCopy } from "../../src/features/line/answer-copy";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { templateFormData } from "../../shared/ticket-pages";
import { expectAccessible } from "./a11y";
import { baseURL, convex, copy as words, fresh, localIdentityAdmin, open, seed, suiteBrowser, workflowTest as test } from "./harness";
import { lineGroup, until } from "./line-group";

const browsers = suiteBrowser();
after(() => browsers.close());
const token = () => seed.sessions[0];

async function shot(page: Page, name: string) {
  const directory = process.env.STAFF_SHOTS;
  if (!directory) return;
  mkdirSync(directory, { recursive: true });
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(directory, `${name}.png`) });
}

const fits = async (page: Page, where: string) =>
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, `nothing is wider than ${where}`);

/** A group whose bot answers by itself, with somebody of the team taking in new work. */
async function answeringGroup() {
  const group = await lineGroup("Q"), { projectId, chat, key } = group;
  const invite = await convex.mutation(api.identity.createCustomerInvitation, { token: token(), projectId, eligibilityConfirmed: true });
  await convex.mutation(api.identity.joinWithInvitation, { token: seed.sessions[1], invitation: invite.secret });
  const [member] = await convex.query(api.projects.listProjectMembers, { token: token(), projectId });
  const target = { token: token(), chatId: chat._id, joinedAt: chat.joinedAt };
  await convex.mutation(api.line.updateChat, { ...target, approve: true, notify: "own", allowCreate: true, ownerCustomerId: member.customerId, displayNameOverride: "Baan Coffee" });
  await convex.action(api.line_ai_settings.testAndSave, { token: token(), projectId, provider: "openrouter", apiKey: "local-line-ai-fixture-key" });
  await convex.mutation(api.line.setAssistantEnabled, { ...target, enabled: true, itself: true });
  const [bot] = await convex.query(api.line.listBots, { token: token(), projectId });
  await until(async () => (await convex.query(api.line.listChats, { token: token(), botId: bot._id }))[0].told === "yes", "the group was told");

  const settings = await convex.query(api.ticket_routing.getSettings, { token: token(), projectId });
  const directory = await convex.query(api.identity.listStaffDirectory, { token: token() });
  const staffId = (person: string) => directory.find(item => item.name === person)!.staffId;
  await convex.mutation(api.ticket_routing.saveConfiguration, {
    token: token(), projectId, expectedGeneration: settings!.policy.policyGeneration,
    areas: [{ code: "hardware", en: "Hardware", th: "ฮาร์ดแวร์", primary: [staffId("Local Owner")], fallback: [staffId("Local Staff")], active: true }],
    products: [{ code: "printer", en: "Printer", th: "เครื่องพิมพ์", meaning: "Receipt printer" }],
    symptoms: [{ code: "blank", en: "Blank receipt", th: "ใบเสร็จว่าง", meaning: "Blank paper" }],
    rules: [], intake: [staffId("Local Owner")], backup: staffId("Local Staff"),
  });

  const admin = localIdentityAdmin();
  const [{ webhookUrl }] = await convex.query(api.line.listBots, { token: token(), projectId });
  let sequence = 0;
  /** Somebody in the group tags the bot. */
  const write = async (text: string) => {
    await admin(internal.line_local.replay as unknown as FunctionReference<"mutation", "internal", { sitePort: number; botSelector: string; fixture: string }>, {
      sitePort: Number(loadPorts().CONVEX_SITE_PORT), botSelector: webhookUrl.split("/").at(-1)!,
      fixture: JSON.stringify([{ type: "message", mode: "active", webhookEventId: crypto.randomUUID(), timestamp: Date.now(), replyToken: "fixture-reply-token",
        source: { type: "group", groupId: key, userId: "Usom" },
        message: { id: `${key}-${++sequence}`, type: "text", text: `@Bot ${text}`, mention: { mentionees: [{ index: 0, length: 4, type: "user", isSelf: true }] } } }]),
    });
  };
  /** A question the bot keeps for the team until somebody taps. */
  const ask = async (text: string) => {
    await write(text);
    const waiting = async () => (await convex.query(api.line_ready.list, { token: token(), projectId }))!.questions.find(item => item.text === text);
    const deadline = Date.now() + 60_000;
    while (!await waiting()) {
      assert.ok(Date.now() < deadline, `"${text}" waits for the team`);
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    return (await waiting())!.id;
  };
  const listed = async () => (await convex.query(api.line_ready.list, { token: token(), projectId }))!;
  const state = async (id: string) => (await convex.query(api.line_ready.question, { token: token(), id }))!.state;
  return { ...group, write, ask, listed, state };
}

/** A shared Guide on a Ticket of this Project, published through the real route. */
async function guide(projectId: Id<"projects">) {
  const id = await convex.mutation(api.tickets.createTicket, { token: token(), requestId: crypto.randomUUID(), projectId, title: "Paper roll", description: "", media: [] });
  const ticket = (await convex.query(api.tickets.getTicket, { token: token(), id }))!, reference = formatTicketNumber(ticket.ticketNumber, ticket.projectKey);
  const example = new URL("../../scripts/ticket/examples/result/", import.meta.url);
  const content = JSON.parse(await readFile(new URL("result.json", example), "utf8")) as { parts: { type: string; sections?: { items: { moves: Record<string, unknown>[] }[] }[] }[] };
  const steps = content.parts.find(part => part.type === "steps")!.sections!.flatMap(section => section.items), both = (th: string, en: string) => ({ th, en });
  const names = [["เปิดฝาเครื่องพิมพ์", "Open the printer lid"], ["ใส่ม้วนกระดาษ", "Put the roll in"], ["ปิดฝาจนมีเสียงคลิก", "Close it until it clicks"]];
  const guide = {
    ...content, template: "guide", title: both("เปลี่ยนม้วนกระดาษ", "Change the paper roll"), summary: both("ใส่ม้วนใหม่ให้กระดาษอยู่ด้านล่าง", "Put a new roll in, paper under it."), status: undefined,
    parts: [{ type: "steps", sections: [{ name: both("เปลี่ยนกระดาษ", "Change the paper"), items: steps.slice(0, 3).map(({ moves }, index) =>
      ({ do: both(names[index][0], names[index][1]), moves: moves.map(({ say: _say, ...move }) => move) })) }] }],
  };
  const files = await Promise.all(["before.avif", "pay.avif", "settings.avif", "slip.avif"].map(async name => ({ path: name, bytes: await readFile(new URL(name, example)) })));
  const { siteUrl } = await convex.query(api.pages.publishTarget, { token: token() });
  const body = templateFormData(JSON.stringify(guide), files.map(({ path, bytes }) => ({ path, blob: new Blob([new Uint8Array(bytes)]) })));
  const response = await fetch(`${siteUrl}/v1/tickets/${reference}/pages`, { method: "POST", body, headers: { Authorization: `Bearer ${await fresh(token())}`, "Idempotency-Key": crypto.randomUUID() } });
  const published = await response.json() as { pageId: Id<"ticketPages"> };
  assert.equal(response.status, 201, JSON.stringify(published));
  await convex.mutation(api.pages.sharePage, { token: token(), id, pageId: published.pageId, audience: "link", requestId: crypto.randomUUID() });
  return { ticketId: id, pageId: published.pageId };
}

test("LINE ready answers: kept in a list, and sent to the group only by a tap", { timeout: 300_000 }, async () => {
  const { key, projectId, write, ask, listed, state } = await answeringGroup(), thai = answerCopy.th, english = answerCopy.en;
  const settings = `${baseURL}/staff/settings/line?project=${key}`;
  const paper = "เปลี่ยนกระดาษยังไง";
  const answer = "เปิดฝาแล้วใส่ม้วนใหม่ ให้กระดาษอยู่ด้านล่าง";

  const phone = await open(await browsers.get(), "staff", "th", undefined, { viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true });
  try {
    const { page } = phone;
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await page.goto(settings);
    await page.getByRole("heading", { name: thai.title, exact: true }).waitFor();
    await button(thai.add).tap();
    const editor = page.getByRole("dialog", { name: thai.addTitle, exact: true });
    await editor.getByRole("button", { name: thai.save, exact: true }).tap();
    await editor.getByText(thai.both, { exact: true }).waitFor();
    await editor.getByLabel(thai.question, { exact: true }).fill(paper);
    await editor.getByLabel(thai.answer, { exact: true }).fill(answer);
    await editor.getByLabel(thai.steps, { exact: true }).fill("เปิดฝาเครื่องพิมพ์\nใส่ม้วนกระดาษ\nปิดฝาจนมีเสียงคลิก");
    assert.equal(await editor.getByText(thai.both, { exact: true }).count(), 0, "what was wrong is no longer said");
    await shot(page, "phone-th-editor");
    await expectAccessible(page, "new ready answer");
    await editor.getByRole("button", { name: thai.save, exact: true }).tap();
    await editor.waitFor({ state: "hidden" });
    await page.getByText(thai.stats(0, 0), { exact: true }).waitFor();

    // Off and on, deleted and taken back.
    const use = page.getByRole("switch", { name: thai.on(paper), exact: true });
    await use.tap();
    await until(async () => !(await listed()).answers[0].on, "switched off");
    await use.tap();
    await until(async () => (await listed()).answers[0].on, "switched on");
    await button(thai.remove(paper)).tap();
    await page.getByRole("button", { name: thai.undo, exact: true }).tap();
    await until(async () => (await listed()).answers.length === 1, "brought back");

    const id = await ask(paper);
    await page.getByRole("button", { name: new RegExp(`^${paper}`) }).waitFor();
    await page.getByRole("heading", { name: thai.title, exact: true }).scrollIntoViewIfNeeded();
    await shot(page, "phone-th-list");
    await expectAccessible(page, "LINE page with a question waiting");
    await fits(page, "the phone");

    // From the inbox: the question, what would go, and three ways on.
    await page.goto(`${baseURL}/staff?project=${key}&view=board`);
    await page.getByRole("button", { name: new RegExp(`^${words("th", "ticketInbox")}`) }).tap();
    const row = page.getByRole("dialog", { name: words("th", "ticketInbox") }).getByRole("button", { name: new RegExp(`^LINE · ${paper}`) });
    await row.waitFor();
    await shot(page, "phone-th-inbox");
    await row.tap();
    const dialog = page.getByRole("dialog", { name: thai.asks, exact: true });
    await dialog.getByText(answer, { exact: true }).waitFor();
    await shot(page, "phone-th-question");
    await expectAccessible(page, "a question with the answer that fits");
    await dialog.getByRole("button", { name: thai.notNow, exact: true }).tap();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await state(id), "waiting");

    await page.getByRole("button", { name: new RegExp(`^${paper}`) }).tap();
    await dialog.getByRole("button", { name: thai.change, exact: true }).tap();
    await dialog.getByLabel(thai.answer, { exact: true }).fill(`${answer} (ม้วนสำรองอยู่ใต้เคาน์เตอร์)`);
    await shot(page, "phone-th-change");
    await expectAccessible(page, "changing an answer before it goes");
    await fits(page, "the phone");
    assert.equal(await state(id), "waiting");
    await dialog.getByRole("button", { name: thai.send, exact: true }).tap();
    await dialog.waitFor({ state: "hidden" });
    await until(async () => await state(id) === "sent", "the answer went");
    await page.getByText(thai.stats(1, 0), { exact: true }).waitFor();
    assert.deepEqual(phone.errors, []);
  } finally { await phone.context.close(); }

  // On a computer, in English: one that nothing fits, written and kept.
  const restart = "how do I restart the till?";
  const none = await ask(restart);
  const desktop = await open(await browsers.get(), "staff", "en", undefined, { viewport: { width: 1280, height: 900 } });
  try {
    const { page } = desktop;
    await page.goto(settings);
    await page.getByRole("heading", { name: english.title, exact: true }).scrollIntoViewIfNeeded();
    await shot(page, "computer-en-list");
    await expectAccessible(page, "LINE page with ready answers");
    // By keyboard.
    await page.getByRole("button", { name: /^how do I restart/ }).press("Enter");
    const dialog = page.getByRole("dialog", { name: english.asks, exact: true });
    await dialog.getByLabel(english.answer, { exact: true }).fill("Hold the power button for five seconds, then press it once.");
    await dialog.getByLabel(english.steps, { exact: true }).fill("Hold power for 5 seconds\nWait for the light to go off\nPress power once");
    await shot(page, "computer-en-write");
    await expectAccessible(page, "writing an answer");
    await dialog.getByRole("button", { name: english.send, exact: true }).press("Enter");
    await dialog.getByRole("button", { name: english.keep, exact: true }).waitFor();
    await shot(page, "computer-en-sent");
    await dialog.getByRole("button", { name: english.keep, exact: true }).press("Enter");
    const editor = page.getByRole("dialog", { name: english.addTitle, exact: true });
    assert.equal(await editor.getByLabel(english.question, { exact: true }).inputValue(), restart);
    await editor.getByRole("button", { name: english.save, exact: true }).press("Enter");
    await editor.waitFor({ state: "hidden" });
    await until(async () => (await listed()).answers.length === 2, "kept in the list");
    await until(async () => await state(none) === "sent", "the written answer went");

    // A guide gives an answer its words and its page.
    const { ticketId, pageId } = await guide(projectId);
    await page.goto(`${baseURL}/staff?project=${key}&view=board&ticket=${ticketId}&page=${pageId}`);
    await page.getByRole("button", { name: english.fromPage, exact: true }).click();
    const fromPage = page.getByRole("dialog", { name: english.addTitle, exact: true });
    assert.equal(await fromPage.getByLabel(english.question, { exact: true }).inputValue(), "Change the paper roll");
    assert.equal(await fromPage.getByLabel(english.steps, { exact: true }).inputValue(), "Open the printer lid\nPut the roll in\nClose it until it clicks");
    await fromPage.getByLabel(english.page, { exact: true }).locator(`option[value="${pageId}"]`).waitFor({ state: "attached" });
    assert.equal(await fromPage.getByLabel(english.page, { exact: true }).inputValue(), pageId);
    await shot(page, "computer-en-from-page");
    await expectAccessible(page, "an answer made from a guide");
    await fromPage.getByRole("button", { name: english.save, exact: true }).click();
    await fromPage.waitFor({ state: "hidden" });
    await until(async () => (await listed()).answers.length === 3, "made from the page");
    assert.deepEqual(desktop.errors.filter(message => !/Service worker is disabled because the context is sandboxed/.test(message)), []);
  } finally { await desktop.context.close(); }

  // The same on a computer in Thai, with the guide's answer picked and its button.
  const roll = "เปลี่ยนม้วนกระดาษยังไง";
  await convex.mutation(api.line_ready.save, { token: token(), projectId, id: (await listed()).answers[2].id, pageId: (await listed()).answers[2].page!.id,
    th: { question: "เปลี่ยนม้วนกระดาษ", answer: "ใส่ม้วนใหม่ให้กระดาษอยู่ด้านล่าง", steps: ["เปิดฝาเครื่องพิมพ์", "ใส่ม้วนกระดาษ", "ปิดฝาจนมีเสียงคลิก"] } });
  await ask(roll);
  const computer = await open(await browsers.get(), "staff", "th", undefined, { viewport: { width: 1280, height: 900 } });
  try {
    const { page } = computer;
    await page.goto(settings);
    await page.getByRole("heading", { name: thai.title, exact: true }).scrollIntoViewIfNeeded();
    await shot(page, "computer-th-list");
    await expectAccessible(page, "LINE page with ready answers, in Thai");
    await page.getByRole("button", { name: new RegExp(`^${roll}`) }).click();
    const dialog = page.getByRole("dialog", { name: thai.asks, exact: true });
    await dialog.getByText(thai.withPage("เปลี่ยนม้วนกระดาษ"), { exact: false }).waitFor();
    await shot(page, "computer-th-question");
    await expectAccessible(page, "a question whose answer has a page, in Thai");
    assert.deepEqual(computer.errors, []);
  } finally { await computer.context.close(); }

  // Every part of the page at once: a suggestion that waits, and a list long enough to start folded.
  await write("ช่วยดูเรื่องนี้ให้หน่อยได้ไหม?");
  // The bot waits a moment for a file before it reads.
  const deadline = Date.now() + 60_000;
  while (!(await convex.query(api.line_ai_reviews.list, { token: token(), projectId, paginationOpts: { numItems: 5, cursor: null } })).page.length) {
    assert.ok(Date.now() < deadline, "a suggestion waits");
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  for (const question of ["ปิดรอบขายยังไง", "เพิ่มสินค้าใหม่ยังไง", "ยกเลิกบิลยังไง"]) {
    await convex.mutation(api.line_ready.save, { token: token(), projectId, th: { question, answer: "ดูที่เมนูการขาย", steps: [] } });
  }
  for (const [name, viewport, mobile] of [["phone-th-page", { width: 360, height: 1900 }, true], ["computer-th-page", { width: 1280, height: 1700 }, false]] as const) {
    const whole = await open(await browsers.get(), "staff", "th", undefined, { viewport, hasTouch: mobile, isMobile: mobile });
    try {
      const { page } = whole;
      await page.goto(settings);
      const all = page.getByText(thai.all(6), { exact: true });
      await all.waitFor();
      await shot(page, name);
      await fits(page, name);
      await all.click();
      await page.getByRole("switch", { name: thai.on("ยกเลิกบิลยังไง"), exact: true }).waitFor();
      await expectAccessible(page, "the whole LINE page");
      assert.deepEqual(whole.errors, []);
    } finally { await whole.context.close(); }
  }
});
