// The customer side of questions: the "Your turn" list, the answering view and "Is it
// fixed?". Every check gets a Project of its own, so no other suite's issues show.
import assert from "node:assert/strict";
import { after } from "node:test";
import type { Locator, Page } from "playwright";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import type { AskQuestion } from "../../shared/customer-asks";
import { questionCopy } from "../../src/features/questions/question-copy";
import { expectAccessible } from "./a11y";
import { baseURL, convex, copy, localIdentityAdmin, open as openWith, seed, suiteBrowser, workflowTest as test, type Language } from "./harness";
import { touchBoxes } from "./touch";

const browsers = suiteBrowser();
after(() => browsers.close());

const [staff, alice] = seed.sessions;
const words = questionCopy.en;
const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const desktop = { viewport: { width: 1440, height: 900 } };
const shots = process.env.CUSTOMER_SHOTS;
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };

const projects: Id<"projects">[] = [];
// Archived afterwards: later suites count Alice's Projects.
after(async () => {
  const admin = localIdentityAdmin();
  for (const projectId of projects) await admin(internal.projects.setArchived, { projectId, archived: true });
});

async function createProject() {
  const key = `Q${crypto.randomUUID().replace(/-/g, "").slice(0, 7).toUpperCase()}`;
  const project = await convex.mutation(api.projects.createProject, { token: staff, name: `Shop ${key}`, key });
  const invite = await convex.mutation(api.identity.createCustomerInvitation, { token: staff, projectId: project._id, eligibilityConfirmed: true });
  await convex.mutation(api.identity.joinWithInvitation, { token: alice, invitation: invite.secret });
  projects.push(project._id);
  return { id: project._id, key };
}
type Project = Awaited<ReturnType<typeof createProject>>;

const createIssue = (project: Project, title: string) => convex.mutation(api.tickets.createTicket, {
  token: alice, projectId: project.id, title, description: "The receipt prints twice.", media: [], requestId: crypto.randomUUID(),
});

const receipt = "Sale → Print → Two copies";
const questions: AskQuestion[] = [
  { id: "q1", prompt: "What should the till print?", answer: "one", required: true, case: { kind: "text", text: receipt }, options: [
    { id: "o1", label: "One copy", recommended: true, example: { kind: "text", text: "Sale → Print → One copy" } },
    { id: "o2", label: "Ask first", example: { kind: "code", body: "Print a copy?\n[Yes]  [No]" } },
  ] },
  { id: "q2", prompt: "Where does it happen?", answer: "one", required: true, options: [
    { id: "o1", label: "Front counter", recommended: true }, { id: "o2", label: "Kitchen" },
  ] },
  { id: "q3", prompt: "Which payments print twice?", answer: "many", required: true, options: [
    { id: "o1", label: "Cash" }, { id: "o2", label: "Card" }, { id: "o3", label: "QR" },
  ] },
  { id: "q4", prompt: "May we visit on Monday?", answer: "one", required: true, options: [
    { id: "o1", label: "Morning" }, { id: "o2", label: "Afternoon" },
  ] },
];

const tomorrow = () => Date.now() + 86_400_000;
async function sendQuestions(ticketId: Id<"tickets">, title = "Receipt printing", set = questions) {
  const draft = await convex.mutation(api.asks.saveDraft, {
    token: staff, ticketId, title, questions: set, neededBy: tomorrow(), requestId: crypto.randomUUID(),
  });
  await convex.mutation(api.asks.send, { token: staff, id: draft.id, expectedRevision: draft.revision });
  return draft.id;
}
const sendYesNo = async (ticketId: Id<"tickets">, prompt: string) =>
  (await convex.mutation(api.asks.sendYesNo, { token: staff, ticketId, prompt, neededBy: tomorrow(), requestId: crypto.randomUUID() })).id;

const readAsk = (id: Id<"customerAsks">) => convex.query(api.asks.get, { token: alice, id });
const readTicket = async (id: Id<"tickets">) => (await convex.query(api.tickets.getTicket, { token: alice, id }))!;
async function move(id: Id<"tickets">, status: "in_progress" | "waiting" | "done") {
  const ticket = await readTicket(id);
  await convex.mutation(api.tickets.updateTicketStatus, { token: staff, id, status, expectedVersion: ticket.version });
}

/** Signs Alice in, closes the composer the harness opens and shows this Project's home. */
async function open(project: Project, device: typeof phone | typeof desktop = phone, language: Language = "en") {
  const app = await openWith(await browsers.get(), "customer", language, undefined, device);
  await app.page.goto(`${baseURL}/customer?project=${project.key}`);
  await app.page.locator("#customer-results-heading").waitFor({ state: "attached" });
  return app;
}
const turn = (page: Page, id: Id<"tickets">) => page.locator(`[data-turn-row][data-ticket-row="${id}"]`);
const view = (page: Page) => page.locator("[data-answer-view]");
const prompt = (page: Page, text: string) => view(page).getByRole("heading", { name: text, exact: true }).waitFor();
const param = (page: Page, name: string) => new URL(page.url()).searchParams.get(name);
const answered = (answer: string) => words.youAnswered.replace("{x}", answer);
const button = (scope: Page | Locator, name: string) => scope.getByRole("button", { name, exact: true });
const choice = (page: Page, label: string) => view(page).getByRole("radio", { name: new RegExp(`^${label}`) })
  .or(view(page).getByRole("checkbox", { name: new RegExp(`^${label}`) }));
/** What a finger or mouse presses: the choice's label, which covers its row. */
const row = (page: Page, label: string) => view(page).locator("label[data-slot=choice]").filter({ hasText: new RegExp(`^${label}`) });

/** No sideways scrolling, and every control is at least 44 px in both directions. */
async function assertFits(page: Page, label: string) {
  const width = page.viewportSize()!.width;
  const overflow = await page.evaluate(() => Math.max(document.documentElement.scrollWidth,
    ...[...document.querySelectorAll<HTMLElement>("[data-answer-view] > div")].map(node => node.scrollWidth - node.clientWidth + window.innerWidth)));
  assert.ok(overflow <= width, `${label} at ${width}px overflows: ${overflow}`);
}
async function assertTargets(page: Page, scope: string, label: string) {
  const small = (await touchBoxes(page.locator(scope).locator("button, textarea, input, a[href]")))
    .filter(box => box.width < 43.5 || box.height < 43.5).map(box => `${box.name}: ${box.width}x${box.height}`);
  assert.deepEqual(small, [], label);
}

test("customer questions: a set is answered by touch in seven taps", async () => {
  const project = await createProject();
  const ticket = await createIssue(project, "Receipt prints twice");
  const askId = await sendQuestions(ticket);
  const { page, context, errors } = await open(project);
  let taps = 0;
  const tap = async (target: Locator) => { await target.tap(); taps++; };
  try {
    await turn(page, ticket).waitFor();
    await shot(page, "en-390-home-one");
    await assertTargets(page, "main", "home");
    await expectAccessible(page, "customer home with a question set");
    await tap(turn(page, ticket).locator(`[data-ticket-id="${ticket}"]`));
    await prompt(page, questions[0].prompt);
    assert.equal(param(page, "ask"), askId);
    assert.equal(await view(page).getByRole("radio", { checked: true }).count(), 0, "nothing is preselected");
    await shot(page, "en-390-answer");
    await assertFits(page, "answering");
    await assertTargets(page, "[data-answer-view]", "answering");
    await expectAccessible(page, "customer answering");
    await button(view(page), words.seeExample.replace("{x}", "Ask first")).tap();
    await page.getByRole("dialog").getByRole("button", { name: words.chooseThis, exact: true }).waitFor();
    await shot(page, "en-390-example");
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert.equal(param(page, "ask"), askId, "closing the example keeps the question");
    // The same for an Escape that comes before the example has the focus.
    await button(view(page), words.seeExample.replace("{x}", "Ask first")).evaluate(example => new Promise<void>(done => {
      const opened = new MutationObserver(() => {
        if (!document.querySelector("[role=dialog]")) return;
        opened.disconnect();
        example.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        done();
      });
      opened.observe(document.body, { childList: true, subtree: true });
      (example as HTMLElement).click();
    }));
    // So early that nothing may listen yet; then the next Escape closes the example.
    await page.waitForFunction(() => !document.querySelector("[role=dialog]") || document.activeElement?.closest("[role=dialog]"));
    if (await page.getByRole("dialog").isVisible()) await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    assert.equal(param(page, "ask"), askId, "an early Escape never closes the questions");
    // Anywhere on the tile chooses it, the picture included.
    await tap(view(page).locator("[data-option]").first());
    await prompt(page, questions[1].prompt);
    await tap(row(page, "Front counter"));
    await prompt(page, questions[2].prompt);
    await tap(row(page, "Cash"));
    await row(page, "Card").tap();
    await row(page, "Card").tap();
    await prompt(page, questions[2].prompt);
    await shot(page, "en-390-answer-many");
    await tap(button(view(page), words.next));
    await prompt(page, questions[3].prompt);
    await tap(row(page, "Morning"));
    await tap(button(view(page), words.send));
    await view(page).getByText(words.sent, { exact: true }).waitFor();
    assert.equal(taps, 7);
    await shot(page, "en-390-sent");
    await assertFits(page, "sent");
    await assertTargets(page, "[data-answer-view]", "sent");
    await expectAccessible(page, "customer sent answers");
    assert.equal((await readAsk(askId)).state, "answered");
    await button(view(page), words.done).tap();
    await page.waitForURL(url => !url.searchParams.has("ticket") && !url.searchParams.has("ask"));
    await turn(page, ticket).waitFor({ state: "detached" });
    assert.equal(await page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith("track-ease.answers.")).length), 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer questions: the keyboard never moves by itself, answers can change until staff start", async () => {
  const project = await createProject();
  const ticket = await createIssue(project, "Receipt prints twice");
  const askId = await sendQuestions(ticket);
  const { page, context, errors } = await open(project, desktop);
  try {
    await turn(page, ticket).waitFor();
    await shot(page, "en-1440-home");
    await turn(page, ticket).locator(`[data-ticket-id="${ticket}"]`).press("Enter");
    await prompt(page, questions[0].prompt);
    await shot(page, "en-1440-answer");
    await assertFits(page, "answering");
    await expectAccessible(page, "customer answering on a desktop");
    await choice(page, "One copy").press("Space");
    await page.waitForTimeout(800);
    await prompt(page, questions[0].prompt);
    await page.keyboard.press("ArrowDown");
    await page.waitForTimeout(800);
    await prompt(page, questions[0].prompt);
    // The next question takes focus. A key pressed before that would go to its heading instead of the choice.
    const next = async (index: number) => {
      await button(view(page), words.next).press("Enter");
      await prompt(page, questions[index].prompt);
      await page.waitForFunction(text => document.activeElement?.tagName === "H3" && document.activeElement.textContent?.includes(text), questions[index].prompt);
    };
    await next(1);
    await choice(page, "Kitchen").press("Space");
    await next(2);
    await choice(page, "QR").press("Space");
    await next(3);
    await choice(page, "Afternoon").press("Space");
    await button(view(page), words.send).press("Enter");
    await view(page).getByText(words.sent, { exact: true }).waitFor();
    await shot(page, "en-1440-sent");
    await button(view(page), words.change).press("Enter");
    await prompt(page, questions[0].prompt);
    assert.equal(await choice(page, "Ask first").isChecked(), true, "the sent answer is filled in");
    await button(view(page), words.questionNumber.replace("{n}", "4") + `, ${words.answeredMark}`).click();
    await row(page, "Morning").click();
    await button(view(page), words.send).click();
    await view(page).getByText(words.sent, { exact: true }).waitFor();
    assert.deepEqual((await readAsk(askId)).answers?.find(answer => answer.questionId === "q4")?.choices, ["o1"]);
    await move(ticket, "in_progress");
    await view(page).getByText(words.lockedLine).waitFor();
    assert.equal(await button(view(page), words.change).count(), 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer questions: Use recommended fills and undoes, Send names what is missing", async () => {
  const project = await createProject();
  const ticket = await createIssue(project, "Receipt prints twice");
  await sendQuestions(ticket);
  const { page, context, errors } = await open(project);
  try {
    await turn(page, ticket).locator(`[data-ticket-id="${ticket}"]`).tap();
    await prompt(page, questions[0].prompt);
    await button(view(page), words.useRecommended).tap();
    await prompt(page, questions[2].prompt);
    await view(page).getByText(words.filled.replace("{n}", "2")).waitFor();
    await shot(page, "en-390-recommended");
    await assertTargets(page, "[data-answer-view]", "after Use recommended");
    await button(view(page), copy("en", "undo")).tap();
    await prompt(page, questions[0].prompt);
    assert.equal(await view(page).getByRole("radio", { checked: true }).count(), 0);
    await button(view(page), words.questionNumber.replace("{n}", "4")).tap();
    await button(view(page), words.send).tap();
    await prompt(page, questions[0].prompt);
    await view(page).getByRole("alert").filter({ hasText: words.pickOne }).waitFor();
    await shot(page, "en-390-missing");
    await button(view(page), words.addNote).tap();
    await view(page).locator("[data-answer-note]").fill("Only after lunch");
    await row(page, "One copy").tap();
    await page.waitForTimeout(800);
    await prompt(page, questions[0].prompt);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer questions: yes or no is answered in the list and can be changed there", async () => {
  const project = await createProject();
  const first = await createIssue(project, "Card reader is slow");
  const second = await createIssue(project, "Drawer does not open");
  const firstAsk = await sendYesNo(first, "Did you restart the card reader?");
  await sendYesNo(second, "Is the drawer cable plugged in?");
  const { page, context, errors } = await open(project);
  try {
    await turn(page, first).waitFor();
    await shot(page, "en-390-home-yesno");
    await button(turn(page, first), words.yes).tap();
    // The line keeps its place and says what was answered.
    await turn(page, first).getByText(answered(words.yes), { exact: true }).waitFor();
    assert.equal((await readAsk(firstAsk)).state, "answered");
    assert.doesNotMatch((await turn(page, first).locator("[data-ticket-id]").getAttribute("aria-label"))!, /^Answer/, "it only opens the issue now");
    assert.equal(await page.locator("[data-sonner-toast]").count(), 0);
    await shot(page, "en-390-answered");
    await button(turn(page, first), words.change).tap();
    assert.equal(await button(turn(page, first), words.yes).getAttribute("aria-pressed"), "true");
    assert.deepEqual((await readAsk(firstAsk)).answers?.[0].choices, ["yes"], "Change alone sends nothing");
    // The buttons take each other's place, and the keyboard stays with them.
    await button(turn(page, first), words.yes).and(page.locator(":focus")).press("Enter");
    await button(turn(page, first), words.change).and(page.locator(":focus")).press("Enter");
    await button(turn(page, first), words.yes).and(page.locator(":focus")).waitFor();
    await button(turn(page, first), words.no).press("Enter");
    await turn(page, first).getByText(answered(words.no), { exact: true }).waitFor();
    await button(turn(page, first), words.change).and(page.locator(":focus")).waitFor();
    assert.deepEqual((await readAsk(firstAsk)).answers?.[0].choices, ["no"]);
    // The team starts: the answer stays readable and can no longer change.
    await move(first, "in_progress");
    await turn(page, first).getByText(words.lockedLine, { exact: true }).waitFor();
    assert.equal(await button(turn(page, first), words.change).count(), 0);
    await page.reload();
    await turn(page, second).waitFor();
    assert.equal(await turn(page, first).count(), 0, "a new visit starts clean");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer questions: in the chat they come one after another above the box, and words alone do not answer them", async () => {
  const project = await createProject();
  const id = await createIssue(project, "Receipt colours");
  const [first, second] = [await sendYesNo(id, "Is the paper blue?"), await sendYesNo(id, "Is the ink black?")];
  const { page, context, errors } = await open(project);
  try {
    await page.goto(`${baseURL}/customer?project=${project.key}&ticket=${id}`);
    const dock = page.locator('[data-slot="dock-question"]'), box = page.locator("#customer-ticket-detail form textarea");
    await dock.getByText("Is the paper blue?").waitFor();
    assert.equal(await dock.getByText("Is the ink black?").count(), 0, "one at a time");
    // With words in the box the buttons make room. The words are a message of their own.
    await box.tap();
    await box.fill("I am looking for it");
    await button(dock, words.yes).waitFor({ state: "hidden" });
    await button(page, copy("en", "sendReply")).tap();
    await page.locator("[data-message-id]").filter({ hasText: "I am looking for it" }).waitFor();
    await button(dock, words.yes).waitFor();
    assert.equal((await readAsk(first))?.state, "open");
    await button(dock, words.yes).tap();
    await dock.getByText(answered(words.yes)).waitFor();
    await dock.getByText("Is the ink black?").waitFor();
    assert.equal((await readAsk(first))?.state, "answered");
    assert.equal((await readAsk(second))?.state, "open");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer questions: two lines answer side by side, a reply stays unread, a broken link says so", async () => {
  const project = await createProject();
  const [first, second, third] = [await createIssue(project, "Card reader is slow"), await createIssue(project, "Drawer does not open"), await createIssue(project, "Receipt prints twice")];
  const asks = [await sendYesNo(first, "Did you restart the card reader?"), await sendYesNo(second, "Is the drawer cable plugged in?")];
  await convex.mutation(api.conversations.send, { token: staff, id: third, body: "We found the cause.", requestReply: false, requestId: crypto.randomUUID() });
  await sendQuestions(third);
  const { page, context } = await open(project);
  try {
    await turn(page, third).waitFor();
    // The second is pressed while the first is still being saved.
    await page.evaluate(async ([ids, yes]) => {
      for (const id of ids) {
        [...document.querySelectorAll<HTMLButtonElement>(`[data-turn-row][data-ticket-row="${id}"] button`)].find(node => node.textContent === yes)!.click();
        await new Promise(resolve => requestAnimationFrame(resolve));
      }
    }, [[first, second], words.yes] as const);
    for (const id of [first, second]) await turn(page, id).getByText(answered(words.yes), { exact: true }).waitFor();
    assert.deepEqual(await Promise.all(asks.map(async id => (await readAsk(id)).state)), ["answered", "answered"]);

    // Opening the questions shows none of the reply, so the dot stays until the conversation opens.
    await turn(page, third).locator(`[data-ticket-id="${third}"]`).tap();
    await prompt(page, questions[0].prompt);
    await button(view(page), words.back).tap();
    await turn(page, third).locator("[data-unread]").getByText(words.newReply, { exact: true }).waitFor();
    await turn(page, third).locator(`[data-ticket-id="${third}"]`).tap();
    await button(view(page), words.conversation).tap();
    await page.locator("#customer-ticket-detail").getByText("We found the cause.").first().waitFor();
    await page.waitForTimeout(1500); // Read after a second on it, not by passing.
    await page.goto(`${baseURL}/customer?project=${project.key}`);
    await turn(page, third).waitFor();
    await turn(page, third).locator("[data-unread]").waitFor({ state: "detached" });

    await page.goto(`${baseURL}/customer?project=${project.key}&ticket=${third}&ask=nonsense`);
    await view(page).getByText(words.unavailable).waitFor();
    await button(view(page), words.done).tap();
    await page.locator("#customer-ticket-detail").getByRole("region", { name: words.questions }).waitFor();
  } finally { await context.close(); }
});

test("customer questions: Is it fixed is answered both ways, and it can happen again", async () => {
  const project = await createProject();
  const ticket = await createIssue(project, "Printer stops halfway");
  await move(ticket, "done");
  const { page, context, errors } = await open(project);
  try {
    await turn(page, ticket).getByText(words.isItFixed).waitFor();
    await shot(page, "en-390-home-fixed-check");
    await button(turn(page, ticket), words.fixedYes).tap();
    await turn(page, ticket).getByText(answered(words.fixedYes), { exact: true }).waitFor();
    await button(turn(page, ticket), words.change).tap();
    await button(turn(page, ticket), words.fixedNo).tap();
    await turn(page, ticket).getByText(answered(words.fixedNo), { exact: true }).waitFor();
    assert.notEqual((await readTicket(ticket)).status, "done");
    // "Not yet" may say more, without having to.
    const note = page.getByRole("textbox", { name: words.howIsItNow, exact: true });
    await note.fill("It stops after two pages.");
    await shot(page, "en-390-not-fixed-note");
    await note.press("Enter");
    await page.getByText(words.noteSent.replace("{x}", "It stops after two pages."), { exact: true }).waitFor();
    assert.equal((await readTicket(ticket)).latestReply?.excerpt, "It stops after two pages.");
    await button(turn(page, ticket), words.change).tap();
    await button(turn(page, ticket), words.fixedYes).tap();
    await turn(page, ticket).getByText(answered(words.fixedYes), { exact: true }).waitFor();
    assert.equal((await readTicket(ticket)).status, "done");
    // Confirmed: it is no longer among the open issues, and one tap away.
    await page.reload();
    await page.getByRole("heading", { name: copy("en", "customerNothingOpen"), exact: true }).waitFor();
    assert.equal(await page.locator("button[data-ticket-id]").count(), 0);
    await shot(page, "en-390-nothing-open");
    await page.locator("summary").filter({ hasText: `${copy("en", "customerStateFixed")} (1)` }).tap();
    await page.locator(`[data-home-section="fixed"] [data-ticket-id="${ticket}"]`).tap();
    const detail = page.locator("#customer-ticket-detail");
    await button(detail, words.happenedAgain).waitFor();
    await shot(page, "en-390-issue-fixed");
    await button(detail, words.happenedAgain).tap();
    await button(detail, words.happenedAgain).waitFor({ state: "detached" });
    assert.notEqual((await readTicket(ticket)).status, "done");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer questions: a confirmed issue leaves the list when another one is opened, and search still finds it", async () => {
  const project = await createProject();
  const fixed = await createIssue(project, "Drawer stays shut");
  const other = await createIssue(project, "Screen freezes");
  await move(fixed, "done");
  const { page, context, errors } = await open(project);
  try {
    await button(turn(page, fixed), words.fixedYes).tap();
    // Until then the answer can be changed where it was given.
    await turn(page, fixed).getByText(answered(words.fixedYes), { exact: true }).waitFor();
    await page.locator(`button[data-ticket-id="${other}"]`).tap();
    await page.getByRole("button", { name: copy("en", "detailBack", {}, "customer"), exact: true }).tap();
    await page.locator(`button[data-ticket-id="${other}"]`).waitFor();
    assert.deepEqual(await page.locator("button[data-ticket-id]").evaluateAll(rows => rows.map(row => (row as HTMLElement).dataset.ticketId)), [other]);
    const fold = page.locator("summary").filter({ hasText: `${copy("en", "customerStateFixed")} (1)` });
    // The customer checked it without opening it, so nothing on it is new.
    await fold.tap();
    await page.locator(`button[data-ticket-id="${fixed}"]`).waitFor();
    assert.equal(await page.locator("[data-home-section=fixed] [data-unread]").count(), 0);
    await page.goto(`${baseURL}/customer?project=${project.key}&q=Drawer`);
    await page.locator(`button[data-ticket-id="${fixed}"]`).waitFor();
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer questions: the question needed soonest is first on coming back, however many wait", async () => {
  const project = await createProject();
  // More than one page from the server, which sends the newest issues first.
  const soonest = await createIssue(project, "Till will not open");
  await sendYesNo(soonest, "May we restart the till?");
  for (let number = 1; number <= 21; number++) await move(await createIssue(project, `Printer ${number}`), "waiting");
  const { page, context, errors } = await open(project);
  try {
    const first = page.locator("[data-home-section=your-turn] button[data-ticket-id]").first();
    await page.waitForFunction(id => document.querySelector("[data-home-section=your-turn] button[data-ticket-id]")?.getAttribute("data-ticket-id") === id, soonest);
    await page.waitForFunction(prefix => Object.keys(sessionStorage).filter(key => key.startsWith(prefix)).length === 3, `track-ease.last.tickets.${project.id}.`);
    // The server stays silent, so this is what the phone remembers.
    await page.routeWebSocket(url => url.pathname.endsWith("/sync"), () => {});
    await page.reload();
    await first.waitFor();
    assert.equal(await first.getAttribute("data-ticket-id"), soonest);
    assert.equal(await page.locator("[data-home-section=your-turn] h2").innerText().then(text => text.match(/\d+/)?.[0]), "22");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer questions: unsent answers survive reload, Back returns, a withdrawn set says so", async () => {
  const project = await createProject();
  const ticket = await createIssue(project, "Receipt prints twice");
  const askId = await sendQuestions(ticket);
  const { page, context, errors } = await open(project);
  try {
    await turn(page, ticket).locator(`[data-ticket-id="${ticket}"]`).tap();
    await row(page, "Ask first").tap();
    await prompt(page, questions[1].prompt);
    await view(page).getByText(words.saved).waitFor();
    await page.reload();
    await prompt(page, questions[1].prompt);
    await button(view(page), words.questionNumber.replace("{n}", "1") + `, ${words.answeredMark}`).tap();
    assert.equal(await choice(page, "Ask first").isChecked(), true);

    // Back returns to the list it came from.
    await button(view(page), words.back).tap();
    await page.waitForURL(url => !url.searchParams.has("ticket"));
    await page.waitForFunction(id => document.activeElement?.getAttribute("data-ticket-id") === id, ticket);

    // The questions lead to the issue's messages. From there, the browser's Back returns to the issue.
    await turn(page, ticket).locator(`[data-ticket-id="${ticket}"]`).tap();
    await button(view(page), words.conversation).tap();
    const detail = page.locator("#customer-ticket-detail");
    const waiting = detail.getByRole("region", { name: words.questions });
    await waiting.waitFor();
    // The set stands at the top, so the conversation does not list it again.
    assert.equal(await detail.locator("[data-ask-message]").count(), 0);
    await shot(page, "en-390-issue");
    await assertFits(page, "issue");
    await expectAccessible(page, "customer issue with an open set");
    await button(waiting, words.answerNamed.replace("{x}", "Receipt printing")).tap();
    await prompt(page, questions[0].prompt);
    await page.goBack();
    await waiting.waitFor();
    assert.equal(param(page, "ask"), null);
    assert.equal(param(page, "ticket"), ticket);

    // Leaving the questions through their conversation button adds no second step for the same issue.
    await button(waiting, words.answerNamed.replace("{x}", "Receipt printing")).tap();
    await button(view(page), words.conversation).tap();
    await waiting.waitFor();
    await page.goBack();
    await page.waitForURL(url => !url.searchParams.has("ticket"));

    // A direct link lands on the issue when closed.
    await page.goto(`${baseURL}/customer?project=${project.key}&ticket=${ticket}&ask=${askId}`);
    await prompt(page, questions[0].prompt);
    await button(view(page), words.back).tap();
    await waiting.waitFor();

    await page.goto(`${baseURL}/customer?project=${project.key}&ticket=${ticket}&ask=${askId}`);
    await prompt(page, questions[0].prompt);
    // What was written for them stays in view, and is there after a reload.
    await button(view(page), words.addNote).tap();
    await view(page).locator("[data-answer-note]").fill("The second one is always blank");
    await view(page).getByText(words.saved).waitFor();
    await convex.mutation(api.asks.withdraw, { token: staff, id: askId });
    await view(page).getByText(words.withdrawnLine).waitFor();
    const written = view(page).getByText("The second one is always blank", { exact: true });
    await written.waitFor();
    await assertFits(page, "withdrawn with words");
    await expectAccessible(page, "withdrawn questions with words that were not sent");
    await page.reload();
    await written.waitFor();
    await shot(page, "en-390-withdrawn");
    await button(view(page), words.done).tap();
    await view(page).waitFor({ state: "detached" });
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer questions: signing out leaves no answers on the device", async () => {
  const project = await createProject();
  const ticket = await createIssue(project, "Receipt prints twice");
  const askId = await sendQuestions(ticket);
  const { page, context } = await openWith(await browsers.get(), "customer", "en", undefined, phone);
  try {
    await page.goto(`${baseURL}/customer?project=${project.key}&ticket=${ticket}&ask=${askId}`);
    await row(page, "Ask first").tap();
    await view(page).getByText(words.saved).waitFor();
    const stored = () => page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith("track-ease.answers.")).length);
    assert.equal(await stored(), 1);
    // On a phone the account menu is on the list, one step behind the issue.
    await button(view(page), words.back).tap();
    await button(page, copy("en", "detailBack", {}, "customer")).tap();
    await button(page.locator("#customer-list > header"), copy("en", "customerQueueMore")).tap();
    await page.getByRole("menuitem", { name: copy("en", "signOut"), exact: true }).tap();
    await page.waitForURL(url => url.pathname.includes("login"), { timeout: 30_000 });
    assert.equal(await stored(), 0);
  } finally { await context.close(); }
});

test("customer questions: Thai screens fit, read and pass accessibility checks", async () => {
  const thai = questionCopy.th;
  const project = await createProject();
  const receipts = await createIssue(project, "ใบเสร็จพิมพ์ออกมาสองใบ");
  const drawer = await createIssue(project, "ลิ้นชักเก็บเงินไม่เปิด");
  const fixed = await createIssue(project, "เครื่องพิมพ์หยุดกลางคัน");
  const working = await createIssue(project, "หน้าจอค้างตอนปิดยอด");
  for (let index = 1; index <= 3; index++) await createIssue(project, `ยอดขายไม่ตรง ${index}`);
  const askId = await sendQuestions(receipts, "การพิมพ์ใบเสร็จ");
  await sendYesNo(drawer, "เสียบสายลิ้นชักแล้วใช่ไหมคะ");
  await move(fixed, "done");
  await move(working, "in_progress");
  const { page, context, errors } = await open(project, phone, "th");
  try {
    await turn(page, receipts).waitFor();
    await page.locator(`[data-home-section="working"] [data-ticket-id="${working}"]`).waitFor();
    await shot(page, "th-390-home");
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await assertFits(page, "home");
      await assertTargets(page, "main", `home ${width}`);
    }
    await expectAccessible(page, "customer home in Thai");
    await turn(page, receipts).locator(`[data-ticket-id="${receipts}"]`).tap();
    await prompt(page, questions[0].prompt);
    await shot(page, "th-390-answer");
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: width === 320 ? 640 : 844 });
      await assertFits(page, "answering");
      await assertTargets(page, "[data-answer-view]", `answering ${width}`);
    }
    await button(view(page), thai.useRecommended).tap();
    await shot(page, "th-390-recommended");
    await expectAccessible(page, "customer answering in Thai");
    await row(page, "Cash").tap();
    await button(view(page), thai.next).tap();
    await row(page, "Morning").tap();
    await button(view(page), thai.send).tap();
    await view(page).getByText(thai.sent, { exact: true }).waitFor();
    await shot(page, "th-390-sent");
    assert.equal((await readAsk(askId)).state, "answered");

    await page.setViewportSize(desktop.viewport);
    await assertFits(page, "sent");
    await shot(page, "th-1440-sent");
    await button(view(page), thai.next).click();
    await view(page).getByRole("heading", { name: "เสียบสายลิ้นชักแล้วใช่ไหมคะ", exact: true }).waitFor();
    await shot(page, "th-1440-yesno");
    await page.goto(`${baseURL}/customer?project=${project.key}`);
    await turn(page, drawer).waitFor();
    await shot(page, "th-1440-home");
    await assertFits(page, "home");
    await expectAccessible(page, "customer desktop home in Thai");
    await page.locator(`[data-ticket-id="${working}"]`).click();
    await page.getByRole("heading", { name: "หน้าจอค้างตอนปิดยอด" }).waitFor();
    await shot(page, "th-1440-issue");
    // Yes or no is answered in the chat, so the row opens it.
    await turn(page, drawer).locator(`[data-ticket-id="${drawer}"]`).click();
    await page.locator("#customer-ticket-detail").getByRole("region", { name: thai.questions }).waitFor();
    await shot(page, "th-1440-issue-asked");
    await page.setViewportSize(phone.viewport);
    await assertFits(page, "issue");
    await shot(page, "th-390-issue-asked");
    await page.goto(`${baseURL}/customer?project=${project.key}`);
    await turn(page, drawer).waitFor();
    await button(page.locator("#customer-list > header"), copy("th", "customerQueueMore")).tap();
    await page.getByRole("menuitem", { name: copy("th", "accountTitle"), exact: true }).tap();
    const preference = page.getByRole("dialog").getByRole("checkbox", { name: copy("th", "statusInboxPreference"), exact: true });
    await preference.waitFor();
    await shot(page, "th-390-account");
    await preference.click();
    // The box follows the saved value, not the click.
    await page.waitForFunction(() => {
      const box = document.querySelector<HTMLInputElement>("[role=dialog] input[type=checkbox]")!;
      return !box.checked && !box.disabled;
    });
    assert.equal(await preference.isChecked(), false);
    assert.equal(await convex.query(api.inbox.preference, { token: alice, projectId: project.id }), false);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});
