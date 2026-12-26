// Resolving a Ticket somebody outside sees: the three lines, "Close only", and where they are read.
// Set STAFF_SHOTS to a directory to also keep screenshots of each screen.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { after } from "node:test";
import type { FunctionReference } from "convex/server";
import type { Page } from "playwright";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { questionCopy } from "../../src/features/questions/question-copy";
import { staffCopy } from "../../src/lib/staff-copy";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { loadPorts } from "../../scripts/worktree-ports.mjs";
import { expectAccessible } from "./a11y";
import { baseURL, convex, copy, localIdentityAdmin, open, seed, suiteBrowser, workflowTest as test } from "./harness";

const browsers = suiteBrowser();
after(() => browsers.close());
const phone = { viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true };
const staffToken = () => seed.sessions[0];
const customerToken = () => seed.sessions[1];
const pos = () => seed.projects.find(project => project.key === "POS")!;

async function customerTicket(title: string, projectId = pos().id) {
  const id = await convex.mutation(api.tickets.createTicket, { token: customerToken(), projectId, title, description: "The receipt shows the wrong change.", media: [], requestId: crypto.randomUUID() });
  const { ticketNumber, projectKey, version } = (await convex.query(api.tickets.getTicket, { token: staffToken(), id }))!;
  // Somebody works on it, so Resolve is the move on offer.
  await convex.mutation(api.tickets.updateTicketStatus, { token: staffToken(), id, status: "in_progress", expectedVersion: version });
  return { id, reference: formatTicketNumber(ticketNumber, projectKey) };
}
const statusOf = async (id: Id<"tickets">) => (await convex.query(api.tickets.getTicket, { token: staffToken(), id }))!.status;
const linesOf = (id: Id<"tickets">) => convex.query(api.closings.forTicket, { token: staffToken(), ticketId: id });

async function until(check: () => Promise<boolean>, label: string) {
  const deadline = Date.now() + 10_000;
  while (!await check()) {
    assert.ok(Date.now() < deadline, `timed out waiting for ${label}`);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}
async function shot(page: Page, name: string) {
  const directory = process.env.STAFF_SHOTS;
  if (!directory) return;
  mkdirSync(directory, { recursive: true });
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(directory, `${name}.png`) });
}
const fits = async (page: Page) => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, "page overflows sideways");

async function staff(language: "en" | "th" = "en", device = {}) {
  const f = await open(await browsers.get(), "staff", language, undefined, device);
  await f.page.getByRole("dialog").getByRole("button", { name: copy(language, "closeDialog"), exact: true }).click();
  const words = staffCopy[language];
  const sheet = (reference: string) => f.page.getByRole("dialog", { name: words.closeTitle(reference), exact: true });
  const resolve = (reference: string) => f.page.getByRole("button", { name: `${copy(language, "queueResolve")} · ${reference}`, exact: true });
  return { ...f, words, sheet, resolve };
}

test("closing: the lines are typed with the keyboard, kept after Escape, sent, and read by staff and the customer", async () => {
  const ticket = await customerTicket(`Change is wrong ${crypto.randomUUID().slice(0, 6)}`);
  const f = await staff();
  const { page, words, sheet, resolve } = f;
  try {
    await page.goto(`${baseURL}/staff?project=POS&view=queue&ticket=${ticket.id}`);
    await resolve(ticket.reference).click();
    const open = sheet(ticket.reference);
    await open.getByText(words.closeToApp, { exact: true }).waitFor();
    const problem = open.getByLabel(words.closingProblem), changed = open.getByLabel(words.closingChanged), todo = open.getByLabel(words.closingTodo);
    const send = open.getByRole("button", { name: words.closeSend, exact: true });
    assert.equal(await send.isDisabled(), true);
    await problem.and(page.locator(":focus")).waitFor();
    await page.keyboard.type("The change on the receipt was wrong.");
    await page.keyboard.press("Enter");
    await changed.and(page.locator(":focus")).waitFor();
    await expectAccessible(page, "closing sheet");
    await shot(page, "close-sheet-desktop");

    await page.keyboard.press("Escape");
    await open.waitFor({ state: "hidden" });
    assert.notEqual(await statusOf(ticket.id), "done");
    await resolve(ticket.reference).click();
    assert.equal(await problem.inputValue(), "The change on the receipt was wrong.");
    await changed.fill("The till now rounds the right way.");
    await changed.press("Enter");
    await todo.and(page.locator(":focus")).waitFor();
    await page.keyboard.type("Restart the till once.");
    await page.keyboard.press("Enter");
    await until(async () => await statusOf(ticket.id) === "done", "the resolved status");
    assert.deepEqual(await linesOf(ticket.id), { problem: "The change on the receipt was wrong.", changed: "The till now rounds the right way.", todo: "Restart the till once." });
    const shown = page.locator("[data-closing]");
    await shown.getByText("The till now rounds the right way.").waitFor();
    await shown.scrollIntoViewIfNeeded();
    await shot(page, "close-staff-ticket");
    await expectAccessible(page, "resolved Ticket with its lines");
    assert.deepEqual(f.errors, []);
  } finally { await f.context.close(); }

  for (const device of [phone, {}]) {
    const customer = await open(await browsers.get(), "customer", "en", undefined, device);
    try {
      await customer.page.goto(`${baseURL}/customer?project=POS&ticket=${ticket.id}`);
      const shown = customer.page.locator("[data-closing]").filter({ hasText: "Restart the till once." }).last();
      await shown.getByText("The change on the receipt was wrong.").waitFor();
      await customer.page.getByText(questionCopy.en.isItFixed, { exact: true }).last().waitFor();
      await shown.scrollIntoViewIfNeeded();
      await fits(customer.page);
      await shot(customer.page, `close-customer-${device === phone ? "phone" : "desktop"}`);
      if (device === phone) {
        await expectAccessible(customer.page, "customer issue with what was fixed");
        await customer.page.goto(`${baseURL}/customer?project=POS`);
        await customer.page.locator(`[data-turn-row][data-ticket-row="${ticket.id}"]`).getByText("Restart the till once.").waitFor();
        await fits(customer.page);
        await shot(customer.page, "close-customer-home-phone");
      }
      assert.deepEqual(customer.errors, []);
    } finally { await customer.context.close(); }
  }
});

test("closing: Close only is one tap on a phone, and Escape on the Board keeps the Ticket open", async () => {
  const [quick, board] = [await customerTicket(`Drawer stuck ${crypto.randomUUID().slice(0, 6)}`), await customerTicket(`Board ${crypto.randomUUID().slice(0, 6)}`)];
  const small = await staff("en", phone);
  try {
    await small.page.goto(`${baseURL}/staff?project=POS&view=queue&ticket=${quick.id}`);
    await small.resolve(quick.reference).tap();
    const open = small.sheet(quick.reference);
    const only = open.getByRole("button", { name: small.words.closeOnly, exact: true });
    // No keyboard opens over the way out.
    await only.and(small.page.locator(":focus")).waitFor();
    await fits(small.page);
    await shot(small.page, "close-sheet-phone");
    await expectAccessible(small.page, "closing sheet on a phone");
    await only.tap();
    await until(async () => await statusOf(quick.id) === "done", "the resolved status");
    assert.equal(await linesOf(quick.id), null);
    assert.deepEqual(small.errors, []);
  } finally { await small.context.close(); }

  const wide = await staff();
  try {
    await wide.page.goto(`${baseURL}/staff?project=POS&view=board&ticket=${board.id}`);
    const ticket = wide.page.getByRole("dialog", { name: board.reference, exact: true });
    await ticket.getByRole("button", { name: `${copy("en", "queueResolve")} · ${board.reference}`, exact: true }).click();
    await wide.sheet(board.reference).waitFor();
    await wide.page.keyboard.press("Escape");
    await wide.sheet(board.reference).waitFor({ state: "hidden" });
    await ticket.waitFor();
    assert.notEqual(await statusOf(board.id), "done");
    assert.deepEqual(wide.errors, []);
  } finally { await wide.context.close(); }
});

test("closing: the sheet names the LINE group, in Thai", async () => {
  const key = `C${crypto.randomUUID().replace(/-/g, "").slice(0, 7).toUpperCase()}`;
  const project = await convex.mutation(api.projects.createProject, { token: staffToken(), name: `LINE ${key}`, key });
  const admin = localIdentityAdmin();
  const { slug } = await admin(internal.line_local.seed, { projectKey: key });
  await admin(internal.line_local.replay as unknown as FunctionReference<"mutation", "internal", { sitePort: number; botSelector: string; fixture: string }>, {
    sitePort: Number(loadPorts().CONVEX_SITE_PORT), botSelector: slug,
    fixture: JSON.stringify([{ webhookEventId: crypto.randomUUID(), timestamp: Date.now(), source: { type: "group", groupId: key }, replyToken: "fixture-reply-token", type: "join" }]),
  });
  const [bot] = await convex.query(api.line.listBots, { token: staffToken(), projectId: project._id });
  const chat = async () => (await convex.query(api.line.listChats, { token: staffToken(), botId: bot._id }))[0];
  await until(async () => Boolean(await chat()), "the group");
  const invite = await convex.mutation(api.identity.createCustomerInvitation, { token: staffToken(), projectId: project._id, eligibilityConfirmed: true });
  await convex.mutation(api.identity.joinWithInvitation, { token: customerToken(), invitation: invite.secret });
  const [member] = await convex.query(api.projects.listProjectMembers, { token: staffToken(), projectId: project._id });
  const found = await chat();
  await convex.mutation(api.line.updateChat, { token: staffToken(), chatId: found._id, joinedAt: found.joinedAt, approve: true, allowCreate: false, notify: "own", ownerCustomerId: member.customerId });
  const ticket = await customerTicket("Printer offline", project._id);
  await admin(internal.line_local.link, { ticketId: ticket.id });

  const f = await staff("th", phone);
  try {
    await f.page.goto(`${baseURL}/staff?project=${key}&view=queue&ticket=${ticket.id}`);
    await f.resolve(ticket.reference).tap();
    const open = f.sheet(ticket.reference);
    await open.getByText(f.words.closeToLine(found.name), { exact: true }).waitFor();
    await open.getByLabel(f.words.closingProblem).fill("เครื่องพิมพ์ไม่ทำงาน");
    await open.getByLabel(f.words.closingChanged).fill("เปลี่ยนสายใหม่แล้ว");
    await fits(f.page);
    await shot(f.page, "close-sheet-phone-th");
    await expectAccessible(f.page, "closing sheet in Thai");
    await open.getByRole("button", { name: f.words.closeSend, exact: true }).tap();
    await until(async () => await statusOf(ticket.id) === "done", "the resolved status");
    assert.equal((await linesOf(ticket.id))?.changed, "เปลี่ยนสายใหม่แล้ว");
    assert.deepEqual(f.errors, []);
  } finally {
    await f.context.close();
    await admin(internal.projects.setArchived, { projectId: project._id, archived: true });
  }
});
