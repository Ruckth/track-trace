// Resolving a Ticket somebody outside sees: the three lines, "Close only", and where they are read.
// Set STAFF_SHOTS to a directory to also keep screenshots of each screen.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { after } from "node:test";
import type { BrowserContext, Locator, Page } from "playwright";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { questionCopy } from "../../src/features/questions/question-copy";
import { closeDraftCopy } from "../../src/features/tickets/close-draft-copy";
import { staffCopy } from "../../src/lib/staff-copy";
import { parsePlanFile } from "../../shared/ticket-steps";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { expectAccessible } from "./a11y";
import { baseURL, convex, copy, open, seed, suiteBrowser, workflowTest as test } from "./harness";
import { lineGroup, until } from "./line-group";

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

async function shot(page: Page, name: string) {
  const directory = process.env.STAFF_SHOTS;
  if (!directory) return;
  mkdirSync(directory, { recursive: true });
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(directory, `${name}.png`) });
}
const fits = async (page: Page) => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, "page overflows sideways");

async function staff(language: "en" | "th" = "en", device = {}, configure?: (context: BrowserContext) => Promise<void>) {
  const f = await open(await browsers.get(), "staff", language, configure, device);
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

type SyncMessage = { type: string; requestId?: number; udfPath?: string; modifications?: { udfPath?: string }[] };
/** Changes what this browser says to the server, or answers in its place. */
const rewire = (change: (message: SyncMessage, answer: (reply: object) => void) => SyncMessage | undefined) => async (context: BrowserContext) => {
  await context.routeWebSocket(url => url.pathname.endsWith("/sync"), socket => {
    const server = socket.connectToServer();
    socket.onMessage(raw => {
      const message = change(JSON.parse(String(raw)), reply => socket.send(JSON.stringify(reply)));
      if (message) server.send(JSON.stringify(message));
    });
    server.onMessage(raw => socket.send(raw));
  });
};

/** A keyboard takes the lower part of a phone, and the field being typed in and both ways out stay above it. */
async function aboveKeyboard(page: Page, sheet: Locator, words: (typeof staffCopy)["en" | "th"], name: string) {
  const todo = sheet.getByLabel(words.closingTodo);
  // Both buttons are on, so a hit test can find them.
  for (const [label, text] of [[words.closingProblem, "Drawer stuck."], [words.closingChanged, "New spring."]] as const) {
    if (!await sheet.getByLabel(label).inputValue()) await sheet.getByLabel(label).fill(text);
  }
  await todo.focus();
  await page.setViewportSize({ width: 360, height: 400 });
  await page.waitForTimeout(300);
  await todo.evaluate(element => element.scrollIntoView({ block: "nearest" }));
  await shot(page, name);
  for (const control of [todo, sheet.getByRole("button", { name: words.closeOnly, exact: true }), sheet.getByRole("button", { name: words.closeSend, exact: true })]) {
    // Not only inside the screen: nothing may lie over it either.
    assert.equal(await control.evaluate(element => {
      const { top, bottom, left, width } = element.getBoundingClientRect();
      return top >= 0 && bottom <= innerHeight && element.contains(document.elementFromPoint(left + width / 2, bottom - 4));
    }), true, `covered: ${await control.evaluate(element => element.textContent || element.getAttribute("enterkeyhint"))}`);
  }
  await page.setViewportSize(phone.viewport);
}

test("closing: a resolve that fails keeps the text, and the next time starts empty", async () => {
  const ticket = await customerTicket(`Tax is missing ${crypto.randomUUID().slice(0, 6)}`);
  let fail = false;
  const f = await staff("en", {}, rewire((message, answer) => {
    if (!fail || message.type !== "Mutation" || message.udfPath !== "tickets:updateTicketStatus") return message;
    fail = false;
    answer({ type: "MutationResponse", requestId: message.requestId, success: false, result: "Connection interrupted", logLines: [] });
    return undefined;
  }));
  const { page, words, sheet, resolve } = f;
  const open = sheet(ticket.reference);
  const fields = [words.closingProblem, words.closingChanged].map(label => open.getByLabel(label));
  const values = () => Promise.all(fields.map(field => field.inputValue()));
  try {
    await page.goto(`${baseURL}/staff?project=POS&view=queue&ticket=${ticket.id}`);
    await resolve(ticket.reference).click();
    await fields[0].fill("No tax on the receipt.");
    await fields[1].fill("Tax is printed again.");
    fail = true;
    await open.getByRole("button", { name: words.closeSend, exact: true }).click();
    await open.waitFor({ state: "hidden" });
    await page.locator("[data-sonner-toast]").filter({ hasText: ticket.reference }).waitFor();
    assert.equal(await statusOf(ticket.id), "in_progress");
    await resolve(ticket.reference).click();
    assert.deepEqual(await values(), ["No tax on the receipt.", "Tax is printed again."]);
    await open.getByRole("button", { name: words.closeSend, exact: true }).click();
    await until(async () => await statusOf(ticket.id) === "done", "the resolved status");

    // Reopened and resolved again, with no other sheet in between.
    await page.getByRole("button", { name: `${copy("en", "queueReopen")} · ${ticket.reference}`, exact: true }).click();
    await until(async () => await statusOf(ticket.id) !== "done", "the reopened status");
    await resolve(ticket.reference).click();
    await open.waitFor();
    assert.deepEqual(await values(), ["", ""]);
    assert.equal(await open.getByRole("button", { name: words.closeSend, exact: true }).isDisabled(), true);
    assert.deepEqual(f.errors, []);
  } finally { await f.context.close(); }
});

test("closing: only a Ticket from a chat asks LINE first, and when that fails the sheet says so", async () => {
  const group = await lineGroup("U");
  async function staffTicket(title: string) {
    const { ticket } = await convex.mutation(api.tickets.createTextTicket, { token: staffToken(), projectKey: group.key, title, description: "Fixture", requestId: crypto.randomUUID() });
    await convex.mutation(api.tickets.updateTicketStatus, { token: staffToken(), id: ticket._id, status: "in_progress", expectedVersion: ticket.version });
    return { id: ticket._id, reference: formatTicketNumber(ticket.ticketNumber, group.key) };
  }
  const [alone, linked] = [await staffTicket("Nobody outside"), await staffTicket("From the group")];
  await group.link(linked.id);
  // The question about the chat fails for every Ticket here.
  const f = await staff("en", {}, rewire(message => {
    for (const asked of message.modifications ?? []) if (asked.udfPath === "line_news:forTicket") asked.udfPath = "line_news:unreachable";
    return message;
  }));
  const resolve = (reference: string) => f.page.getByRole("button", { name: `${copy("en", "queueResolve")} · ${reference} (${copy("en", "done")})`, exact: true });
  try {
    await f.page.goto(`${baseURL}/staff?project=${group.key}&view=queue`);
    // No chat: one tap resolves it, so nothing was asked first.
    await resolve(alone.reference).click();
    await until(async () => await statusOf(alone.id) === "done", "the resolved status");
    assert.equal(await f.page.getByRole("dialog").count(), 0);
    await resolve(linked.reference).click();
    await f.sheet(linked.reference).getByText(f.words.closeUnknown, { exact: true }).waitFor();
    await f.page.keyboard.press("Escape");
    await f.sheet(linked.reference).waitFor({ state: "hidden" });
    assert.equal(await statusOf(linked.id), "in_progress");
  } finally { await f.context.close(); }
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
    await aboveKeyboard(small.page, open, small.words, "close-sheet-phone-keyboard");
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

test("closing: the sheet says who reads, also with open steps and a question, in Thai on a phone", async () => {
  const group = await lineGroup("C"), { key } = group, project = { _id: group.projectId };
  const invite = await convex.mutation(api.identity.createCustomerInvitation, { token: staffToken(), projectId: project._id, eligibilityConfirmed: true });
  await convex.mutation(api.identity.joinWithInvitation, { token: customerToken(), invitation: invite.secret });
  const [member] = await convex.query(api.projects.listProjectMembers, { token: staffToken(), projectId: project._id });
  const found = group.chat;
  await convex.mutation(api.line.updateChat, { token: staffToken(), chatId: found._id, joinedAt: found.joinedAt, approve: true, allowCreate: false, notify: "own", ownerCustomerId: member.customerId });
  const ticket = await customerTicket("Printer offline", project._id);
  await group.link(ticket.id);
  const token = staffToken(), plan = parsePlanFile({ screens: { parts: ["Receipt"] } });
  await convex.mutation(api.steps.savePlan, { token, ticket: ticket.reference, ...plan });
  await convex.mutation(api.steps.approve, { token, id: ticket.id, revision: (await convex.query(api.steps.forTicket, { token, id: ticket.id }))!.revision });
  await convex.mutation(api.asks.sendYesNo, { token, ticketId: ticket.id, prompt: "Does it print now?", requestId: crypto.randomUUID() });
  const { version } = (await convex.query(api.tickets.getTicket, { token, id: ticket.id }))!;
  await convex.mutation(api.tickets.updateTicketStatus, { token, id: ticket.id, status: "in_progress", expectedVersion: version });

  for (const [device, name] of [[{}, "desktop"], [phone, "phone"]] as const) {
    const english = await staff("en", device);
    try {
      await english.page.goto(`${baseURL}/staff?project=${key}&view=queue&ticket=${ticket.id}`);
      await english.resolve(ticket.reference).click();
      const open = english.sheet(ticket.reference);
      await open.getByText(english.words.closeToBoth(found.name!) + english.words.closeToGroup, { exact: true }).waitFor();
      await open.getByText(english.words.unansweredTitle(1)).waitFor();
      await open.getByLabel(english.words.closingProblem).fill("The receipt printer stopped after midnight.");
      await open.getByLabel(english.words.closingChanged).fill("The till now uses Bangkok time.");
      await fits(english.page);
      await shot(english.page, `close-sheet-group-${name}`);
      if (device === phone) await aboveKeyboard(english.page, open, english.words, "close-sheet-group-phone-keyboard");
    } finally { await english.context.close(); }
  }

  const f = await staff("th", phone);
  try {
    await f.page.goto(`${baseURL}/staff?project=${key}&view=queue&ticket=${ticket.id}`);
    await f.resolve(ticket.reference).tap();
    const open = f.sheet(ticket.reference);
    await open.getByText(f.words.closeToBoth(found.name!) + f.words.closeToGroup, { exact: true }).waitFor();
    await open.getByLabel(f.words.closingProblem).fill("เครื่องพิมพ์ไม่ทำงาน");
    await open.getByLabel(f.words.closingChanged).fill("เปลี่ยนสายใหม่แล้ว");
    await fits(f.page);
    await shot(f.page, "close-sheet-group-phone-th");
    await expectAccessible(f.page, "closing sheet in Thai");
    await aboveKeyboard(f.page, open, f.words, "close-sheet-group-phone-keyboard-th");
    await open.getByRole("button", { name: f.words.closeSend, exact: true }).tap();
    await until(async () => await statusOf(ticket.id) === "done", "the resolved status");
    assert.equal((await linesOf(ticket.id))?.changed, "เปลี่ยนสายใหม่แล้ว");
    assert.deepEqual(f.errors, []);
  } finally {
    await f.context.close();
  }
});

test("closing: the AI drafts only the empty lines, on a phone in Thai and on a computer", async () => {
  const projectId = pos().id;
  await convex.action(api.line_ai_settings.testAndSave, { token: staffToken(), projectId, provider: "openrouter", apiKey: "local-line-ai-fixture-key" });
  try {
    for (const [language, device, name] of [["th", phone, "draft-th-phone"], ["th", {}, "draft-th-computer"], ["en", {}, "draft-en-computer"]] as const) {
      const ticket = await customerTicket(`Receipt ${crypto.randomUUID().slice(0, 6)}`);
      const f = await staff(language, device);
      const { page, words, sheet, resolve } = f;
      try {
        await page.goto(`${baseURL}/staff?project=POS&view=queue&ticket=${ticket.id}`);
        await resolve(ticket.reference).click();
        const open = sheet(ticket.reference);
        const problem = open.getByLabel(words.closingProblem), changed = open.getByLabel(words.closingChanged), todo = open.getByLabel(words.closingTodo);
        await problem.fill("Typed by staff");
        await open.getByRole("button", { name: closeDraftCopy[language].draft, exact: true }).click();
        await until(async () => await changed.inputValue() !== "", "the drafted line");
        assert.equal(await problem.inputValue(), "Typed by staff");
        // The AI had nothing to say here, so the line stays empty.
        assert.equal(await todo.inputValue(), "");
        assert.notEqual(await statusOf(ticket.id), "done");
        await fits(page);
        await expectAccessible(page, `closing sheet with a draft, ${language}`);
        await shot(page, name);
        const drafted = await changed.inputValue();
        await open.getByRole("button", { name: words.closeSend, exact: true }).click();
        await until(async () => await statusOf(ticket.id) === "done", "the resolved status");
        assert.deepEqual(await linesOf(ticket.id), { problem: "Typed by staff", changed: drafted });
        assert.deepEqual(f.errors, []);
      } finally { await f.context.close(); }
    }
  } finally {
    await convex.mutation(api.line_ai_settings.disable, { token: staffToken(), projectId });
  }
});

/** Holds back the answer to "Draft" until the test lets it through, as a slow AI would. */
async function slowDraft() {
  const held: (() => void)[] = [];
  const f = await staff("en", {}, async context => {
    await context.routeWebSocket(/\/sync$/, socket => {
      const server = socket.connectToServer(), asked = new Set<number>();
      socket.onMessage(message => {
        const sent = JSON.parse(String(message)) as { type: string; requestId?: number; udfPath?: string };
        if (sent.type === "Action" && sent.udfPath === "line_drafts:draft") asked.add(sent.requestId!);
        server.send(message);
      });
      server.onMessage(message => {
        const got = JSON.parse(String(message)) as { type: string; requestId?: number };
        if (got.type === "ActionResponse" && asked.has(got.requestId!)) held.push(() => socket.send(message));
        else socket.send(message);
      });
    });
  });
  return { ...f, held, release: () => held.splice(0).forEach(send => send()) };
}

test("closing: a slow draft never replaces words typed meanwhile, and leaves nothing behind a closed sheet", async () => {
  const projectId = pos().id;
  await convex.action(api.line_ai_settings.testAndSave, { token: staffToken(), projectId, provider: "openrouter", apiKey: "local-line-ai-fixture-key" });
  const f = await slowDraft();
  const { page, words, sheet, resolve } = f;
  const draft = closeDraftCopy.en.draft;
  try {
    const typed = await customerTicket(`Receipt ${crypto.randomUUID().slice(0, 6)}`);
    await page.goto(`${baseURL}/staff?project=POS&view=queue&ticket=${typed.id}`);
    await resolve(typed.reference).click();
    let open = sheet(typed.reference);
    await open.getByRole("button", { name: draft, exact: true }).click();
    await until(async () => f.held.length === 1, "the answer on its way");
    await open.getByLabel(words.closingChanged).fill("Typed while it ran");
    f.release();
    await until(async () => await open.getByLabel(words.closingProblem).inputValue() !== "", "the drafted line");
    assert.equal(await open.getByLabel(words.closingChanged).inputValue(), "Typed while it ran");
    await page.keyboard.press("Escape");
    await open.waitFor({ state: "hidden" });

    const left = await customerTicket(`Receipt ${crypto.randomUUID().slice(0, 6)}`);
    await page.goto(`${baseURL}/staff?project=POS&view=queue&ticket=${left.id}`);
    await resolve(left.reference).click();
    open = sheet(left.reference);
    await open.getByRole("button", { name: draft, exact: true }).click();
    await until(async () => f.held.length === 1, "the answer on its way");
    await page.keyboard.press("Escape");
    await open.waitFor({ state: "hidden" });
    f.release();
    // The answer has arrived once the server's side has been let through and the page has had time to use it.
    await page.waitForTimeout(500);
    await resolve(left.reference).click();
    for (const label of [words.closingProblem, words.closingChanged, words.closingTodo]) assert.equal(await open.getByLabel(label).inputValue(), "");
    assert.notEqual(await statusOf(left.id), "done");
    assert.equal(await linesOf(left.id), null);
    assert.deepEqual(f.errors, []);
  } finally {
    await f.context.close();
    await convex.mutation(api.line_ai_settings.disable, { token: staffToken(), projectId });
  }
});
