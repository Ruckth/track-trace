// The chat of one issue: its two sides, and what can be done with a message by finger, mouse and keyboard.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after } from "node:test";
import type { Locator, Page } from "playwright";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { chatCopy } from "../../src/features/tickets/chat/chat-copy";
import { questionCopy } from "../../src/features/questions/question-copy";
import { expectAccessible } from "./a11y";
import { mediaUxCopy } from "../../src/lib/media-ux-copy";
import { answer, baseURL, convex, copy, draftFiles, files, isUpload, open, openDetails, picture, seed, stored, suiteBrowser, workflowTest as test } from "./harness";
import { formatBoxes, filledBoxes } from "./plain-app";
import { touchBoxes } from "./touch";

const browsers = suiteBrowser();
const video = new File([new Uint8Array(await readFile("tests/browser/pin-video.webm"))], "pin-video.webm", { type: "video/webm" });
const made: Id<"tickets">[] = [];
after(async () => {
  await browsers.close();
  // The suites after this one read Alice's list, where these would push the older issues off the first page.
  for (const id of made) {
    const ticket = await convex.query(api.tickets.getTicket, { token: staff(), id });
    if (ticket && ticket.archivedAt === undefined) await convex.mutation(api.tickets.archiveTicket, { token: staff(), id, expectedVersion: ticket.version });
  }
});
const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const posProject = seed.projects.find(project => project.key === "POS")!.id;
const staff = () => seed.sessions[0], alice = () => seed.sessions[1];

async function makeIssue(name: string) {
  const id = await convex.mutation(api.tickets.createTicket, { token: alice(), projectId: posProject, requestId: crypto.randomUUID(), title: `${name} ${crypto.randomUUID().slice(0, 8)}`, description: `${name}: the printer stops after the second copy.`, media: [], annotations: [] }) as Id<"tickets">;
  made.push(id);
  return id;
}
const say = (token: string, id: Id<"tickets">, body: string) =>
  convex.mutation(api.conversations.send, { token, id, body, requestId: crypto.randomUUID(), ...(token === staff() ? { requestReply: false } : {}) });
async function openChat(role: "customer" | "staff", id: Id<"tickets">, device: Parameters<typeof open>[4] = {}) {
  const opened = await open(await browsers.get(), role, "en", async context => { await context.grantPermissions(["clipboard-read", "clipboard-write"]); }, device);
  await opened.page.goto(`${baseURL}/${role}?project=POS&ticket=${id}`);
  await opened.page.locator("[data-message-id]").first().waitFor();
  return opened;
}
const bubble = (page: Page, text: string) => page.locator("[data-message-id]").filter({ hasText: text }).locator('[data-slot="bubble"]');
/** One finger moves over a message. `startX` is a place on the screen; without it the finger starts inside the message. */
async function finger(page: Page, on: Locator, { x, y = 0, startX }: { x: number; y?: number; startX?: number }) {
  await on.scrollIntoViewIfNeeded();
  const box = (await on.boundingBox())!, session = await page.context().newCDPSession(page);
  const from = { x: startX ?? box.x + 20, y: box.y + box.height / 2 };
  await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
  for (let step = 1; step <= 8; step++) await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: from.x + x * step / 8, y: from.y + y * step / 8 }] });
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await session.detach();
}

test("customer: my words stand right, the team left, and the text I began with is the first of them", async () => {
  const id = await makeIssue("Sides");
  await say(staff(), id, "We are looking at it.");
  await say(alice(), id, "Thank you");
  const { context, page, errors } = await openChat("customer", id, phone);
  try {
    const items = page.locator("[data-opening], [data-message-id]");
    assert.deepEqual(await items.evaluateAll(all => all.map(item => item.getAttribute("data-side"))), ["own", "other", "own"]);
    const boxes = await items.locator('[data-slot="bubble"]').evaluateAll(all => all.map(item => { const { left, right } = item.getBoundingClientRect(); return { left, right }; }));
    assert.ok(boxes[0].right > 370 && boxes[2].right > 370 && boxes[2].left > 200, JSON.stringify(boxes));
    assert.ok(boxes[1].left < 20 && boxes[1].right < 330, JSON.stringify(boxes));
    assert.match(await items.first().innerText(), /the printer stops after the second copy/);
    const boxesLeft = await filledBoxes(page);
    assert.deepEqual(boxesLeft, [], formatBoxes([{ screen: "customer chat", boxes: boxesLeft }]));
    await expectAccessible(page, "customer chat");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: a slide to the right answers a message; a scroll, a short slide and the edge of the screen do not", async () => {
  const id = await makeIssue("Slide");
  await say(staff(), id, "Which printer is it?");
  await say(alice(), id, "The one at counter 2");
  const { context, page, errors } = await openChat("customer", id, phone);
  try {
    const team = bubble(page, "Which printer is it?"), quote = page.locator("#customer-ticket-detail form").getByText("Which printer is it?");
    await finger(page, team, { x: 40 });
    await finger(page, team, { x: 90, y: -90 });
    await finger(page, team, { x: 120, startX: 14 });
    assert.equal(await quote.count(), 0);
    assert.equal(await team.evaluate(element => element.style.transform), "");
    await finger(page, team, { x: 110 });
    await quote.waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.tagName), "TEXTAREA");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: on a phone a tap shows Reply and Copy, large enough for a finger, and a second tap hides them", async () => {
  const id = await makeIssue("Tap");
  const long = Array.from({ length: 40 }, (_, index) => `Step ${index + 1}: open the cover and close it again.`).join("\n");
  await say(alice(), id, long);
  await say(staff(), id, "Short");
  const { context, page, errors } = await openChat("customer", id, phone);
  try {
    const mine = page.locator("[data-message-id]").first(), team = page.locator("[data-message-id]").last();
    // Out of sight is one pixel, as for a screen reader only.
    const seen = async (message: Locator) => ((await message.locator('[data-slot="message-actions"]').boundingBox())?.width ?? 0) > 1;
    assert.equal(await seen(team), false, "out of sight before a tap");
    assert.equal(await team.getByRole("button", { name: chatCopy.en.copy, exact: true }).count(), 1, "a screen reader finds them all the same");
    await team.locator('[data-slot="bubble"]').tap();
    assert.equal(await seen(team), true);
    const shown = await touchBoxes(team.locator('[data-slot="message-actions"] button'));
    assert.equal(shown.length, 2);
    for (const box of shown) assert.ok(box.width >= 44 && box.height >= 44, JSON.stringify(box));
    // Copy gives all of a folded text.
    await mine.locator('[data-slot="bubble"]').tap({ position: { x: 60, y: 30 } });
    assert.deepEqual([await seen(team), await seen(mine)], [false, true], "one message at a time");
    assert.ok(!(await mine.innerText()).includes("Step 40:"));
    await mine.getByRole("button", { name: chatCopy.en.copy, exact: true }).tap();
    await mine.getByRole("status").getByText(chatCopy.en.copied, { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), long);
    await mine.getByRole("button", { name: chatCopy.en.readMore, exact: true }).tap();
    await mine.getByText("Step 40:").waitFor();
    await mine.locator('[data-slot="bubble"]').tap({ position: { x: 60, y: 30 } });
    assert.equal(await seen(mine), false);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

for (const role of ["customer", "staff"] as const) test(`${role}: with a mouse or the keyboard, Reply appears on the message and sets the quote`, async () => {
  const id = await makeIssue("Hover");
  await say(role === "customer" ? staff() : alice(), id, "The other side");
  const { context, page, errors } = await openChat(role, id);
  try {
    const message = page.locator("[data-message-id]").filter({ hasText: "The other side" }), actions = message.locator('[data-slot="message-actions"]');
    const look = () => actions.evaluate(element => getComputedStyle(element).opacity);
    assert.equal(await message.getAttribute("data-side"), "other");
    await page.mouse.move(0, 0);
    assert.equal(await look(), "0");
    await message.locator('[data-slot="bubble"]').hover();
    assert.equal(await look(), "1");
    await page.mouse.move(0, 0);
    const reply = message.getByRole("button", { name: new RegExp(`^${copy("en", "threadReplyTo", { name: "", date: "" }).trim().split(" ")[0]}`) });
    await reply.focus();
    assert.equal(await look(), "1");
    await page.keyboard.press("Enter");
    await page.locator("form").getByText("The other side").waitFor();
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: what the team did stands between the messages, and an address in a text can be opened", async () => {
  const id = await makeIssue("Progress");
  const version = async () => (await convex.query(api.tickets.getTicket, { token: staff(), id }))!.version;
  await convex.mutation(api.tickets.updateTicketStatus, { token: staff(), id, status: "in_progress", expectedVersion: await version() });
  await say(staff(), id, "Read https://example.com/guide_(new). Then try again.");
  const { context, page, errors } = await openChat("customer", id, phone);
  try {
    const lines = page.locator('[data-slot="chat-progress"]');
    assert.match((await lines.allInnerTexts()).join("|"), new RegExp(`^${chatCopy.en.teamStarted} · [\\d:]+ [AP]M$`));
    const link = bubble(page, "Read").getByRole("link");
    assert.deepEqual([await link.getAttribute("href"), await link.getAttribute("rel"), await link.getAttribute("target")], ["https://example.com/guide_(new)", "noopener noreferrer", "_blank"]);
    await convex.mutation(api.tickets.updateTicketStatus, { token: staff(), id, status: "done", expectedVersion: await version() });
    await lines.filter({ hasText: chatCopy.en.teamFixed }).waitFor();
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

const chat = (page: Page) => page.locator('[data-slot="chat-scroll"]');
const box = (page: Page) => page.locator("#customer-ticket-detail form textarea");
const focused = (page: Page) => page.evaluate(() => { const { activeElement: at } = document; return at?.getAttribute("aria-label") ?? (at?.tagName === "TEXTAREA" ? "box" : at?.id || at?.tagName); });
const names = { newest: chatCopy.en.newest, back: chatCopy.en.backThere, details: chatCopy.en.details, bigger: chatCopy.en.bigger, smaller: chatCopy.en.smaller };
const press = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
/** Where a message stands: from the upper edge of the screen, and from the lower edge of the chat. */
const stands = (page: Page, text: string | Locator) => (typeof text === "string" ? bubble(page, text) : text).evaluate(element => {
  const { top } = element.getBoundingClientRect();
  return { top, fromEnd: element.closest('[data-slot="chat-scroll"]')!.getBoundingClientRect().bottom - top };
});
const near = (a: number, b: number, what: string) => assert.ok(Math.abs(a - b) <= 1, `${what}: ${a} and ${b}`);
/** Two frames, so what was measured is what was painted. */
const settled = (page: Page) => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
async function askFor(id: Id<"tickets">, body: string) {
  const { version } = (await convex.query(api.tickets.getTicket, { token: staff(), id }))!;
  await convex.mutation(api.conversations.send, { token: staff(), id, body, requestId: crypto.randomUUID(), requestReply: true, expectedVersion: version });
}
/** Everything so far was read, so the chat opens at the newest message. */
const read = (id: Id<"tickets">) => convex.mutation(api.inbox.markTicketRead, { token: alice(), ticketId: id });
async function talk(id: Id<"tickets">, from: number, to: number) {
  for (let index = from; index <= to; index++) await say(index % 3 ? staff() : alice(), id, `Message ${index}. It has a few more words, so it takes two lines on a phone.`);
}

test("customer: with many messages the box and what is asked stay in view, on a phone, above its keyboard and enlarged twice", async () => {
  const id = await makeIssue("Box");
  await talk(id, 1, 23);
  await askFor(id, "Which printer is it?");
  await say(staff(), id, "The one at the counter, or the one in the kitchen?");
  await read(id);
  const { context, page, errors } = await openChat("customer", id, phone);
  try {
    for (const viewport of [{ width: 390, height: 844 }, { width: 390, height: 450 }, { width: 640, height: 450 }]) {
      await page.setViewportSize(viewport);
      await settled(page);
      const at = await page.evaluate(() => {
        const edge = (selector: string) => { const { top, bottom } = document.querySelector(selector)!.getBoundingClientRect(); return { top, bottom }; };
        return { box: edge("#customer-ticket-detail form textarea"), asked: edge('[data-slot="dock-question"]'), bar: edge("#customer-ticket-detail > nav"), page: document.documentElement.scrollHeight - innerHeight };
      });
      assert.ok(at.box.bottom <= viewport.height && at.asked.bottom <= at.box.top && at.asked.top > at.bar.bottom && at.bar.top === 0, JSON.stringify({ viewport, at }));
      assert.ok(at.page <= 0, `the page scrolls by ${at.page}`);
      // The newest message is right above what is asked.
      near(await chat(page).evaluate(element => element.scrollTop), 0, "at the newest message");
    }
    await expectAccessible(page, "customer chat with a question");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: what is read stays where it is while the keyboard opens, messages come and go, and a text unfolds", async () => {
  const id = await makeIssue("Place");
  await talk(id, 1, 40);
  await say(staff(), id, Array.from({ length: 40 }, (_, index) => `Line ${index + 1} of a long text.`).join("\n"));
  await talk(id, 41, 52);
  await read(id);
  const { context, page, errors } = await openChat("customer", id, phone);
  try {
    await chat(page).evaluate(element => { element.scrollTop = -60; });
    await settled(page);
    // Near the end a change below does not pull the reader along, until something new is said.
    await page.waitForTimeout(200);
    near(await chat(page).evaluate(element => element.scrollTop), -60, "near the end");
    await say(alice(), id, "Said near the end");
    await bubble(page, "Said near the end").waitFor();
    await settled(page);
    near(await chat(page).evaluate(element => element.scrollTop), 0, "the new one is in view");

    // A browser may tell of a scroll a little late. What is drawn in between must not put the reader back to the end.
    const held = await page.evaluateHandle(() => {
      const hold = (event: Event) => event.stopImmediatePropagation();
      window.addEventListener("scroll", hold, { capture: true });
      return hold;
    });
    await chat(page).evaluate(element => { element.scrollTop = -200; });
    await say(alice(), id, "Said meanwhile");
    await bubble(page, "Said meanwhile").waitFor();
    await settled(page);
    near(await chat(page).evaluate(element => element.scrollTop), -200, "scrolled, and not told yet");
    await held.evaluate(hold => window.removeEventListener("scroll", hold, { capture: true }));

    await bubble(page, "Message 41.").evaluate(element => element.scrollIntoView({ block: "center" }));
    await settled(page);
    await press(page, names.newest).waitFor();
    let before = await stands(page, "Message 41.");
    await page.setViewportSize({ width: 390, height: 544 });
    await settled(page);
    near((await stands(page, "Message 41.")).fromEnd, before.fromEnd, "a keyboard of 300 px");
    await page.setViewportSize(phone.viewport);
    await settled(page);
    near((await stands(page, "Message 41.")).top, before.top, "the keyboard has gone");

    // Two replies while reading: counted, and nothing moves.
    before = await stands(page, "Message 41.");
    await say(staff(), id, "First news");
    await say(staff(), id, "Second news");
    await press(page, chatCopy.en.newMessages(2)).waitFor();
    near((await stands(page, "Message 41.")).top, before.top, "two new messages");
    // Read aloud once, and only the last word of the team.
    assert.match(await page.locator("#customer-ticket-detail").getByRole("status").filter({ hasText: "Second news" }).innerText(), /: Second news$/);

    // The folded text opens downwards.
    const fold = press(page, chatCopy.en.readMore);
    await fold.scrollIntoViewIfNeeded();
    await settled(page);
    const top = (await stands(page, "Line 1 of")).top;
    await fold.tap();
    await page.getByText("Line 40 of").waitFor();
    await settled(page);
    near((await stands(page, "Line 1 of")).top, top, "an unfolded text");

    // Older ones load above on their own.
    const loaded = () => page.locator("[data-message-id]").count();
    const many = await loaded();
    await chat(page).evaluate(element => { element.scrollTop = element.clientHeight * 1.5 - element.scrollHeight; });
    await settled(page);
    const { text, at } = await chat(page).evaluate(element => {
      const row = [...element.querySelectorAll<HTMLElement>("[data-message-id]")].find(item => item.getBoundingClientRect().top > element.getBoundingClientRect().top)!;
      return { text: row.innerText.match(/Message \d+\./)![0], at: row.querySelector('[data-slot="bubble"]')!.getBoundingClientRect().top };
    });
    await chat(page).evaluate(element => { element.scrollTop -= 1; });
    await page.waitForFunction(count => document.querySelectorAll("[data-message-id]").length > count, many);
    await settled(page);
    near((await stands(page, text)).top, at + 1, "older messages");

    await press(page, chatCopy.en.newMessages(2)).tap();
    await page.waitForFunction(() => document.querySelector('[data-slot="chat-scroll"]')!.scrollTop === 0);
    await press(page, names.newest).waitFor({ state: "hidden" });
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: at the oldest message the words stay in place when the ones before it join it", async () => {
  const id = await makeIssue("Joined");
  await talk(id, 1, 45);
  await read(id);
  const { context, page, errors } = await openChat("customer", id, phone);
  try {
    // Thirty fill more than two screens, so the last ones are asked for only at the top. They may be here soon after the scroll.
    await page.waitForFunction(() => document.querySelectorAll("[data-message-id]").length === 30);
    const before = await chat(page).evaluate(element => {
      element.scrollTop = -element.scrollHeight;
      const row = [...element.querySelectorAll<HTMLElement>("[data-message-id]")].find(item => item.querySelector('[data-slot="bubble"]')!.getBoundingClientRect().top >= element.getBoundingClientRect().top)!;
      return { text: row.innerText.match(/Message \d+\./)![0], top: row.querySelector('[data-slot="bubble"]')!.getBoundingClientRect().top, count: element.querySelectorAll("[data-message-id]").length };
    });
    await page.waitForFunction(count => document.querySelectorAll("[data-message-id]").length > count, before.count);
    await settled(page);
    near((await stands(page, before.text)).top, before.top, `${before.text} of ${before.count}`);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: words answer the question that was open when they were begun, and a new one is read aloud", async () => {
  const id = await makeIssue("Begun"), version = async () => (await convex.query(api.tickets.getTicket, { token: staff(), id }))!.version;
  const waits = async () => (await convex.query(api.tickets.getTicket, { token: staff(), id }))!.latestReply;
  const { context, page, errors } = await open(await browsers.get(), "customer", "en");
  try {
    await page.goto(`${baseURL}/customer?project=POS&ticket=${id}`);
    await box(page).fill("Hello");
    await page.keyboard.press("Enter");
    await bubble(page, "Hello").waitFor();
    // The cursor stayed in the empty box, so what is written after the question is its answer.
    await askFor(id, "Which printer is it?");
    await bubble(page, "Which printer is it?").waitFor();
    // Not one letter is lost while the question itself is still on its way.
    await page.keyboard.type("Counter 2");
    assert.equal(await box(page).inputValue(), "Counter 2");
    await page.locator("#customer-ticket-detail form button[type=submit]:enabled").waitFor();
    await page.keyboard.press("Enter");
    await bubble(page, "Counter 2").waitFor();
    for (let tries = 0; !(await waits())?.answeredCustomerRequest && tries < 50; tries++) await page.waitForTimeout(100);
    assert.equal((await waits())?.answeredCustomerRequest, true);

    // Words begun before a question wait until somebody says that they answer it.
    await convex.mutation(api.tickets.updateTicketStatus, { token: staff(), id, status: "in_progress", expectedVersion: await version() });
    await page.keyboard.type("By the way");
    await askFor(id, "Is it on?");
    const answers = press(page, copy("en", "threadAnswerQuestion"));
    await answers.waitFor();
    await page.keyboard.press("Enter");
    assert.equal(await box(page).inputValue(), "By the way");
    // An emptied box begins again.
    await box(page).fill("");
    await answers.waitFor({ state: "detached" });
    await page.keyboard.type("Yes, it is");
    await page.keyboard.press("Enter");
    await bubble(page, "Yes, it is").waitFor();
    for (let tries = 0; (await waits())?.awaitingCustomer !== false && tries < 50; tries++) await page.waitForTimeout(100);
    assert.equal((await waits())?.awaitingCustomer, false);

    // Two buttons stand above the box and not in the chat, so the question has to be said.
    await convex.mutation(api.asks.sendYesNo, { token: staff(), ticketId: id, prompt: "Does it print now?", requestId: crypto.randomUUID() });
    await page.locator("#customer-ticket-detail").getByRole("status").filter({ hasText: "Does it print now?" }).waitFor({ state: "attached" });
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: older messages still load after new ones came in while the chat was open", async () => {
  const id = await makeIssue("Growing");
  for (let n = 1; n <= 12; n++) await say(staff(), id, `Message ${n}.`);
  const { context, page, errors } = await openChat("customer", id, phone);
  try {
    for (let n = 13; n <= 15; n++) await say(staff(), id, `Message ${n}.`);
    await page.getByText("Message 15.", { exact: true }).waitFor();
    await chat(page).evaluate(element => { element.scrollTop = -element.scrollHeight; });
    await page.getByText("Message 1.", { exact: true }).waitFor();
    assert.equal(await page.locator("[data-message-id]").count(), 15);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: after an answer one button goes to the next issue that waits, and Back to the list", async () => {
  const ask = async (name: string) => {
    const id = await makeIssue(name);
    await convex.mutation(api.conversations.send, { token: staff(), id, body: `${name}: which printer is it?`, requestId: crypto.randomUUID(), requestReply: true, expectedVersion: (await convex.query(api.tickets.getTicket, { token: staff(), id }))!.version });
    return id;
  };
  await ask("Later");
  const id = await ask("Answered");
  const { context, page, errors } = await open(await browsers.get(), "customer", "en", undefined, phone);
  try {
    await page.goto(`${baseURL}/customer?project=POS`);
    await page.locator(`button[data-ticket-id="${id}"]`).click();
    const box = page.getByLabel(copy("en", "replyLabel"), { exact: true }), next = page.locator('[data-slot="next-issue"] button');
    await box.fill("The one at the counter");
    assert.equal(await next.count(), 0);
    // The question stands right above the box, so it is not said again there.
    assert.equal(await page.getByText("Replying to").count(), 0);
    await page.getByRole("button", { name: copy("en", "sendReply"), exact: true }).tap();
    // It needs room, so it waits until the keyboard is closed.
    await box.blur();
    await next.waitFor();
    assert.match(await next.innerText(), /^Next: /);
    await next.tap();
    await page.waitForURL(url => url.searchParams.has("ticket") && url.searchParams.get("ticket") !== id);
    await page.goBack();
    await page.waitForURL(url => !url.searchParams.has("ticket"));
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: signing out asks first while words are not sent, and staying keeps them", async () => {
  const id = await makeIssue("Leaving");
  await say(staff(), id, "Hello");
  const { context, page, errors } = await openChat("customer", id);
  try {
    const box = page.getByLabel(copy("en", "replyLabel"), { exact: true });
    const kept = () => page.evaluate(() => Object.keys(sessionStorage).filter(name => name.startsWith("track-ease.replies.")).length);
    const signOut = async () => {
      await page.getByRole("button", { name: copy("en", "customerQueueMore"), exact: true }).click();
      await page.getByRole("menuitem", { name: copy("en", "signOut"), exact: true }).click();
    };
    await box.fill("Half a sentence");
    await signOut();
    await answer(page, questionCopy.en.unsentTitle, "cancel");
    assert.deepEqual([await box.inputValue(), await kept()], ["Half a sentence", 1]);
    await signOut();
    await answer(page, questionCopy.en.unsentTitle, "confirm");
    await page.waitForURL(url => url.pathname.includes("login"));
    assert.equal(await kept(), 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: a quote opens the first of 60 messages, and one tap goes back to where the reader was", async () => {
  const id = await makeIssue("Quote");
  await say(alice(), id, "The very first one");
  const first = (await convex.query(api.conversations.page, { token: alice(), id, paginationOpts: { numItems: 1, cursor: null } })).page[0]._id;
  await talk(id, 2, 59);
  await convex.mutation(api.conversations.send, { token: staff(), id, body: "About your first message", requestId: crypto.randomUUID(), inReplyTo: first, requestReply: false });
  await read(id);
  const { context, page, errors } = await openChat("customer", id, { ...phone });
  try {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const oldest = page.locator(`[data-message-id="${first}"]`);
    assert.equal(await oldest.count(), 0, "not loaded yet");
    const before = await stands(page, "About your first message");
    await bubble(page, "About your first message").getByRole("button", { name: /The very first one/ }).tap();
    await press(page, names.back).waitFor();
    const jumped = await stands(page, oldest), edges = (await chat(page).boundingBox())!;
    assert.ok(jumped.top > edges.y && jumped.top < edges.y + edges.height, JSON.stringify({ jumped, edges }));
    await press(page, names.back).tap();
    await settled(page);
    near((await stands(page, "About your first message")).top, before.top, "back at the start");
    await press(page, names.back).waitFor({ state: "hidden" });
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

for (const browser of ["this browser", "one that cannot size a box to its text"]) test(`customer: a long answer can take the place of the messages, and comes back as it was, in ${browser}`, async () => {
  const id = await makeIssue("Bigger");
  await talk(id, 1, 14);
  const { context, page, errors } = await openChat("customer", id, phone);
  try {
    if (browser !== "this browser") {
      await page.addInitScript(() => {
        const { supports } = CSS;
        CSS.supports = ((...test: [string]) => !test.join().includes("field-sizing") && supports.apply(CSS, test)) as typeof CSS.supports;
        addEventListener("DOMContentLoaded", () => document.head.append(Object.assign(document.createElement("style"), { textContent: "textarea { field-sizing: fixed !important }" })));
      });
      await page.reload();
      await page.locator("[data-message-id]").first().waitFor();
    }
    await chat(page).evaluate(element => { element.scrollTop = -200; });
    await settled(page);
    const before = await chat(page).evaluate(element => element.scrollTop), words = Array.from({ length: 6 }, (_, index) => `Line ${index + 1}`).join("\n");
    assert.equal(await press(page, names.bigger).count(), 0, "one line needs no more room");
    await box(page).tap();
    await box(page).fill(words);
    const small = (await box(page).boundingBox())!.height;
    assert.ok(small >= 68 && small <= 149, `the box is ${small} px high`);
    await box(page).evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(3, 3));
    await press(page, names.bigger).tap();
    assert.equal(await focused(page), "box", "the keyboard stays open");
    assert.ok((await box(page).boundingBox())!.height > 500 && !await chat(page).isVisible());
    await page.keyboard.press("Escape");
    await chat(page).waitFor();
    assert.deepEqual(await box(page).evaluate((element: HTMLTextAreaElement) => [element.value, element.selectionStart, document.activeElement === element]), [words, 3, true]);
    await settled(page);
    near(await chat(page).evaluate(element => element.scrollTop), before, "the place in the chat");
    near((await box(page).boundingBox())!.height, small, "the height of the box");
    // Sending makes it small again and shows the message.
    await press(page, names.bigger).tap();
    await press(page, copy("en", "sendReply")).tap();
    await bubble(page, "Line 6").waitFor();
    assert.equal(await focused(page), "box");
    near(await chat(page).evaluate(element => element.scrollTop), 0, "at the sent message");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: Enter sends on a computer and makes a new line on a phone", async () => {
  const id = await makeIssue("Enter");
  await say(staff(), id, "Hello");
  const computer = await openChat("customer", id);
  try {
    const { page } = computer;
    await page.waitForFunction(() => document.activeElement?.tagName === "TEXTAREA");
    await page.keyboard.type("One");
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.type("two");
    assert.equal(await box(page).inputValue(), "One\ntwo");
    // A keyboard that is choosing a word says so in one of two ways.
    const sent = await box(page).evaluate(element => [{ isComposing: true }, { keyCode: 229 }].map(init => element.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init }))));
    assert.deepEqual(sent, [true, true], "the browser keeps that key");
    await page.keyboard.press("Enter");
    await bubble(page, "One").waitFor();
    assert.equal(await box(page).inputValue(), "");
    assert.deepEqual(computer.errors, []);
  } finally { await computer.context.close(); }
  const { context, page, errors } = await openChat("customer", id, phone);
  try {
    await box(page).tap();
    await page.keyboard.type("Three");
    await page.keyboard.press("Enter");
    await page.keyboard.type("four");
    assert.equal(await box(page).inputValue(), "Three\nfour");
    await page.keyboard.press("Control+Enter");
    await bubble(page, "Three").waitFor();
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: on a phone the keyboard opens only for writing", async () => {
  const id = await makeIssue("Focus");
  await say(staff(), id, "Is it on?");
  const { context, page, errors } = await openChat("customer", id, phone);
  try {
    await settled(page);
    assert.notEqual(await focused(page), "box", "not on opening");
    await bubble(page, "Is it on?").tap();
    await page.locator("[data-message-id]").getByRole("button", { name: /^Reply/ }).tap();
    assert.equal(await focused(page), "box", "after Reply");
    await press(page, copy("en", "threadRemoveQuote")).tap();
    assert.notEqual(await focused(page), "box", "not after a quote is taken away");
    await box(page).tap();
    await box(page).fill("Yes, it is");
    await press(page, copy("en", "sendReply")).tap();
    await bubble(page, "Yes, it is").waitFor();
    assert.equal(await focused(page), "box", "after sending the next words can follow");
    // A look at the newest message does not close the keyboard.
    for (let n = 1; n <= 20; n++) await say(staff(), id, `Message ${n}.`);
    await bubble(page, "Message 20.").waitFor();
    // The last message can still be sliding in, which ends at the end again.
    await page.waitForFunction(name => {
      if ([...document.querySelectorAll("button")].some(button => button.textContent === name || button.ariaLabel === name)) return true;
      document.querySelector('[data-slot="chat-scroll"]')!.scrollTop = -400;
      return false;
    }, chatCopy.en.newest, { polling: 200 });
    await press(page, chatCopy.en.newest).tap();
    await page.waitForFunction(() => document.querySelector('[data-slot="chat-scroll"]')!.scrollTop > -1);
    assert.equal(await focused(page), "box", "after going to the newest");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: details lie over the chat, Back closes them first, and the chat has not moved", async () => {
  const id = await makeIssue("Details");
  await talk(id, 1, 16);
  const { context, page, errors } = await openChat("customer", id, phone);
  try {
    await chat(page).evaluate(element => { element.scrollTop = -400; });
    await settled(page);
    const before = await chat(page).evaluate(element => element.scrollTop);
    const details = page.getByRole("dialog", { name: names.details });
    await press(page, names.details).tap();
    await details.waitFor();
    assert.equal(await focused(page), chatCopy.en.close);
    assert.match(page.url(), /section=details/);
    await expectAccessible(page, "issue details");
    await page.goBack();
    await details.waitFor({ state: "hidden" });
    assert.equal(await focused(page), names.details);
    near(await chat(page).evaluate(element => element.scrollTop), before, "the chat");
    await press(page, names.details).tap();
    await page.keyboard.press("Escape");
    await details.waitFor({ state: "hidden" });
    await bubble(page, "Message 16.").waitFor();
    assert.doesNotMatch(page.url(), /section/);
    // The way back to the list is one step, not two.
    await page.goBack();
    await page.locator("#customer-ticket-detail").waitFor({ state: "hidden" });
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

const unreadOf = async (id: Id<"tickets">) => (await convex.query(api.inbox.unread, { token: alice(), projectId: posProject })).find(item => item.ticketId === id);
const newLine = (page: Page) => page.locator('[data-slot="chat-new"]');
/** Where something stands in the chat, from 0 at its upper edge to 1 at its lower one. */
const height = (page: Page, on: Locator) => on.evaluate(element => {
  const edge = element.closest('[data-slot="chat-scroll"]')!.getBoundingClientRect();
  return (element.getBoundingClientRect().top - edge.top) / edge.height;
});
/** Where a found word stands. The count is written one drawing before the chat moves there. */
async function foundAt(page: Page, on: Locator) {
  const until = Date.now() + 5_000;
  for (;;) {
    const at = await height(page, on);
    if ((at > 0 && at < .9) || Date.now() > until) return at;
    await settled(page);
  }
}

test("customer: an issue opens at the first of its new messages, and they count as read once the last one was on the screen", async () => {
  const id = await makeIssue("News");
  await talk(id, 1, 26);
  // What the customer says makes everything before it old.
  await read(id);
  await say(alice(), id, "What about today?");
  const long = (name: string) => `${name}. ${"A few more words about the printer, so that this one is long. ".repeat(6)}`;
  for (const name of ["News one", "News two", "News three", "News four"]) await say(staff(), id, long(name));
  const first = await open(await browsers.get(), "customer", "en", undefined, phone);
  try {
    // From the list.
    const { page } = first;
    await page.goto(`${baseURL}/customer?project=POS`);
    await page.locator(`[data-ticket-row="${id}"] button[data-ticket-id]`).first().tap();
    await newLine(page).waitFor();
    await settled(page);
    const at = await height(page, newLine(page));
    assert.ok(at > .25 && at < .35, `the "New" line stands at ${at}`);
    await bubble(page, "What about today?").waitFor();
    assert.equal(await newLine(page).evaluate(line => (line.nextElementSibling as HTMLElement).innerText.includes("News one")), true);
    await page.waitForTimeout(500);
    assert.equal((await unreadOf(id))?.kind, "reply", "the last one was not on the screen yet");
    await press(page, names.newest).tap();
    await page.waitForFunction(() => document.querySelector('[data-slot="chat-scroll"]')!.scrollTop === 0);
    for (let tries = 0; await unreadOf(id); tries++) { assert.ok(tries < 50, "read"); await page.waitForTimeout(100); }
    assert.equal(await newLine(page).count(), 1, "the line stays while the chat is open");
    await page.getByRole("button", { name: copy("en", "detailBack", {}, "customer"), exact: true }).tap();
    await page.locator(`[data-ticket-row="${id}"] button[data-ticket-id]`).first().tap();
    await page.locator("[data-message-id]").first().waitFor();
    assert.equal(await newLine(page).count(), 0, "a second opening has nothing new");
    // Something that comes while another tab is in front stays unread.
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { value: "hidden", configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await say(staff(), id, "Said behind another tab");
    await bubble(page, "Said behind another tab").waitFor();
    await page.waitForTimeout(500);
    assert.ok(await unreadOf(id));
    assert.deepEqual(first.errors, []);
  } finally { await first.context.close(); }
  // From a link, further back than the first page.
  await read(id);
  for (let index = 1; index <= 14; index++) await say(staff(), id, `Later ${index}. It has a few more words, so it takes two lines on a phone.`);
  const { context, page, errors } = await openChat("customer", id, phone);
  try {
    await newLine(page).waitFor();
    await settled(page);
    const at = await height(page, newLine(page));
    assert.ok(at > .25 && at < .35, `the "New" line stands at ${at}`);
    assert.equal(await newLine(page).evaluate(line => (line.nextElementSibling as HTMLElement).innerText.includes("Later 1.")), true);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: a word is found in the first of 60 messages, also inside a Thai sentence, and the focus goes back to the button", async () => {
  const id = await makeIssue("Find");
  await say(alice(), id, `เครื่องพิมพ์ใบเสร็จที่เคาน์เตอร์หน้าร้านไม่ทำงาน ${"รายละเอียดเพิ่มเติม ".repeat(50)}ตรงมุมซ้ายล่าง`);
  await talk(id, 2, 59);
  await say(staff(), id, "Set it to 5 * (2 + 1) and see https://example.com/printer?a=1");
  for (const device of [phone, {}]) {
    const { context, page, errors } = await openChat("customer", id, device);
    const field = page.getByRole("textbox", { name: chatCopy.en.find }), status = page.locator("#customer-ticket-detail > nav").getByRole("status");
    const marks = page.locator("#customer-ticket-detail mark");
    try {
      if (device === phone) {
        await press(page, names.details).tap();
        await press(page, chatCopy.en.find).tap();
        await page.locator('[data-slot="chat-layer"]').waitFor({ state: "detached" });
      } else await press(page, chatCopy.en.find).click();
      assert.equal(await focused(page), chatCopy.en.find, "the cursor is in the field");
      assert.equal(await box(page).isVisible(), device !== phone, "on a phone the messages get the room");
      await field.fill("เคาน์เตอร์");
      await status.getByText(chatCopy.en.foundOf(1, "1"), { exact: true }).waitFor();
      assert.deepEqual(await marks.allInnerTexts(), ["เคาน์เตอร์"]);
      const at = await foundAt(page, marks.first());
      assert.ok(at > 0 && at < .9, `the word stands at ${at}`);
      assert.equal(await page.evaluate(() => { const { backgroundColor, textDecorationLine } = getComputedStyle(document.querySelector("mark")!); return `${backgroundColor} ${textDecorationLine}`; }), "rgba(0, 0, 0, 0) underline");
      // In the part of a long text that was folded.
      await field.fill("ตรงมุมซ้าย");
      await marks.filter({ hasText: "ตรงมุมซ้าย" }).waitFor();
      await settled(page);
      const deep = await foundAt(page, marks.first());
      assert.ok(deep > 0 && deep < .9, `the folded word stands at ${deep}`);
      await expectAccessible(page, "find");
      // Typed as it is, not as a pattern.
      for (const text of ["5 * (2", "(", "*", "a=1"]) {
        await field.fill(text);
        await status.getByText(chatCopy.en.foundOf(1, "1"), { exact: true }).waitFor();
        assert.deepEqual(await marks.allInnerTexts(), [text]);
      }
      await field.fill("not in here");
      await status.getByText(chatCopy.en.findNone, { exact: true }).waitFor();
      // The newest comes first, Enter goes back in time.
      await field.fill("message 1");
      await status.getByText(chatCopy.en.foundOf(1, "10"), { exact: true }).waitFor();
      const row = page.locator("[data-message-id]").filter({ has: page.locator("mark") });
      assert.equal(await row.count(), 10);
      await field.press("Enter");
      await status.getByText(chatCopy.en.foundOf(2, "10"), { exact: true }).waitFor();
      await field.press("Shift+Enter");
      await field.press("Shift+Enter");
      await status.getByText(chatCopy.en.foundOf(10, "10"), { exact: true }).waitFor();
      const oldest = await foundAt(page, bubble(page, "Message 10."));
      assert.ok(oldest > 0 && oldest < .9, `the oldest one stands at ${oldest}`);
      assert.equal(await focused(page), chatCopy.en.find);
      await field.press("Escape");
      await field.waitFor({ state: "detached" });
      assert.equal(await focused(page), device === phone ? names.details : chatCopy.en.find);
      assert.equal(await marks.count(), 0);
      assert.equal(await box(page).isVisible(), true);
      // The button for the newest message goes with a press, and the focus stays in the chat.
      await press(page, names.newest).press("Enter");
      await page.waitForFunction(() => document.activeElement?.matches('[data-slot="chat-scroll"]'));
      await page.waitForFunction(() => document.querySelector('[data-slot="chat-scroll"]')!.scrollTop === 0);
      // A new search begins at rest, not at what was found before.
      if (device === phone) await press(page, names.details).tap();
      await press(page, chatCopy.en.find).click();
      await field.waitFor();
      await settled(page);
      near(await chat(page).evaluate(element => element.scrollTop), 0, "nothing was looked for yet");
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
});

const photos = (count: number) => Array.from({ length: count }, (_, index) => new File([picture], `photo-${index + 1}.png`, { type: picture.type }));
/** A message with files, as the app saves it. */
const show = async (token: string, id: Id<"tickets">, body: string, files: File[]) => convex.mutation(api.conversations.send, {
  token, id, body, requestId: crypto.randomUUID(), ...(token === staff() ? { requestReply: false } : {}),
  expectedVersion: (await convex.query(api.tickets.getTicket, { token: staff(), id }))!.version, ...await stored(token, files),
});
const blocks = (page: Page) => page.locator('[data-message-id] [data-slot="pictures"]');
const scrolled = (page: Page) => chat(page).evaluate(element => element.scrollTop);
const photoWindow = (page: Page, name: string) => page.getByRole("dialog", { name, exact: true });

test("customer: photos stand in blocks that keep their height while they load, and each one has a name", async () => {
  const id = await makeIssue("Blocks"), names = chatCopy.en;
  for (const count of [1, 2, 3]) await show(alice(), id, count === 1 ? "" : `${count} photos`, photos(count));
  const { context, page, errors } = await open(await browsers.get(), "customer", "en", undefined, phone);
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  await context.route(url => url.pathname.startsWith("/m/"), async route => { await held; await route.continue(); });
  try {
    await page.goto(`${baseURL}/customer?project=POS&ticket=${id}`, { waitUntil: "commit" });
    await blocks(page).nth(2).waitFor();
    const sizes = () => blocks(page).evaluateAll(all => all.map(block => { const { width, height } = block.getBoundingClientRect(); return [Math.round(width), Math.round(height)]; }));
    const loaded = () => blocks(page).locator("img").evaluateAll(all => all.filter(image => (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth > 0).length);
    const before = await sizes();
    assert.equal(await loaded(), 0);
    assert.deepEqual(before, [[248, 186], [248, 123], [248, 166]]);
    release();
    await page.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>('[data-message-id] [data-slot="pictures"] img')].every(image => image.complete && image.naturalWidth > 0));
    assert.deepEqual(await sizes(), before);
    // A photo without words has no empty bubble.
    assert.equal(await page.locator("[data-message-id]").first().locator('[data-slot="bubble"]').count(), 0);

    // From four on it is one square. The last tile says how many more there are, a video shows its play sign.
    await show(staff(), id, "This is how it should look", [video, ...photos(4)]);
    await blocks(page).nth(3).waitFor();
    assert.deepEqual((await sizes())[3], [248, 248]);
    const tiles = await blocks(page).nth(3).getByRole("button").evaluateAll(all => all.map(button => button.getAttribute("aria-label")));
    assert.deepEqual(tiles, [names.file(true, 1, 5), names.file(false, 2, 5), names.file(false, 3, 5), `${names.file(false, 4, 5)}, ${names.more(1)}`]);
    assert.deepEqual(await blocks(page).first().getByRole("button").evaluateAll(all => all.map(button => button.getAttribute("aria-label"))), [names.file(false, 1, 1)]);
    // A day name that fades out after scrolling is too pale to scan halfway.
    await page.waitForFunction(() => !document.querySelector("[data-scrolling]") && [...document.querySelectorAll('[data-slot="chat-day"]')].every(day => ["0", "1"].includes(getComputedStyle(day).opacity)));
    await expectAccessible(page, "photos in the chat");
    assert.deepEqual(errors, []);
  } finally { release(); await context.close(); }
});

test("customer: a photo opens over the chat, Back closes it first, and the chat has not moved", async () => {
  const id = await makeIssue("Photo window"), names = chatCopy.en;
  await say(staff(), id, "Photos of the receipts would help.");
  await show(alice(), id, "Here they are", photos(4));
  for (let index = 1; index <= 12; index++) await say(alice(), id, `Word ${index}`);
  await read(id);
  for (const device of [phone, {}]) {
    const { context, page, errors } = await openChat("customer", id, device);
    try {
      const third = blocks(page).getByRole("button", { name: names.file(false, 3, 4), exact: true });
      await third.scrollIntoViewIfNeeded();
      await settled(page);
      const before = await scrolled(page), top = (await third.boundingBox())!.y, address = page.url();
      if (device === phone) await third.tap(); else await third.click();
      await photoWindow(page, names.file(false, 3, 4)).waitFor();
      assert.equal(await scrolled(page), before, "opening moves nothing");
      await expectAccessible(page, "photo window");
      // The keys work at once, and the arrows do for a finger.
      if (device === phone) await page.getByRole("button", { name: copy("en", "nextSlide"), exact: true }).tap(); else await page.keyboard.press("ArrowRight");
      await photoWindow(page, names.file(false, 4, 4)).waitFor();
      await page.goBack();
      await page.getByRole("dialog").waitFor({ state: "detached" });
      assert.equal(page.url(), address);
      assert.equal(await scrolled(page), before, "closing moves nothing");
      assert.equal((await third.boundingBox())!.y, top);
      await page.waitForFunction(label => document.activeElement?.getAttribute("aria-label") === label, names.file(false, 3, 4));

      // The button in the bar starts at the first one. Escape closes too, and the issue stays open.
      await press(page, names.photos).click();
      await photoWindow(page, names.file(false, 1, 4)).waitFor();
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "detached" });
      assert.equal(page.url(), address);
      assert.equal(await scrolled(page), before);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
});

test("customer: a note on a photo that is not sent yet arrives on that photo, also when another one was put first", async () => {
  const id = await makeIssue("Unsent note");
  await show(alice(), id, "This one is there already", photos(1));
  await read(id);
  const { context, page, errors } = await openChat("customer", id, phone);
  try {
    await context.unroute(isUpload);
    const input = page.locator('[data-slot="ticket-reply-files"]');
    await files(page, "till.png", input);
    await files(page, "paper.png", input);
    const tray = page.locator('[data-slot="photo-tray"]');
    await tray.getByRole("button", { name: copy("en", "openMedia", { name: "paper.png" }), exact: true }).tap();
    const photo = page.getByRole("dialog", { name: "paper.png", exact: true });
    await photo.getByRole("button", { name: copy("en", "addPin"), exact: true }).tap();
    await photo.locator("img[data-pin-surface]").tap({ position: { x: 60, y: 60 } });
    await photo.getByRole("textbox").fill("The paper is torn here");
    await photo.getByRole("button", { name: copy("en", "savePin"), exact: true }).tap();
    await photo.getByRole("button", { name: copy("en", "placementDone"), exact: true }).tap();
    await photo.getByRole("button", { name: mediaUxCopy("en").makeFirst, exact: true }).tap();
    await expectAccessible(page, "a photo before it is sent");
    // Back asks about words that are not saved.
    await photo.getByRole("button", { name: copy("en", "addPin"), exact: true }).tap();
    await photo.locator("img[data-pin-surface]").tap({ position: { x: 120, y: 120 } });
    await photo.getByRole("textbox").fill("Not this");
    await page.goBack();
    await answer(page, copy("en", "discardChanges"), "confirm");
    await photo.waitFor({ state: "detached" });
    // Else it closes the photo at once. Either way it is one step, and the issue stays.
    for (const again of [1, 2]) {
      await tray.getByRole("button", { name: copy("en", "openMedia", { name: "paper.png" }), exact: true }).tap();
      await photo.waitFor();
      assert.equal(await page.evaluate(() => history.state.workspaceLayer), "draftPhoto", `time ${again}`);
      await page.goBack();
      await photo.waitFor({ state: "detached" });
      await page.waitForTimeout(300);
      assert.deepEqual(await page.evaluate(() => [history.state.workspaceLayer ?? null, history.state.__TSR_index]), [null, 0], `time ${again}`);
    }
    assert.match(page.url(), new RegExp(`ticket=${id}$`));
    assert.deepEqual(await draftFiles(page), ["paper.png", "till.png"]);
    await tray.getByText(mediaUxCopy("en").noteCount(1), { exact: true }).waitFor();
    await expectAccessible(page, "photos in the reply box");
    await page.locator("form button[type=submit]").tap();
    await page.getByRole("img", { name: chatCopy.en.sent, exact: true }).waitFor({ timeout: 20_000 });
    const saved = (await convex.query(api.tickets.getTicket, { token: alice(), id }))!;
    assert.deepEqual(saved.annotations?.map(note => [note.text, note.mediaIndex, note.label]), [["The paper is torn here", 1, 1]]);
    assert.equal(saved.media.length, 3);
    const marked = blocks(page).last().getByRole("button", { name: `${chatCopy.en.file(false, 1, 2)}, ${chatCopy.en.notes(1)}`, exact: true });
    await marked.waitFor();
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: a note that is not saved holds the photo open, and a question about the photo goes to the reply box", async () => {
  const id = await makeIssue("Photo note"), names = chatCopy.en;
  await show(alice(), id, "Look here", photos(2));
  const { context, page, errors } = await openChat("customer", id, phone);
  try {
    const first = blocks(page).getByRole("button").first();
    await first.tap();
    const photo = photoWindow(page, names.file(false, 1, 2));
    await photo.getByRole("button", { name: copy("en", "addPin"), exact: true }).tap();
    await photo.locator("img[data-pin-surface]").tap({ position: { x: 60, y: 60 } });
    await photo.getByRole("textbox").fill("The total is wrong");
    await page.goBack();
    await answer(page, copy("en", "discardChanges"), "cancel");
    assert.equal(await photo.getByRole("textbox").inputValue(), "The total is wrong");
    await photo.getByRole("button", { name: copy("en", "savePin"), exact: true }).tap();
    await photo.getByRole("textbox").waitFor({ state: "detached" });
    await photo.getByRole("button", { name: copy("en", "placementDone"), exact: true }).tap();
    await photo.getByRole("button", { name: /The total is wrong/ }).first().waitFor();
    // Saved, so nothing is asked now.
    await page.goBack();
    await photo.waitFor({ state: "detached" });
    await blocks(page).getByRole("button", { name: `${names.file(false, 1, 2)}, ${names.notes(1)}`, exact: true }).tap();
    await photo.getByRole("button", { name: copy("en", "threadQuotePhoto"), exact: true }).tap();
    await photo.waitFor({ state: "detached" });
    assert.equal(await box(page).evaluate(element => element === document.activeElement), true, "the cursor is in the reply box");
    // The box says what the words are about, with the photo itself.
    const about = page.getByText(copy("en", "threadAboutPhoto"), { exact: true });
    await about.waitFor();
    await box(page).fill("This one is the receipt");
    await page.getByRole("button", { name: copy("en", "sendReply"), exact: true }).tap();
    const quoted = page.locator("[data-message-id]").filter({ hasText: "This one is the receipt" }).getByRole("button", { name: copy("en", "threadAboutPhoto") });
    await quoted.waitFor();
    assert.equal(await quoted.locator("img").count(), 1, "the message shows the photo it is about");
    await quoted.tap();
    await photo.waitFor();
    await page.goBack();
    await photo.waitFor({ state: "detached" });

    // A message that is quoted already stays quoted, also while the team waits for an answer.
    await askFor(id, "Which receipt is it?");
    await bubble(page, "Which receipt is it?").waitFor();
    await bubble(page, "This one is the receipt").getByText("This one is the receipt").tap();
    await page.locator("[data-message-id]").filter({ hasText: "This one is the receipt" }).getByRole("button", { name: /^Reply to/ }).tap();
    const form = page.locator("#customer-ticket-detail form");
    await form.getByText(/This one is the receipt/).waitFor();
    await blocks(page).getByRole("button", { name: `${names.file(false, 1, 2)}, ${names.notes(1)}`, exact: true }).tap();
    await photo.getByRole("button", { name: copy("en", "threadQuotePhoto"), exact: true }).tap();
    await form.getByText(copy("en", "threadAboutPhoto"), { exact: true }).waitFor();
    assert.equal(await form.getByText(/This one is the receipt/).count(), 1);

    // The details list the notes. One tap there opens its photo, and Back is then the chat.
    const details = await openDetails(page);
    await details.getByText(copy("en", "commentsOnMedia"), { exact: true }).tap();
    await details.getByRole("button", { name: /The total is wrong/ }).first().tap();
    await photo.locator("[data-note-details]").waitFor();
    await page.goBack();
    await page.getByRole("dialog").waitFor({ state: "detached" });
    assert.match(page.url(), new RegExp(`ticket=${id}$`));
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});
