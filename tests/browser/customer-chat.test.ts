// The chat of one issue: its two sides, and what can be done with a message by finger, mouse and keyboard.
import assert from "node:assert/strict";
import { after } from "node:test";
import type { Locator, Page } from "playwright";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { chatCopy } from "../../src/features/tickets/chat/chat-copy";
import { expectAccessible } from "./a11y";
import { baseURL, convex, copy, open, seed, suiteBrowser, workflowTest as test } from "./harness";
import { formatBoxes, filledBoxes } from "./plain-app";
import { touchBoxes } from "./touch";

const browsers = suiteBrowser();
after(() => browsers.close());
const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const posProject = seed.projects.find(project => project.key === "POS")!.id;
const staff = () => seed.sessions[0], alice = () => seed.sessions[1];

async function makeIssue(name: string) {
  return await convex.mutation(api.tickets.createTicket, { token: alice(), projectId: posProject, requestId: crypto.randomUUID(), title: `${name} ${crypto.randomUUID().slice(0, 8)}`, description: `${name}: the printer stops after the second copy.`, media: [], annotations: [] }) as Id<"tickets">;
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
