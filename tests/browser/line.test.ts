// The LINE settings page, with the local fixture bot: LINE and the AI provider are simulated.
// Set STAFF_SHOTS to a directory to also keep screenshots of each screen.
// LINE_SUGGESTIONS=1 adds the suggestions, which the server shows two minutes after the message.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { after } from "node:test";
import type { FunctionReference } from "convex/server";
import type { Page } from "playwright";
import { api, internal } from "../../convex/_generated/api";
import { loadPorts } from "../../scripts/worktree-ports.mjs";
import { lineTexts } from "../../shared/line-messages";
import { lineCopy } from "../../src/features/line/line-copy";
import { expectAccessible } from "./a11y";
import { baseURL, convex, copy as words, localIdentityAdmin, open, seed, suiteBrowser, workflowTest as test } from "./harness";
import { until } from "./line-group";

const browsers = suiteBrowser();
after(() => browsers.close());
const token = () => seed.sessions[0];

/** A Project of its own with a bot that just joined one group. */
async function joinedGroup() {
  const key = `L${crypto.randomUUID().replace(/-/g, "").slice(0, 7).toUpperCase()}`;
  const project = await convex.mutation(api.projects.createProject, { token: token(), name: `LINE ${key}`, key });
  const admin = localIdentityAdmin();
  const { slug } = await admin(internal.line_local.seed, { projectKey: key });
  const deliver = async (event: object) => await admin(internal.line_local.replay as unknown as FunctionReference<"mutation", "internal", { sitePort: number; botSelector: string; fixture: string }>, {
    sitePort: Number(loadPorts().CONVEX_SITE_PORT), botSelector: slug,
    fixture: JSON.stringify([{ webhookEventId: crypto.randomUUID(), timestamp: Date.now(), source: { type: "group", groupId: `C${key}` }, replyToken: "fixture-reply-token", ...event }]),
  });
  await deliver({ type: "join" });
  const [bot] = await convex.query(api.line.listBots, { token: token(), projectId: project._id });
  const chat = async () => (await convex.query(api.line.listChats, { token: token(), botId: bot._id }))[0];
  // The webhook answers first and adds the chat a moment later.
  for (let tries = 0; !await chat(); tries++) {
    assert.ok(tries < 100, "the bot joined the group");
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  after(async () => { await admin(internal.projects.setArchived, { projectId: project._id, archived: true }); });
  const forgetNames = () => admin(internal.line_local.forgetNames, { projectKey: key });
  return { key, projectId: project._id, name: bot.name, chat, deliver, forgetNames };
}

async function shot(page: Page, name: string) {
  const directory = process.env.STAFF_SHOTS;
  if (!directory) return;
  mkdirSync(directory, { recursive: true });
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(directory, `${name}.png`) });
}

test("LINE: a new chat is approved in one tap, can be taken back, and is never a dead end", async () => {
  const { key, chat, forgetNames } = await joinedGroup();
  // LINE's name went after a day. The opened page asks for it again.
  await forgetNames();
  assert.equal((await chat()).name, undefined);
  const { page, context, errors } = await open(await browsers.get(), "staff", "en", undefined, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const says = (text: RegExp) => page.locator("[id^=line-chat-]").filter({ hasText: text });
  try {
    await page.goto(`${baseURL}/staff/settings/line?project=${key}`);
    // It waits on the first LINE screen: nobody has to open the bot to find it.
    await page.getByRole("heading", { name: /^Waiting for you \(1\)/ }).waitFor();
    await button("Approve chat").scrollIntoViewIfNeeded();
    await shot(page, "line-phone-waiting");
    await expectAccessible(page, "LINE chat waiting for approval");
    // The name is LINE's until staff write one, which is saved as ours with the same one tap.
    const chatName = () => page.getByLabel("Chat name", { exact: true });
    await page.getByText("Fixture group", { exact: true }).waitFor();
    assert.equal(await chatName().inputValue(), "Fixture group");
    const desk = await open(await browsers.get(), "staff", "en", undefined, { viewport: { width: 1280, height: 800 } });
    try {
      await desk.page.goto(`${baseURL}/staff/settings/line?project=${key}`);
      await desk.page.getByLabel("Chat name", { exact: true }).waitFor();
      await shot(desk.page, "line-desktop-waiting");
    } finally { await desk.context.close(); }

    await button("Reject").tap();
    await says(/^Rejected\./).and(page.locator(":focus")).waitFor();
    assert.equal((await chat()).state, "rejected");
    await button("Approve chat").tap();
    await says(/^Approved\./).and(page.locator(":focus")).waitFor();
    assert.equal((await chat()).state, "active");
    await page.getByRole("button", { name: /^Undo: / }).tap();
    await says(/^Approve it so this group’s requests/).waitFor();
    assert.equal((await chat()).state, "pending");
    assert.equal((await chat()).displayNameOverride, undefined);
    await chatName().fill("Front shop");
    await chatName().press("Enter");
    await says(/connect or resume the Project AI connection first/).waitFor();
    assert.equal((await chat()).displayNameOverride, "Front shop");
    await page.getByText("Front shop", { exact: true }).waitFor();

    // Connecting the provider brings the next step to the same place.
    await page.getByLabel("API key", { exact: true }).fill("local-line-ai-fixture-key");
    await button("Test and save").tap();
    await button("Turn on assistant").waitFor();
    await button("Turn on assistant").scrollIntoViewIfNeeded();
    await page.getByText("Tell the group first: messages to the bot are read by Google Gemini.", { exact: true }).waitFor();
    await shot(page, "line-phone-approved");
    await button("Turn on assistant").tap();
    await button("Turn on assistant").waitFor({ state: "hidden" });
    assert.equal((await chat()).assistantEnabled, true);

    // The key cannot be brought back, so this asks, and offers the way that keeps it.
    await button("Disconnect provider").tap();
    const question = page.getByRole("alertdialog", { name: "Disconnect Google Gemini?" });
    await question.getByText(/API key is deleted/).waitFor();
    await shot(page, "line-phone-disconnect");
    await question.getByRole("button", { name: "Pause assistant", exact: true }).tap();
    await button("Resume assistant").waitFor();
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("LINE: the Thai app is in Thai, and the AI connection waits for the first bot", async () => {
  const copy = lineCopy.th, { key } = await joinedGroup();
  const { page, context, errors } = await open(await browsers.get(), "staff", "th", undefined, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const connection = page.getByRole("heading", { name: copy.connection, exact: true });
  try {
    await page.goto(`${baseURL}/staff/settings/line?project=POS`);
    await page.getByText(copy.noBots, { exact: true }).waitFor();
    assert.equal(await connection.count(), 0);
    await page.getByRole("button", { name: copy.addBot, exact: true }).tap();
    // The form says where LINE keeps the two keys it asks for.
    await page.getByText(copy.whereToFind, { exact: true }).waitFor();
    await page.getByRole("link", { name: copy.openConsole, exact: true }).and(page.locator('[href^="https://developers.line.biz/console"]')).waitFor();
    await shot(page, "line-phone-add-th");
    await expectAccessible(page, "LINE Add form in Thai");

    await page.goto(`${baseURL}/staff/settings/line?project=${key}`);
    await connection.waitFor();
    await page.getByText(copy.connectionWhat, { exact: true }).waitFor();
    // Names of bots, chats, AI providers and languages are not ours to translate.
    const english = (await page.getByRole("dialog").innerText()).split("\n").filter(line => /[A-Za-z]/.test(line) && !/[ก-๙]/.test(line));
    assert.deepEqual(english.filter(line => !/^LINE$|^Fixture group$|bot L|@fixture|^(Google Gemini|OpenAI|OpenRouter|Anthropic Claude|English)$/.test(line)), []);
    await expectAccessible(page, "LINE in Thai");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("LINE: staff see that the group reads along, and who answered there", async () => {
  const { key, projectId, chat, deliver } = await joinedGroup();
  const invite = await convex.mutation(api.identity.createCustomerInvitation, { token: token(), projectId, eligibilityConfirmed: true });
  await convex.mutation(api.identity.joinWithInvitation, { token: seed.sessions[1], invitation: invite.secret });
  const [member] = await convex.query(api.projects.listProjectMembers, { token: token(), projectId });
  const { page, context, errors } = await open(await browsers.get(), "staff", "en", undefined, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const news = page.getByRole("switch", { name: "Send news to this group", exact: true });
  try {
    await page.goto(`${baseURL}/staff/settings/line?project=${key}`);
    await news.and(page.locator(":checked")).waitFor();
    await page.getByText("Without a customer, only the status goes there.", { exact: true }).waitFor();
    // Their only person is chosen with the customer, so the bot has somebody to open Tickets for.
    const customer = (await convex.query(api.businesses.list, { token: token(), projectId })).customers.find(row => row.people.some(person => person.personId === member.customerId))!;
    await page.getByRole("combobox", { name: "Customer (optional)", exact: true }).fill(customer.name);
    await page.getByRole("option", { name: new RegExp(`^${customer.name}`) }).tap();
    const person = page.getByLabel("Person", { exact: true });
    assert.equal(await person.inputValue(), member.customerId);
    await person.selectOption("");
    await page.getByText("The bot sends news here. Choose a person too if it should open Tickets.", { exact: true }).waitFor();
    await person.selectOption(member.customerId);
    await page.getByText("Status, replies and questions about its Tickets.", { exact: true }).waitFor();
    await news.scrollIntoViewIfNeeded();
    await shot(page, "line-phone-news");
    await expectAccessible(page, "LINE chat with news");
    await button("Approve chat").tap();
    await page.locator("[id^=line-chat-]").filter({ hasText: /^Approved\./ }).waitFor();
    const approved = await chat();
    assert.deepEqual([approved.state, approved.notify, approved.businessId, approved.ownerCustomerId], ["active", "own", customer.businessId, member.customerId]);

    const ticketId = await convex.mutation(api.tickets.createTicket, { token: seed.sessions[1], projectId, title: "Printer offline", description: "It stopped at noon.", media: [], requestId: crypto.randomUUID() });
    await localIdentityAdmin()(internal.line_local.link, { ticketId });
    await page.goto(`${baseURL}/staff?project=${key}&view=board&ticket=${ticketId}`);
    await page.getByText("Also goes to LINE · Fixture group", { exact: true }).waitFor();
    const { id } = await convex.mutation(api.asks.sendYesNo, { token: token(), ticketId, prompt: "Does it print now?", requestId: crypto.randomUUID() });
    const { sentAt } = await convex.query(api.asks.get, { token: token(), id });
    await deliver({ type: "postback", source: { type: "group", groupId: `C${key}`, userId: "Usom" }, postback: { data: `1|ask|${id}|${sentAt}|yes` } });
    const answered = page.getByRole("article", { name: "Does it print now?", exact: true });
    await answered.getByText("LINE · Fixture user", { exact: true }).waitFor();
    await answered.getByText("Yes", { exact: true }).waitFor();
    await page.getByText("Also goes to LINE · Fixture group", { exact: true }).scrollIntoViewIfNeeded();
    await shot(page, "line-phone-ticket");
    await expectAccessible(page, "Ticket that came from LINE");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("LINE: the bot answers by itself once staff have seen what the group is told", { timeout: 180_000 }, async () => {
  const { key, projectId, name, chat, deliver } = await joinedGroup();
  const invite = await convex.mutation(api.identity.createCustomerInvitation, { token: token(), projectId, eligibilityConfirmed: true });
  await convex.mutation(api.identity.joinWithInvitation, { token: seed.sessions[1], invitation: invite.secret });
  const [member] = await convex.query(api.projects.listProjectMembers, { token: token(), projectId });
  const waiting = await chat();
  const target = { token: token(), chatId: waiting._id, joinedAt: waiting.joinedAt };
  await convex.mutation(api.line.updateChat, { ...target, approve: true, notify: "own", allowCreate: true, ownerCustomerId: member.customerId });
  await convex.action(api.line_ai_settings.testAndSave, { token: token(), projectId, provider: "openrouter", apiKey: "local-line-ai-fixture-key" });
  const itself = async () => (await chat()).itselfAt !== undefined;

  // A small phone, in Thai: what the group is told is read before anything is switched.
  const copy = lineCopy.th;
  const phone = await open(await browsers.get(), "staff", "th", undefined, { viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true });
  try {
    const { page } = phone;
    await page.goto(`${baseURL}/staff/settings/line?project=${key}`);
    await page.getByRole("button", { name: new RegExp(`^${name} `) }).tap();
    const modes = page.getByRole("group", { name: copy.assistantIn("Fixture group"), exact: true });
    const answers = modes.getByRole("button", { name: copy.modeAnswers, exact: true });
    await answers.scrollIntoViewIfNeeded();
    await shot(page, "line-phone-modes-th");
    await answers.tap();
    const question = page.getByRole("alertdialog", { name: copy.answerTitle("Fixture group") });
    await question.getByText(lineTexts.th.ownWords, { exact: true }).waitFor();
    await shot(page, "line-phone-answers-th");
    await expectAccessible(page, "LINE answer by itself, in Thai");
    assert.equal(await itself(), false);
    await question.getByRole("button", { name: copy.turnOn, exact: true }).tap();
    await answers.and(page.locator("[aria-pressed=true]")).waitFor();
    for (let tries = 0; (await chat()).told !== "yes"; tries++) {
      assert.ok(tries < 100, "the group was told");
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    await page.getByText(copy.telling, { exact: true }).waitFor({ state: "hidden" });
    await shot(page, "line-phone-answering-th");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, "nothing is wider than the phone");
    assert.deepEqual(phone.errors, []);
  } finally { await phone.context.close(); }

  // Somebody writes to the bot. The fixture AI takes every message for a new problem.
  await deliver({
    type: "message", mode: "active", source: { type: "group", groupId: `C${key}`, userId: "Usom" },
    message: { id: `${key}-own`, type: "text", text: "@Bot The kitchen printer prints nothing", mention: { mentionees: [{ index: 0, length: 4, type: "user", isSelf: true }] } },
  });
  const opened = async () => (await convex.query(api.tickets.searchTickets, { token: token(), projectId, search: "kitchen printer", lifecycle: "active" })).matches;
  for (let tries = 0; !(await opened()).length; tries++) {
    assert.ok(tries < 120, "the bot opened a Ticket");
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  const [ticket] = await opened();

  const desktop = await open(await browsers.get(), "staff", "en");
  try {
    const { page } = desktop, english = lineCopy.en;
    await page.goto(`${baseURL}/staff?project=${key}&view=board&ticket=${ticket._id}`);
    await page.getByText(/^Opened by customer via LINE/).waitFor();
    await page.getByRole("button", { name: "History", exact: true }).click();
    await page.getByText(/LINE · Fixture user/).first().waitFor();
    await shot(page, "line-desktop-opened");
    await page.goto(`${baseURL}/staff/settings/line?project=${key}`);
    await page.getByRole("button", { name: new RegExp(`^${name} `) }).click();
    const modes = page.getByRole("group", { name: english.assistantIn("Fixture group"), exact: true });
    await modes.getByRole("button", { name: english.modeAnswers, exact: true }).and(page.locator("[aria-pressed=true]")).waitFor();
    await modes.scrollIntoViewIfNeeded();
    await shot(page, "line-desktop-answering");
    await expectAccessible(page, "LINE chat the bot answers");
    // By keyboard: back to suggesting, and on again without a second message to the group.
    await modes.getByRole("button", { name: english.modeSuggests, exact: true }).press("Enter");
    await modes.getByRole("button", { name: english.modeSuggests, exact: true }).and(page.locator("[aria-pressed=true]")).waitFor();
    await modes.getByRole("button", { name: english.modeAnswers, exact: true }).press("Enter");
    const question = page.getByRole("alertdialog", { name: english.answerTitle("Fixture group") });
    await question.getByText(english.answerTold, { exact: true }).waitFor();
    await shot(page, "line-desktop-answers-again");
    await question.getByRole("button", { name: english.turnOn, exact: true }).press("Enter");
    await modes.getByRole("button", { name: english.modeAnswers, exact: true }).and(page.locator("[aria-pressed=true]")).waitFor();
    assert.deepEqual(desktop.errors, []);
  } finally { await desktop.context.close(); }

  // What the bot is not sure of waits for staff, with one line in the inbox of whoever takes in new work.
  const settings = await convex.query(api.ticket_routing.getSettings, { token: token(), projectId });
  const directory = await convex.query(api.identity.listStaffDirectory, { token: token() });
  const staffId = (person: string) => directory.find(member => member.name === person)!.staffId;
  await convex.mutation(api.ticket_routing.saveConfiguration, {
    token: token(), projectId, expectedGeneration: settings!.policy.policyGeneration,
    areas: [{ code: "hardware", en: "Hardware", th: "ฮาร์ดแวร์", primary: [staffId("Local Owner")], fallback: [staffId("Local Staff")], active: true }],
    products: [{ code: "printer", en: "Printer", th: "เครื่องพิมพ์", meaning: "Receipt printer" }],
    symptoms: [{ code: "blank", en: "Blank receipt", th: "ใบเสร็จว่าง", meaning: "Blank paper" }],
    rules: [], intake: [staffId("Local Owner")], backup: staffId("Local Staff"),
  });
  await deliver({
    type: "message", mode: "active", source: { type: "group", groupId: `C${key}`, userId: "Usom" },
    message: { id: `${key}-unsure`, type: "text", text: "@Bot Is it like that with the drawer too?", mention: { mentionees: [{ index: 0, length: 4, type: "user", isSelf: true }] } },
  });
  const waits = async () => (await convex.query(api.line_ai_reviews.list, { token: token(), projectId, paginationOpts: { numItems: 5, cursor: null } })).page;
  for (let tries = 0; !(await waits()).length; tries++) {
    assert.ok(tries < 120, "a suggestion waits");
    await new Promise(resolve => setTimeout(resolve, 500));
  }

  const views = [
    ["computer-en", "en", { width: 1280, height: 900 }], ["computer-th", "th", { width: 1280, height: 900 }], ["phone-th", "th", { width: 360, height: 780 }],
  ] as const;
  const each = async (show: (page: Page, name: string, language: "en" | "th", phone: boolean) => Promise<void>) => {
    for (const [name, language, viewport] of views) {
      const phone = viewport.width < 500;
      const view = await open(await browsers.get(), "staff", language, undefined, { viewport, hasTouch: phone, isMobile: phone });
      try {
        await show(view.page, name, language, phone);
        assert.equal(await view.page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, `nothing is wider than ${name}`);
        assert.deepEqual(view.errors, []);
      } finally { await view.context.close(); }
    }
  };
  await each(async (page, where, language) => {
    await page.goto(`${baseURL}/staff?project=${key}&view=board`);
    await page.getByRole("button", { name: new RegExp(`^${words(language, "ticketInbox")}`) }).click();
    const row = page.getByRole("dialog", { name: words(language, "ticketInbox") }).getByRole("button", { name: /^LINE · / });
    await row.waitFor();
    await shot(page, `line-${where}-inbox`);
    await expectAccessible(page, `${where} inbox with a LINE suggestion`);
    // A tap opens the LINE page, where it waits.
    await row.click();
    const reading = page.getByText(lineCopy[language].notSure(), { exact: true });
    await reading.scrollIntoViewIfNeeded();
    await shot(page, `line-${where}-unsure`);
    await expectAccessible(page, `${where} suggestion the AI was not sure of`);
  });

  // Paused, a chat on Answers says that messages to the bot are not read.
  const { connection } = await convex.query(api.line_ai_settings.get, { token: token(), projectId });
  await convex.mutation(api.line_ai_settings.setPaused, { token: token(), projectId, paused: true, expectedRevision: connection!.revision });
  await each(async (page, where, language, phone) => {
    await page.goto(`${baseURL}/staff/settings/line?project=${key}`);
    const chats = page.getByRole("button", { name: new RegExp(`^${name} `) });
    await (phone ? chats.tap() : chats.click());
    const line = page.getByText(lineCopy[language].answerStopped("paused"), { exact: true });
    await line.scrollIntoViewIfNeeded();
    await shot(page, `line-${where}-paused`);
    await expectAccessible(page, `${where} chat whose assistant is paused`);
  });
});

test("LINE: a suggestion waits before it is sent, and keeps its Undo while another screen is open", { skip: !process.env.LINE_SUGGESTIONS, timeout: 300_000 }, async () => {
  const { key, projectId, name, chat, deliver } = await joinedGroup();
  const waiting = await chat();
  const target = { token: token(), chatId: waiting._id, joinedAt: waiting.joinedAt };
  await convex.mutation(api.line.updateChat, { ...target, approve: true, notify: "own", allowCreate: true });
  await convex.action(api.line_ai_settings.testAndSave, { token: token(), projectId, provider: "gemini", apiKey: "local-line-ai-fixture-key" });
  await convex.mutation(api.line.setAssistantEnabled, { ...target, enabled: true });
  for (const [index, text] of ["The drawer is stuck", "The printer is out of paper", "Thanks everyone"].entries()) await deliver({
    type: "message", mode: "active", source: { type: "group", groupId: `C${key}`, userId: `Usender${index}` },
    message: { id: `${key}-${index}`, type: "text", text: `@Bot ${text}`, mention: { mentionees: [{ index: 0, length: 4, type: "user", isSelf: true }] } },
  });
  const titles = async () => (await convex.query(api.tickets.searchTickets, { token: token(), projectId, search: "Fixture LINE request", lifecycle: "active" })).matches.length;

  const { page, context, errors } = await open(await browsers.get(), "staff", "en");
  const heading = (count: number) => page.getByRole("heading", { name: count ? `LINE Ticket suggestions (${count})` : "LINE Ticket suggestions", exact: true });
  const button = (label: string) => page.getByRole("button", { name: label, exact: true });
  const elsewhere = async () => {
    await page.getByRole("button", { name: new RegExp(`^${name} `) }).click();
    await button("← LINE bots").waitFor();
  };
  try {
    await page.goto(`${baseURL}/staff/settings/line?project=${key}`);
    await heading(3).waitFor({ timeout: 200_000 });
    await button("Create and send").first().scrollIntoViewIfNeeded();
    await shot(page, "line-desktop-suggestion");
    await expectAccessible(page, "LINE suggestions");

    await button("Create and send").first().press("Enter");
    await button("Undo").and(page.locator(":focus")).waitFor();
    await page.getByText(/^Creating the Ticket and replying in \d s$/).waitFor();
    await shot(page, "line-desktop-suggestion-held");
    await button("Undo").press("Enter");
    await button("Create and send").first().and(page.locator(":focus")).waitFor();

    // Dismissing erases the message, so a look at another screen must not hurry it.
    await button("Dismiss").first().click();
    await elsewhere();
    await button("← LINE bots").click();
    await page.getByText("Dismissed “Fixture LINE request”", { exact: true }).last().waitFor();
    await button("Undo").click();
    await heading(3).waitFor();
    assert.equal(await button("Create and send").count(), 3);
    assert.equal(await titles(), 0, "nothing was sent so far");

    await button("Create and send").first().click();
    await elsewhere();
    await page.getByText(/ created and reply queued$/).waitFor();
    assert.equal(await titles(), 1);
    await button("← LINE bots").click();
    await heading(2).waitFor();

    await button("Create and send").first().click();
    await button("Send now").click();
    await heading(1).waitFor();
    assert.equal(await titles(), 2);
    await button("Dismiss").click();
    await heading(0).waitFor({ timeout: 20_000 });
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("LINE: the question after a new issue is reworded and switched off, and the owner picks the model, in Thai on a phone and on a computer", async () => {
  const { key, projectId } = await joinedGroup();
  await convex.action(api.line_ai_settings.testAndSave, { token: token(), projectId, provider: "openrouter", apiKey: "local-line-ai-fixture-key" });
  const question = () => convex.query(api.line_work.get, { token: token(), projectId });
  const sizes = [["th", { viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true }, "th-phone"], ["th", { viewport: { width: 1280, height: 900 } }, "th-computer"], ["en", { viewport: { width: 1280, height: 900 } }, "en-computer"]] as const;
  for (const [language, device, name] of sizes) {
    const copy = lineCopy[language];
    const { page, context, errors } = await open(await browsers.get(), "staff", language, undefined, device);
    try {
      await page.goto(`${baseURL}/staff/settings/line?project=${key}`);
      const heading = page.getByRole("heading", { name: copy.workTitle, exact: true });
      await heading.waitFor();
      const section = heading.locator("..");
      const ask = section.getByRole("switch", { name: copy.workAsk });
      await section.getByText(copy.workWords, { exact: true }).click();
      const field = section.getByLabel(language === "th" ? copy.workThai : copy.workEnglish, { exact: true });
      const words = `${language === "th" ? "ร้านยังเปิดได้ไหม" : "Can the shop stay open?"} ${name}`;
      await field.fill("Pay 500 baht?");
      await section.getByText(copy.workPrice, { exact: true }).waitFor();
      assert.equal(await section.getByRole("button", { name: copy.save, exact: true }).isDisabled(), true);
      await field.fill(words);
      await section.getByRole("button", { name: copy.save, exact: true }).click();
      await page.getByText(copy.workSaved, { exact: true }).first().waitFor();
      assert.equal((await question())[language], words);
      await section.scrollIntoViewIfNeeded();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, "page overflows sideways");
      await expectAccessible(page, `LINE question words, ${name}`);
      await shot(page, `question-${name}`);
      await ask.click();
      await section.getByText(copy.workNoMeans, { exact: true }).waitFor({ state: "hidden" });
      assert.equal((await question()).off, true);
      await ask.click();
      await section.getByText(copy.workNoMeans, { exact: true }).waitFor();

      const model = page.getByLabel(copy.answeringModel, { exact: true });
      await model.selectOption("haiku");
      await page.getByText(copy.modelSaved, { exact: true }).first().waitFor();
      assert.equal((await convex.query(api.line_ai_settings.get, { token: token(), projectId })).connection?.choiceModel, "haiku");
      await model.scrollIntoViewIfNeeded();
      await shot(page, `model-${name}`);
      await model.selectOption("luna");
      await until(async () => (await convex.query(api.line_ai_settings.get, { token: token(), projectId })).connection?.choiceModel === "luna", "the first model again");
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
});
