// Staff side of customer questions: writing, sending, following up and reading answers.
// Set STAFF_SHOTS to a directory to also keep screenshots of each screen.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { after } from "node:test";
import type { BrowserContext, BrowserContextOptions, Locator, Page } from "playwright";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { staffQuestionCopy } from "../../src/features/questions/staff-question-copy";
import { expectAccessible } from "./a11y";
import { DOUBLE_CLICK_MS, HOLD_MS } from "../../src/lib/held-action";
import { staffCopy } from "../../src/lib/staff-copy";
import { baseURL, convex, copy, open, seed, suiteBrowser, workflowTest as test, type Language } from "./harness";
import { touchBoxes } from "./touch";

const browsers = suiteBrowser();
after(() => browsers.close());

const desktop = { viewport: { width: 1440, height: 900 } };
const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const staffToken = () => seed.sessions[0];
const customerToken = () => seed.sessions[1];
const pos = () => seed.projects.find(project => project.key === "POS")!;

/** A Ticket Alice owns, assigned to the signed-in owner so replies reach their inbox. */
async function customerTicket(title: string) {
  const id = await convex.mutation(api.tickets.createTicket, {
    token: customerToken(), projectId: pos().id, title, description: "The receipt shows the wrong change.", media: [], requestId: crypto.randomUUID(),
  });
  const directory = await convex.query(api.identity.listStaffDirectory, { token: staffToken() });
  const owner = directory.find(member => member.name === "Local Owner")!.staffId;
  const ticket = (await convex.query(api.tickets.getTicket, { token: customerToken(), id }))!;
  await convex.mutation(api.ticket_routing.assign, { token: staffToken(), ticketId: id, expectedVersion: ticket.version, assignee: owner, held: false });
  return id;
}

async function staffAt(id: Id<"tickets">, { language = "en" as Language, device = desktop as Pick<BrowserContextOptions, "viewport" | "hasTouch" | "isMobile">, view = "queue", configure = undefined as ((context: BrowserContext) => Promise<void>) | undefined } = {}) {
  const f = await open(await browsers.get(), "staff", language, async context => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(baseURL).origin });
    await configure?.(context);
  }, device);
  await f.page.getByRole("dialog").getByRole("button", { name: copy(language, "closeDialog"), exact: true }).click();
  await f.page.goto(`${baseURL}/staff?project=POS&view=${view}&ticket=${id}`);
  const words = staffQuestionCopy[language];
  const block = f.page.getByRole("region", { name: words.questions, exact: true });
  // The part under the facts appears with the first question; asking starts among the facts.
  const ask = f.page.locator("#staff-ticket-detail").or(f.page.getByRole("dialog")).getByRole("button", { name: words.questions, exact: true });
  await ask.or(block).first().waitFor();
  return { ...f, words, block, ask };
}

const editorFor = (page: Page, words: (typeof staffQuestionCopy)[Language]) => page.getByRole("dialog").filter({ has: page.getByRole("button", { name: words.addQuestion, exact: true }) });
const asksOf = (id: Id<"tickets">) => convex.query(api.asks.forTicket, { token: staffToken(), ticketId: id });
const statusOf = async (id: Id<"tickets">) => (await convex.query(api.tickets.getTicket, { token: staffToken(), id }))!.status;
const focusedName = (page: Page) => page.evaluate(() => document.activeElement?.getAttribute("aria-label"));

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
  // Toasts and dialog transitions settle first.
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(directory, `${name}.png`) });
}

async function noSidewaysOverflow(page: Page, scope: Locator) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, "page overflows sideways");
  const wide = await scope.evaluate(root => [...root.querySelectorAll<HTMLElement>("*")]
    .filter(element => element.getClientRects().length && element.getBoundingClientRect().right > innerWidth + 1
      && !element.closest(".overflow-x-auto, .sr-only, pre"))
    .map(element => element.outerHTML.slice(0, 120)).slice(0, 3));
  assert.deepEqual(wide, []);
}

/** Every control in `scope` can be hit in at least 44 × 44 px. */
async function touchTargets(scope: Locator) {
  const small = (await touchBoxes(scope.locator("button, input, select, textarea, summary"))).filter(item => item.height < 44 || item.width < 44);
  assert.deepEqual(small, []);
}

for (const [name, device] of [["desktop", desktop], ["phone", phone]] as const) {
  test(`staff questions ${name}: a two-question set is written and sent`, async () => {
    const id = await customerTicket(`Questions ${name} ${crypto.randomUUID().slice(0, 8)}`);
    // Desktop writes from the Board's side panel, so the editor opens over another dialog.
    const f = await staffAt(id, { device, view: name === "desktop" ? "board" : "queue" });
    const { page, words, block } = f;
    try {
      await shot(page, `en-${name}-block-empty`);
      await f.ask.click();
      const editor = editorFor(page, words);
      const prompt = editor.getByRole("textbox", { name: words.questionN(1), exact: true });
      await prompt.and(page.locator(":focus")).waitFor();
      await shot(page, `en-${name}-editor-new`);
      // Enter walks from the question to each option, so the keyboard never leaves.
      await page.keyboard.type("When the internet is down, what should happen?");
      await page.keyboard.press("Enter");
      assert.equal(await focusedName(page), words.optionN(1));
      await page.keyboard.type("Print later");
      await page.keyboard.press("Enter");
      assert.equal(await focusedName(page), words.optionN(2));
      await page.keyboard.type("Ask the cashier");
      await page.keyboard.press("Enter");
      assert.equal(await focusedName(page), words.optionN(3));
      await editor.getByRole("button", { name: words.removeOptionN(3), exact: true }).click();
      await editor.getByRole("button", { name: words.recommendN(1), exact: true }).click();
      await editor.getByRole("button", { name: words.exampleN(2), exact: true }).click();
      await page.keyboard.type("Cashier → chooses → Print");
      await editor.getByRole("button", { name: words.addQuestion, exact: true }).click();
      await editor.getByRole("textbox", { name: words.questionN(2), exact: true }).and(page.locator(":focus")).waitFor();
      await page.keyboard.type("Anything else on the receipt?");
      await editor.getByRole("button", { name: words.write, exact: true }).click();
      await editor.getByRole("checkbox", { name: words.required, exact: true }).uncheck();
      // Move it first and back again.
      await editor.getByRole("button", { name: words.moveEarlier, exact: true }).click();
      await editor.getByRole("button", { name: `${words.questionN(1)}: Anything else on the receipt?`, exact: true }).waitFor();
      await editor.getByRole("button", { name: words.moveLater, exact: true }).click();
      await editor.getByRole("button", { name: `${words.questionN(1)}: When the internet is down, what should happen?`, exact: true }).click();
      await editor.getByRole("combobox", { name: words.neededBy, exact: true }).selectOption({ label: words.tomorrow });
      await editor.getByRole("status").filter({ hasText: words.saved }).waitFor();
      await shot(page, `en-${name}-editor-filled`);
      if (name === "phone") {
        await touchTargets(editor);
        await noSidewaysOverflow(page, editor);
        assert.equal(await editor.getByRole("region", { name: words.preview }).isVisible(), false);
        await editor.getByRole("button", { name: words.preview, exact: true }).click();
      }
      const preview = editor.getByRole("region", { name: words.preview });
      await preview.getByRole("radio", { name: /Print later/ }).check();
      await shot(page, `en-${name}-editor-preview`);
      await expectAccessible(page, `staff question editor ${name}`);
      await editor.getByRole("button", { name: words.send, exact: true }).click();
      await editor.waitFor({ state: "hidden" });
      await block.getByText(words.waiting, { exact: true }).waitFor();
      await block.getByText(words.notSeen, { exact: true }).waitFor();
      await block.getByText(`${words.neededBy} ${words.tomorrow.toLowerCase()}`, { exact: true }).waitFor();
      assert.equal(await statusOf(id), "waiting");
      const [ask] = await asksOf(id);
      assert.equal(ask.state, "open");
      const sent = await convex.query(api.asks.get, { token: staffToken(), id: ask.id });
      assert.deepEqual(sent.questions?.map(question => [question.prompt, question.answer, question.required, question.options.map(option => option.label)]), [
        ["When the internet is down, what should happen?", "one", true, ["Print later", "Ask the cashier"]],
        ["Anything else on the receipt?", "text", false, []],
      ]);
      assert.equal(sent.questions![0].options[0].recommended, true);
      assert.deepEqual(sent.questions![0].options[1].example, { kind: "text", text: "Cashier → chooses → Print" });
      await shot(page, `en-${name}-block-open`);
      if (name === "phone") { await touchTargets(block); await noSidewaysOverflow(page, block); }
      else {
        // The side panel is still there underneath, and focus came back into it.
        assert.equal(await page.evaluate(() => !!document.activeElement?.closest("[role=dialog]")), true);
      }
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });
}

test("staff questions: drafts save themselves, reopen, name the first problem and can be deleted", async () => {
  const id = await customerTicket(`Draft ${crypto.randomUUID().slice(0, 8)}`);
  const f = await staffAt(id);
  const { page, words, block } = f;
  try {
    const create = f.ask;
    await create.click();
    let editor = editorFor(page, words);
    // Closing an untouched editor keeps nothing.
    await editor.getByRole("button", { name: copy("en", "closeDialog"), exact: true }).click();
    await editor.waitFor({ state: "hidden" });
    assert.deepEqual(await asksOf(id), []);
    await create.click();
    // Closing at once still keeps the last words.
    await editor.getByRole("textbox", { name: words.questionN(1), exact: true }).and(page.locator(":focus")).waitFor();
    await page.keyboard.type("Which printer?");
    await page.keyboard.press("Escape");
    await editor.waitFor({ state: "hidden" });
    const draft = block.getByRole("button", { name: new RegExp(words.draft) });
    await draft.waitFor();
    assert.equal(await statusOf(id), "new");
    await shot(page, "en-desktop-block-draft");
    await page.reload();
    await draft.click();
    editor = editorFor(page, words);
    const prompt = editor.getByRole("textbox", { name: words.questionN(1), exact: true });
    assert.equal(await prompt.inputValue(), "Which printer?");
    await editor.getByRole("textbox", { name: words.optionN(1), exact: true }).fill("Front");
    await editor.getByRole("button", { name: words.send, exact: true }).click();
    await editor.getByRole("alert").filter({ hasText: words.problemLabel(1, 2) }).waitFor();
    assert.equal(await focusedName(page), words.optionN(2));
    assert.equal(await editor.getByRole("textbox", { name: words.optionN(2), exact: true }).getAttribute("aria-invalid"), "true");
    await shot(page, "en-desktop-editor-problem");
    // A problem in another question is shown and focused there.
    await page.keyboard.type("Back");
    await editor.getByRole("button", { name: words.addQuestion, exact: true }).click();
    await editor.getByRole("button", { name: `${words.questionN(1)}: Which printer?`, exact: true }).click();
    await editor.getByRole("button", { name: words.send, exact: true }).click();
    await editor.getByRole("alert").filter({ hasText: words.problemPrompt(2) }).waitFor();
    assert.equal(await focusedName(page), words.questionN(2));
    await editor.getByRole("button", { name: words.deleteQuestion, exact: true }).click();
    await editor.getByRole("button", { name: words.deleteDraft, exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: words.deleteDraft, exact: true }).click();
    await editor.waitFor({ state: "hidden" });
    await draft.waitFor({ state: "hidden" });
    assert.deepEqual(await asksOf(id), []);
    assert.deepEqual(f.errors, []);
  } finally { await f.context.close(); }
});

test("staff questions: pasted JSON explains what is wrong and then fills the set", async () => {
  const id = await customerTicket(`JSON ${crypto.randomUUID().slice(0, 8)}`);
  const f = await staffAt(id);
  const { page, words, block } = f;
  try {
    await f.ask.click();
    const editor = editorFor(page, words);
    await editor.getByRole("button", { name: words.json, exact: true }).click();
    const box = page.getByRole("textbox", { name: words.jsonLabel, exact: true });
    const apply = page.getByRole("button", { name: words.apply, exact: true });
    await box.fill("{ questions");
    await apply.click();
    await page.getByRole("alert").filter({ hasText: "The file is not valid JSON." }).waitFor();
    await box.fill(JSON.stringify({ questions: [{ prompt: "Which date?", answer: "one", options: [{ label: "31/12/2026" }, { label: "" }] }] }));
    await apply.click();
    await page.getByRole("alert").filter({ hasText: "Question 1, option 2: add a label." }).waitFor();
    await shot(page, "en-desktop-editor-json");
    await box.fill(JSON.stringify({ title: "Exports", questions: [
      { prompt: "Which date?", answer: "one", case: { kind: "code", body: "bill,date\nA-1,31/12/2026" }, options: [{ label: "31/12/2026" }, { label: "2026-12-31" }] },
      { prompt: "What should we add?", answer: "many", options: [{ label: "Tax ID", recommended: true }, { label: "Shop phone" }] },
    ] }));
    await apply.click();
    assert.equal(await page.getByRole("textbox", { name: words.titleLabel, exact: true }).inputValue(), "Exports");
    await page.getByRole("button", { name: `${words.questionN(2)}: What should we add?`, exact: true }).waitFor();
    await page.getByRole("status").filter({ hasText: words.saved }).waitFor();
    await shot(page, "en-desktop-editor-code");
    await page.getByRole("button", { name: words.send, exact: true }).click();
    await block.getByText(words.waiting, { exact: true }).waitFor();
    assert.equal((await asksOf(id))[0].questionCount, 2);
    assert.deepEqual(f.errors, []);
  } finally { await f.context.close(); }
});

test("staff questions: the reply box asks yes or no, and a lost response does not ask twice", async () => {
  const id = await customerTicket(`Yes no ${crypto.randomUUID().slice(0, 8)}`);
  let lose = true;
  const requestIds: string[] = [];
  const f = await staffAt(id, { configure: async context => {
    await context.routeWebSocket(url => url.pathname.endsWith("/sync"), socket => {
      const server = socket.connectToServer();
      let dropped: number | undefined;
      socket.onMessage(raw => {
        const message = JSON.parse(String(raw));
        if (message.type === "Mutation" && message.udfPath === "asks:sendYesNo") {
          requestIds.push(message.args[0].requestId);
          if (lose) { lose = false; dropped = message.requestId; }
        }
        server.send(raw);
      });
      server.onMessage(raw => {
        const message = JSON.parse(String(raw));
        // The write happens; only its answer is lost.
        if (message.type === "MutationResponse" && message.requestId === dropped) {
          socket.send(JSON.stringify({ type: "MutationResponse", requestId: dropped, success: false, result: "Connection interrupted", logLines: [] }));
          return;
        }
        socket.send(raw);
      });
    });
  } });
  const { page, words, block } = f;
  try {
    const box = page.getByLabel(copy("en", "replyLabel"), { exact: true });
    await page.getByLabel(copy("en", "threadRequestReply"), { exact: true }).check();
    const yesNo = page.getByRole("button", { name: words.yesNoButtons, exact: true });
    await yesNo.click();
    await box.and(page.locator(":focus")).waitFor();
    assert.equal(await page.getByRole("button", { name: copy("en", "threadLink"), exact: true }).count(), 0);
    const send = page.getByRole("button", { name: copy("en", "sendReply"), exact: true });
    await box.fill("x".repeat(301));
    await page.getByText(words.yesNoLimit(301, 300), { exact: true }).waitFor();
    assert.equal(await send.isDisabled(), true);
    await box.fill("Does it stop at both counters?");
    await yesNo.scrollIntoViewIfNeeded();
    await shot(page, "en-desktop-reply-yesno");
    await expectAccessible(page, "staff yes/no reply box");
    await send.click();
    await page.waitForTimeout(DOUBLE_CLICK_MS);
    await page.getByRole("button", { name: staffCopy.en.sendNow, exact: true }).click();
    // The first attempt wrote; the retry, automatic or not, replays it.
    const retry = page.getByText(copy("en", "threadRetry"), { exact: true });
    const done = page.getByText(copy("en", "questionSent"), { exact: true });
    await retry.or(done).waitFor();
    if (await retry.isVisible()) await send.click();
    await done.waitFor();
    assert.ok(requestIds.length >= 1 && new Set(requestIds).size === 1, `one requestId, got ${requestIds.join()}`);
    const asks = await asksOf(id);
    assert.equal(asks.length, 1);
    assert.equal(asks[0].kind, "yesno");
    await block.getByText(words.waiting, { exact: true }).waitFor();
    assert.equal(await box.inputValue(), "");

    // A link rules the two buttons out, and the reply stays an ordinary question.
    await page.getByLabel(copy("en", "threadRequestReply"), { exact: true }).check();
    await page.getByRole("button", { name: copy("en", "threadLink"), exact: true }).click();
    await page.getByPlaceholder("https://").fill("https://example.com/receipt");
    await page.getByRole("button", { name: copy("en", "threadAddLink"), exact: true }).click();
    await yesNo.click();
    await page.getByText(words.yesNoNoExtras, { exact: true }).waitFor();
    assert.equal(await yesNo.getAttribute("aria-pressed"), "false");
    assert.deepEqual(f.errors, []);
  } finally { await f.context.close(); }
});

test("staff questions: remind works once a day, and a withdrawal can be taken back", async () => {
  const id = await customerTicket(`Remind ${crypto.randomUUID().slice(0, 8)}`);
  await convex.mutation(api.asks.sendYesNo, { token: staffToken(), ticketId: id, prompt: "Is the printer on?", requestId: crypto.randomUUID() });
  const f = await staffAt(id);
  const { page, words, block } = f;
  try {
    assert.equal(await statusOf(id), "waiting");
    await block.getByRole("button", { name: words.remind, exact: true }).click();
    const reminded = block.getByRole("button", { name: words.reminded, exact: true });
    await reminded.waitFor();
    assert.equal(await reminded.getAttribute("aria-disabled"), "true");
    const first = (await asksOf(id))[0].remindedAt;
    await reminded.click({ force: true });
    assert.equal((await asksOf(id))[0].remindedAt, first);
    await block.getByRole("button", { name: words.withdraw, exact: true }).click();
    await block.getByText(words.waiting, { exact: true }).waitFor({ state: "hidden" });
    await until(async () => await statusOf(id) === "new", "the previous status");
    assert.equal((await asksOf(id))[0].state, "withdrawn");
    // Undo stands beside the status, and the customer has the same question again.
    const detail = page.locator("#staff-ticket-detail");
    await detail.getByText(staffCopy.en.changed.withdrawn, { exact: true }).waitFor();
    await detail.getByRole("button", { name: copy("en", "undo"), exact: true }).click();
    await block.getByText(words.waiting, { exact: true }).waitFor();
    await until(async () => await statusOf(id) === "waiting", "waiting again");
    assert.equal((await asksOf(id))[0].state, "open");
    assert.deepEqual(f.errors, []);
  } finally { await f.context.close(); }
});

test("staff reply: it waits a moment, can be stopped, and goes when another Ticket opens or this one is resolved", async () => {
  const [id, other] = [await customerTicket(`Held ${crypto.randomUUID().slice(0, 8)}`), await customerTicket(`Other ${crypto.randomUUID().slice(0, 8)}`)];
  // The Queue shows the longest waiting first; urgency puts the one that is opened from it on its first page.
  const { version } = (await convex.query(api.tickets.getTicket, { token: staffToken(), id: other }))!;
  await convex.mutation(api.tickets.updateUrgencyScore, { token: staffToken(), id: other, urgencyScore: 100, expectedVersion: version });
  const f = await staffAt(id);
  const { page } = f;
  const bodies = async (ticket: Id<"tickets">) => (await convex.query(api.conversations.page, { token: staffToken(), id: ticket, paginationOpts: { numItems: 10, cursor: null } })).page.map(message => message.body);
  const box = page.getByLabel(copy("en", "replyLabel"), { exact: true });
  const send = page.getByRole("button", { name: copy("en", "sendReply"), exact: true });
  const stop = page.getByRole("button", { name: staffCopy.en.dontSend, exact: true });
  try {
    await box.fill("Wrong Ticket, sorry");
    // Send turns into Send now in the same place; a double click must not skip the wait.
    await send.dblclick();
    await stop.waitFor();
    assert.equal(await box.evaluate(node => (node as HTMLTextAreaElement).readOnly), true);
    await shot(page, "en-desktop-reply-held");
    await stop.click();
    await box.and(page.locator(":focus")).waitFor();
    assert.equal(await box.inputValue(), "Wrong Ticket, sorry");
    await page.waitForTimeout(HOLD_MS + 500);
    assert.deepEqual(await bodies(id), [], "a stopped reply never goes");

    await box.fill("We found the cause.");
    await send.click();
    await stop.waitFor();
    await page.locator(`button[data-ticket-id="${other}"]`).click();
    await page.getByRole("heading", { name: /^Other / }).waitFor();
    await until(async () => (await bodies(id)).includes("We found the cause."), "the reply of the Ticket left behind");

    // Resolving first sends what still waits: a resolved Ticket takes no reply.
    await convex.mutation(api.tickets.updateTicketStatus, { token: staffToken(), id: other, status: "in_progress", expectedVersion: (await convex.query(api.tickets.getTicket, { token: staffToken(), id: other }))!.version });
    const resolve = page.locator("#staff-ticket-detail").getByRole("button", { name: new RegExp(`^${copy("en", "queueResolve")} · POS-`) });
    await resolve.waitFor();
    await box.fill("Fixed. Please try again.");
    await send.click();
    await resolve.click();
    await page.getByRole("button", { name: staffCopy.en.closeOnly, exact: true }).click();
    await until(async () => await statusOf(other) === "done", "the resolved status");
    assert.deepEqual(await bodies(other), ["Fixed. Please try again."]);

    // Any other change leaves the reply waiting, so it can still be stopped.
    const kept = await customerTicket(`Kept ${crypto.randomUUID().slice(0, 8)}`);
    await page.goto(`${baseURL}/staff?project=POS&view=queue&ticket=${kept}`);
    await page.getByRole("heading", { name: /^Kept / }).waitFor();
    await box.fill("Looking into it.");
    await send.click();
    await page.locator("#staff-ticket-detail").getByRole("button", { name: new RegExp(`^${copy("en", "queueAcknowledge")} · POS-`) }).click();
    await until(async () => await statusOf(kept) === "acknowledged", "the acknowledged status");
    await stop.click();
    assert.deepEqual(await bodies(kept), []);

    // A colleague resolves it while the reply waits. Signing out says that the reply did not go.
    await send.click();
    await stop.waitFor();
    await convex.mutation(api.tickets.updateTicketStatus, { token: staffToken(), id: kept, status: "done", expectedVersion: (await convex.query(api.tickets.getTicket, { token: staffToken(), id: kept }))!.version });
    await stop.waitFor({ state: "hidden", timeout: HOLD_MS + 5_000 });
    await page.getByRole("button", { name: copy("en", "queueMore"), exact: true }).click();
    await page.getByRole("menuitem", { name: copy("en", "signOut"), exact: true }).click();
    const unsent = page.getByRole("alertdialog", { name: staffCopy.en.unsentTitle });
    await unsent.waitFor();
    await unsent.getByRole("button", { name: copy("en", "cancel"), exact: true }).click();
    assert.equal(await box.inputValue(), "Looking into it.");

    // A question on its way out is asked first, so resolving says that nobody has answered it.
    const asking = await customerTicket(`Asking ${crypto.randomUUID().slice(0, 8)}`);
    await convex.mutation(api.tickets.updateTicketStatus, { token: staffToken(), id: asking, status: "in_progress", expectedVersion: (await convex.query(api.tickets.getTicket, { token: staffToken(), id: asking }))!.version });
    await page.goto(`${baseURL}/staff?project=POS&view=queue&ticket=${asking}`);
    await page.getByRole("heading", { name: /^Asking / }).waitFor();
    await page.getByLabel(copy("en", "threadRequestReply"), { exact: true }).check();
    await page.getByRole("button", { name: staffQuestionCopy.en.yesNoButtons, exact: true }).click();
    await box.fill("Does it work now?");
    await send.click();
    await resolve.click();
    const question = page.getByRole("dialog").filter({ has: page.getByRole("button", { name: staffCopy.en.closeOnly, exact: true }) });
    await question.getByText(staffCopy.en.unansweredTitle(1)).waitFor();
    await page.keyboard.press("Escape");
    await question.waitFor({ state: "hidden" });
    assert.equal(await statusOf(asking), "waiting");
    assert.deepEqual((await asksOf(asking)).map(ask => ask.state), ["open"]);

    // This Ticket waits already. The question still goes before the change: later it would make the Ticket wait again.
    await page.getByLabel(copy("en", "threadRequestReply"), { exact: true }).check();
    await box.fill("Which till is it?");
    await send.click();
    await stop.waitFor();
    await page.locator("#staff-ticket-detail").getByRole("button", { name: new RegExp(`^${copy("en", "queueResume")} · POS-`) }).click();
    await until(async () => await statusOf(asking) === "in_progress", "the resumed status");
    assert.ok((await bodies(asking)).includes("Which till is it?"));
    await page.waitForTimeout(HOLD_MS + 500);
    assert.equal(await statusOf(asking), "in_progress");
    assert.deepEqual(f.errors, []);
  } finally { await f.context.close(); }
});

const answeredSet = { title: "Receipts and exports", questions: [
  { id: "q1", prompt: "What should the POS do?", answer: "one" as const, required: true, options: [{ id: "o1", label: "Print later" }, { id: "o2", label: "Temporary slip" }] },
  { id: "q2", prompt: "Which date format?", answer: "one" as const, required: true, options: [{ id: "o1", label: "31/12/2026" }, { id: "o2", label: "2026-12-31" }] },
  { id: "q3", prompt: "Anything else?", answer: "text" as const, required: false, options: [] },
] };

async function sentSet(id: Id<"tickets">) {
  const saved = await convex.mutation(api.asks.saveDraft, { token: staffToken(), ticketId: id, ...answeredSet, requestId: crypto.randomUUID() });
  await convex.mutation(api.asks.send, { token: staffToken(), id: saved.id, expectedRevision: saved.revision });
  return saved.id;
}
const answerAs = (askId: Id<"customerAsks">, first: string) => convex.mutation(api.asks.answer, {
  token: customerToken(), id: askId, requestId: crypto.randomUUID(), answers: [
    { questionId: "q1", choices: [first], note: "Keep it short" }, { questionId: "q2", choices: ["unsure"] }, { questionId: "q3", text: "Add the tax ID." },
  ],
});

for (const [language, name, device] of [["en", "desktop", desktop], ["th", "phone", phone], ["en", "phone", phone], ["th", "desktop", desktop]] as const) {
  test(`staff questions ${language} ${name}: answers arrive live, count as unread, lock and copy`, async () => {
    const id = await customerTicket(`Answers ${language} ${name} ${crypto.randomUUID().slice(0, 8)}`);
    const askId = await sentSet(id);
    const f = await staffAt(id, { language, device });
    const { page, words, block } = f;
    try {
      await block.getByText(words.notSeen, { exact: true }).waitFor();
      const unread = () => convex.query(api.staff_inbox.unreadCount, { token: staffToken(), projectId: pos().id });
      // The Ticket may already be unread as a new one, so follow this answer's own alert.
      const alerts = async () => (await convex.query(api.staff_inbox.page, { token: staffToken(), projectId: pos().id, paginationOpts: { numItems: 20, cursor: null } }))
        .page.filter(item => item.ticketId === id && item.event === "answers" && !item.read).length;
      assert.equal(await alerts(), 0);
      await convex.mutation(api.asks.markSeen, { token: customerToken(), id: askId });
      await block.getByText(words.seen, { exact: true }).waitFor();
      await answerAs(askId, "o2");
      await block.getByText(words.answered, { exact: true }).waitFor();
      assert.equal(await alerts(), 1);
      assert.deepEqual((await block.locator("[data-chosen]").allInnerTexts()).map(text => text.trim()), ["Temporary slip", words.notSure, "Add the tax ID."]);
      await block.getByText("Keep it short", { exact: true }).waitFor();
      await block.getByText("Add the tax ID.", { exact: true }).waitFor();
      await answerAs(askId, "o1");
      await block.getByText(words.changed, { exact: true }).waitFor();

      // The unread count is on the inbox button and in its name; opening the Ticket clears it.
      if (name === "desktop") {
        // The badge sits on the button's corner; on the narrowest phone it must not widen the page.
        const detail = page.url();
        await page.goto(`${baseURL}/staff?project=POS&view=queue`);
        await page.setViewportSize({ width: 320, height: 568 });
        await page.locator("header [data-count]").waitFor();
        const spill = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        await shot(page, `${language}-320-header-unread`);
        assert.ok(spill <= 0, `header with an unread badge overflows by ${spill}px at 320`);
        await page.setViewportSize(desktop.viewport);
        await page.getByRole("button", { name: `${copy(language, "ticketInbox")}, ${words.unreadCount(await unread())}`, exact: true }).click();
        const inbox = page.getByRole("dialog", { name: copy(language, "ticketInbox"), exact: true });
        await inbox.locator("[data-ticket-row]").filter({ hasText: copy(language, "inboxAnswered") }).first().waitFor();
        await inbox.locator("summary").filter({ hasText: copy(language, "inboxSettings") }).click();
        assert.equal(await inbox.getByRole("checkbox", { name: words.replySetting, exact: true }).isChecked(), true);
        await shot(page, `${language}-${name}-inbox`);
        await page.keyboard.press("Escape");
        await inbox.waitFor({ state: "hidden" });
        await page.goto(detail);
      }
      await block.scrollIntoViewIfNeeded();
      await shot(page, `${language}-${name}-block-answered`);
      await expectAccessible(page, `staff answers ${language} ${name}`);
      await noSidewaysOverflow(page, block);
      if (name === "phone") await touchTargets(block);
      await block.getByRole("button", { name: words.copyJson, exact: true }).click();
      await page.getByText(words.copied, { exact: true }).waitFor();
      const json = JSON.parse(await page.evaluate(() => navigator.clipboard.readText()));
      assert.deepEqual(json.questions[0].choices, [{ id: "o1", label: "Print later" }]);
      await page.reload();
      await block.getByText(words.answered, { exact: true }).waitFor();
      await until(async () => await alerts() === 0, "the Ticket's reply items to be read");

      // Starting work locks the answers.
      if (language === "en" && name === "desktop") {
        await page.locator("#staff-ticket-detail").getByRole("button", { name: new RegExp("^" + copy("en", "queueResume") + " · ") }).click();
        await block.getByText(words.locked, { exact: true }).waitFor();
        await assert.rejects(answerAs(askId, "o2"), /ASK_LOCKED/);
      }
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });
}

test("staff questions: a Resolved Ticket shows the customer's confirmation and offers no new questions", async () => {
  const id = await customerTicket(`Fixed ${crypto.randomUUID().slice(0, 8)}`);
  const ticket = (await convex.query(api.tickets.getTicket, { token: staffToken(), id }))!;
  await convex.mutation(api.tickets.updateTicketStatus, { token: staffToken(), id, expectedVersion: ticket.version, status: "done" });
  const done = (await convex.query(api.tickets.getTicket, { token: customerToken(), id }))!;
  await convex.mutation(api.asks.confirmFixed, { token: customerToken(), ticketId: id, fixed: true, expectedVersion: done.version });
  const f = await staffAt(id);
  try {
    await f.block.getByText(f.words.confirmedFix, { exact: true }).waitFor();
    assert.equal(await f.ask.count(), 0);
    await shot(f.page, "en-desktop-block-fixed");
    assert.deepEqual(f.errors, []);
  } finally { await f.context.close(); }
});

test("staff questions: a draft changed elsewhere keeps the writer's text and offers both versions", async () => {
  const id = await customerTicket(`Conflict ${crypto.randomUUID().slice(0, 8)}`);
  const f = await staffAt(id);
  const { page, words, block } = f;
  try {
    await f.ask.click();
    const editor = editorFor(page, words);
    const prompt = editor.getByRole("textbox", { name: words.questionN(1), exact: true });
    await prompt.fill("Mine");
    await editor.getByRole("status").filter({ hasText: words.saved }).waitFor();
    const overwrite = async (text: string) => {
      const [draft] = await asksOf(id);
      const saved = await convex.query(api.asks.get, { token: staffToken(), id: draft.id });
      await convex.mutation(api.asks.saveDraft, { token: staffToken(), ticketId: id, id: draft.id, title: "",
        questions: saved.questions!.map(question => ({ ...question, prompt: text })), expectedRevision: saved.revision, requestId: crypto.randomUUID() });
    };
    await overwrite("Theirs");
    await prompt.fill("Mine, continued");
    await editor.getByText(words.conflict, { exact: true }).waitFor();
    assert.equal(await prompt.inputValue(), "Mine, continued");
    await shot(page, "en-desktop-editor-conflict");
    await editor.getByRole("button", { name: words.loadSaved, exact: true }).click();
    await until(async () => await prompt.inputValue() === "Theirs", "the saved version");

    await overwrite("Theirs again");
    await prompt.fill("Mine wins");
    await editor.getByRole("button", { name: words.saveAsNew, exact: true }).click();
    await editor.getByRole("status").filter({ hasText: words.saved }).waitFor();
    const drafts = await asksOf(id);
    assert.equal(drafts.length, 2);
    const prompts = await Promise.all(drafts.map(async draft => (await convex.query(api.asks.get, { token: staffToken(), id: draft.id })).questions![0].prompt));
    assert.deepEqual(prompts.sort(), ["Mine wins", "Theirs again"]);
    assert.deepEqual(f.errors, []);
  } finally { await f.context.close(); }
});

for (const [name, device] of [["desktop", desktop], ["phone", phone]] as const) {
  test(`staff questions th ${name}: the editor and asks read in Thai without overflow`, async () => {
    const id = await customerTicket(`ใบเสร็จ ${crypto.randomUUID().slice(0, 8)}`);
    await sentSet(id);
    const f = await staffAt(id, { language: "th", device });
    const { page, words, block } = f;
    try {
      await shot(page, `th-${name}-block-open`);
      await f.ask.click();
      const editor = editorFor(page, words);
      await editor.getByRole("textbox", { name: words.questionN(1), exact: true }).and(page.locator(":focus")).waitFor();
      await page.keyboard.type("ตอนอินเทอร์เน็ตล่ม ให้ระบบทำอย่างไร");
      await page.keyboard.press("Enter");
      await page.keyboard.type("พิมพ์ทีหลัง");
      await page.keyboard.press("Enter");
      await page.keyboard.type("ให้แคชเชียร์เลือก");
      await editor.getByRole("button", { name: words.caseText, exact: true }).click();
      await page.keyboard.type("เน็ตหลุด → กดรับเงิน → ไม่มีใบเสร็จ");
      await editor.getByRole("button", { name: words.send, exact: true }).focus();
      await editor.getByRole("status").filter({ hasText: words.saved }).waitFor();
      await shot(page, `th-${name}-editor`);
      await expectAccessible(page, `staff question editor th ${name}`);
      await noSidewaysOverflow(page, editor);
      if (name === "phone") {
        await touchTargets(editor);
        await page.setViewportSize({ width: 320, height: 700 });
        await noSidewaysOverflow(page, editor);
        await shot(page, "th-320-editor");
      }
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  });
}
