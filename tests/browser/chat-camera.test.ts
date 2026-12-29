// The camera in the chat of a customer's phone, with the false camera of Chromium.
import assert from "node:assert/strict";
import { after } from "node:test";
import type { Page } from "playwright";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { chatCopy } from "../../src/features/tickets/chat/chat-copy";
import { cameraCopy } from "../../src/lib/camera-copy";
import { mediaUxCopy } from "../../src/lib/media-ux-copy";
import { expectAccessible } from "./a11y";
import { baseURL, convex, copy, open, picture, seed, stats, stored, suiteBrowser, workflowTest as test } from "./harness";

const browsers = suiteBrowser(), words = cameraCopy.en;
const made: Id<"tickets">[] = [];
after(async () => {
  await browsers.close();
  for (const id of made) {
    const ticket = await convex.query(api.tickets.getTicket, { token: staff, id });
    if (ticket && ticket.archivedAt === undefined) await convex.mutation(api.tickets.archiveTicket, { token: staff, id, expectedVersion: ticket.version });
  }
});
const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const [staff, alice] = seed.sessions, projectId = seed.projects.find(project => project.key === "POS")!.id;
const photos = (count: number) => Array.from({ length: count }, (_, index) => new File([picture], `photo-${index + 1}.png`, { type: picture.type }));

async function issue(name: string, files = 0) {
  const media = files ? await stored(alice, photos(files)) : { media: [] };
  const id = await convex.mutation(api.tickets.createTicket, { token: alice, projectId, requestId: crypto.randomUUID(), title: `${name} ${crypto.randomUUID().slice(0, 8)}`, description: "The printer stops after the second copy.", ...media, annotations: [] }) as Id<"tickets">;
  made.push(id);
  await convex.mutation(api.conversations.send, { token: staff, id, body: "Please take a photo of the paper roll.", requestId: crypto.randomUUID(), requestReply: false });
  return id;
}
async function chat(id: Id<"tickets">, device: Parameters<typeof open>[4] = phone, configure?: Parameters<typeof open>[3]) {
  const opened = await open(await browsers.get(), "customer", "en", configure, device), { page } = opened;
  await page.goto(`${baseURL}/customer?project=POS&ticket=${id}`);
  await page.locator("[data-message-id]").first().waitFor();
  return { ...opened, camera: page.locator('[data-slot="camera"]'), box: page.locator("#customer-ticket-detail form textarea"), button: page.locator("[data-camera-button]"), draft: page.locator("#customer-ticket-detail form [data-attachment-row]") };
}
const ready = (page: Page) => page.locator('[data-slot="shutter"]:not([aria-disabled])').waitFor();
const running = async (page: Page) => { const { streams, stops } = await stats(page); return streams.length - stops.length; };
async function shoot(page: Page, from: number, to: number) {
  for (let count = from; count <= to; count++) {
    await page.locator('[data-slot="shutter"]').tap();
    await page.getByRole("button", { name: words.use(count), exact: true }).waitFor();
  }
}

test("customer: three photos take three taps, and the chat can be read and answered while the camera is open", async () => {
  const id = await issue("Camera");
  const { context, page, camera, box, button, draft, errors } = await chat(id);
  try {
    await button.tap();
    await ready(page);
    assert.equal(await camera.getAttribute("role"), "dialog");
    await camera.getByText("Please take a photo of the paper roll.", { exact: true }).waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute("data-camera-close")), true);
    const covered = (await camera.boundingBox())!;
    assert.deepEqual([covered.x, covered.y, covered.width, covered.height], [0, 0, 390, 844], "it covers the whole issue");
    assert.equal(await box.evaluate(element => Boolean(element.closest("[inert]"))), true, "nothing under it takes the focus");
    await expectAccessible(page, "camera in the chat");
    await shoot(page, 1, 3);
    await page.evaluate(() => Object.assign(window, { firstVideo: document.querySelector("video") }));
    const sameVideo = () => page.evaluate(() => document.querySelector("video") === (window as unknown as { firstVideo: Element }).firstVideo && (document.querySelector("video") as HTMLVideoElement).readyState > 2);

    // Small: the messages have the room below, and the picture never stopped.
    await camera.getByRole("button", { name: words.readChat, exact: true }).press("Enter");
    await camera.and(page.getByRole("group")).waitFor();
    await page.waitForFunction(() => document.activeElement?.hasAttribute("data-camera-close"));
    const small = (await camera.boundingBox())!;
    assert.ok(small.height >= 190 && small.height <= 300, `small camera ${small.height}`);
    assert.equal(await box.evaluate(element => Boolean(element.closest("[inert]"))), false);
    assert.equal(await sameVideo(), true);
    await expectAccessible(page, "small camera");
    await camera.getByRole("button", { name: words.bigger, exact: true }).tap();
    await camera.and(page.getByRole("dialog")).waitFor();
    await camera.getByRole("button", { name: words.readChat, exact: true }).tap();
    assert.deepEqual([await sameVideo(), (await stats(page)).streams.length], [true, 1], "the camera was asked for once");

    // A photo of the reply opens over everything: the camera rests, and nobody reads what comes in behind it.
    const unread = async () => (await convex.query(api.inbox.unread, { token: alice, projectId })).some(item => item.ticketId === id);
    for (let tries = 0; await unread() && tries < 50; tries++) await page.waitForTimeout(100);
    await draft.first().getByRole("button").first().tap();
    const large = page.getByRole("dialog");
    await large.waitFor();
    for (let tries = 0; await running(page) && tries < 50; tries++) await page.waitForTimeout(100);
    assert.equal(await running(page), 0);
    await convex.mutation(api.conversations.send, { token: staff, id, body: "Said behind the photo", requestId: crypto.randomUUID(), requestReply: false });
    await page.locator("[data-message-id]").filter({ hasText: "Said behind the photo" }).waitFor({ state: "attached" });
    await page.waitForTimeout(1_500);
    assert.equal(await unread(), true);
    await page.goBack();
    await large.waitFor({ state: "detached" });
    await ready(page);
    for (let tries = 0; await unread() && tries < 50; tries++) await page.waitForTimeout(100);
    assert.equal(await unread(), false);
    await page.evaluate(() => Object.assign(window, { firstVideo: document.querySelector("video") }));
    const asked = (await stats(page)).streams.length;

    // Writing gives its room to the keyboard. The camera is off, one line says so, and it starts again after the words.
    await box.tap();
    await camera.getByText(`${words.paused} · ${words.photos(3)}`, { exact: true }).waitFor();
    assert.deepEqual([await running(page), (await camera.boundingBox())!.height < 60], [0, true]);
    await box.fill("It looks like this");
    await box.evaluate(element => (element as HTMLElement).blur());
    await ready(page);
    assert.equal((await stats(page)).streams.length, asked + 1);
    // Open does the same with one tap.
    await box.tap();
    await camera.getByRole("button", { name: words.open, exact: true }).tap();
    await ready(page);
    await camera.getByRole("button", { name: words.use(3), exact: true }).tap();
    await camera.waitFor({ state: "detached" });
    await page.waitForFunction(() => document.activeElement?.matches("#customer-ticket-detail form button[type=submit]"));
    assert.deepEqual([await running(page), await draft.count(), await box.inputValue()], [0, 3, "It looks like this"]);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: Back, another issue and a hidden page stop the camera, and no photo is lost", async () => {
  const [first, second] = [await issue("Camera one"), await issue("Camera two")];
  const { context, page, camera, button, draft, errors } = await chat(first);
  try {
    // Without photos Back closes the camera at once, and the focus returns to its button.
    await button.tap();
    await ready(page);
    const address = page.url();
    await page.goBack();
    await camera.waitFor({ state: "detached" });
    await page.waitForURL(address);
    assert.equal(await running(page), 0);
    await page.waitForFunction(() => document.activeElement?.hasAttribute("data-camera-button"));

    // The photos taken stay in the reply, and are ready to go. A link opened this issue, so there is no list behind it.
    await button.tap();
    await ready(page);
    await shoot(page, 1, 1);
    await page.goBack();
    await camera.waitFor({ state: "detached" });
    await page.waitForFunction(() => document.activeElement?.matches("form button[type=submit]"));
    // The code that shows the photos of a reply is fetched with the first of them.
    await draft.first().waitFor();
    assert.deepEqual([page.url(), await draft.count(), await running(page)], [address, 1, 0]);

    // Close asks about them, with the focus on Keep.
    await button.tap();
    await ready(page);
    await shoot(page, 1, 1);
    await camera.getByRole("button", { name: copy("en", "closeDialog"), exact: true }).tap();
    await camera.getByRole("group", { name: words.keep(1) }).waitFor();
    await page.waitForFunction(label => document.activeElement?.textContent === label, words.keepThem);
    await camera.getByRole("button", { name: words.keepThem, exact: true }).tap();
    await camera.waitFor({ state: "detached" });
    assert.deepEqual([await draft.count(), await running(page)], [2, 0]);

    // Delete removes only what was taken this time.
    await button.tap();
    await ready(page);
    await shoot(page, 1, 1);
    await camera.getByRole("button", { name: copy("en", "closeDialog"), exact: true }).tap();
    await camera.getByRole("button", { name: words.remove, exact: true }).tap();
    await camera.waitFor({ state: "detached" });
    assert.equal(await draft.count(), 2);

    // A page out of sight has no camera. Back soon, it starts by itself.
    await button.tap();
    await ready(page);
    const hide = (hidden: boolean) => page.evaluate(hidden => {
      Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
      document.dispatchEvent(new Event("visibilitychange"));
    }, hidden);
    await hide(true);
    assert.equal(await running(page), 0);
    await hide(false);
    await ready(page);
    await shoot(page, 1, 1);
    // To another issue, past the small camera. Its step in the history is gone, so Back is the list.
    await camera.getByRole("button", { name: words.readChat, exact: true }).tap();
    await page.getByRole("button", { name: copy("en", "back"), exact: true }).first().tap();
    await page.locator(`button[data-ticket-id="${second}"]`).tap();
    await page.locator("[data-message-id]").first().waitFor();
    assert.deepEqual([await camera.count(), await running(page), await draft.count()], [0, 0, 0]);
    await page.getByRole("button", { name: copy("en", "back"), exact: true }).first().tap();
    await page.locator(`button[data-ticket-id="${first}"]`).tap();
    await draft.nth(2).waitFor();
    assert.equal(await draft.count(), 3);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: a question asked after the photo was taken does not take it as its answer", async () => {
  const id = await issue("Asked later");
  const { context, page, camera, button, draft, errors } = await chat(id);
  try {
    const send = page.getByRole("button", { name: copy("en", "sendReply"), exact: true });
    await button.tap();
    await ready(page);
    // Nothing of the page behind the camera takes the focus, its first link included.
    assert.equal(await page.locator("main > a").first().evaluate(link => (link as HTMLElement).inert), true);
    await shoot(page, 1, 1);
    const { version } = (await convex.query(api.tickets.getTicket, { token: staff, id }))!;
    await convex.mutation(api.conversations.send, { token: staff, id, body: "Which printer is it?", requestId: crypto.randomUUID(), requestReply: true, expectedVersion: version });
    await camera.getByText("Which printer is it?", { exact: true }).waitFor();
    await camera.getByRole("button", { name: words.use(1), exact: true }).tap();
    await camera.waitFor({ state: "detached" });
    await draft.first().waitFor();
    assert.equal(await page.locator("main > a").first().evaluate(link => (link as HTMLElement).inert), false);
    // The customer says that it is the answer.
    await page.getByRole("button", { name: copy("en", "threadAnswerQuestion"), exact: true }).waitFor();
    assert.equal(await send.isDisabled(), true);
    await page.getByRole("button", { name: copy("en", "threadAnswerQuestion"), exact: true }).tap();
    await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>("#customer-ticket-detail form button[type=submit]")!.disabled);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: on a tablet another issue takes the place of the camera, and Back is the list", async () => {
  const [first, second] = [await issue("Beside one"), await issue("Beside two")];
  const { context, page, camera, button, errors } = await chat(first, { viewport: { width: 1180, height: 820 }, hasTouch: true, isMobile: true });
  try {
    await page.goto(`${baseURL}/customer?project=POS`);
    await page.locator(`button[data-ticket-id="${first}"]`).tap();
    await button.tap();
    await ready(page);
    await page.locator(`button[data-ticket-id="${second}"]`).tap();
    await page.waitForURL(url => url.searchParams.get("ticket") === second);
    await camera.waitFor({ state: "detached" });
    assert.equal(await running(page), 0);
    await page.goBack();
    await page.waitForURL(url => !url.searchParams.has("ticket"));
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: with the camera blocked, the phone's own camera adds a photo; a full issue opens no camera; a computer has no camera button", async () => {
  const id = await issue("Camera blocked");
  const blocked = await chat(id, phone, async context => { await context.addInitScript(() => { navigator.mediaDevices.getUserMedia = async () => { throw new DOMException("no", "NotAllowedError"); }; }); });
  try {
    // The harness counts what the page asks for, so the refusal is set last.
    await blocked.page.evaluate(() => { navigator.mediaDevices.getUserMedia = async () => { throw new DOMException("no", "NotAllowedError"); }; });
    await blocked.button.tap();
    await blocked.camera.getByRole("alert").getByRole("heading").waitFor();
    const chooser = blocked.page.waitForEvent("filechooser");
    await blocked.camera.getByRole("button", { name: words.phone, exact: true }).tap();
    await (await chooser).setFiles({ name: "IMG_1.png", mimeType: "image/png", buffer: Buffer.from(await picture.arrayBuffer()) });
    await blocked.camera.waitFor({ state: "detached" });
    await blocked.draft.waitFor();
    assert.deepEqual(blocked.errors, []);
  } finally { await blocked.context.close(); }

  const full = await chat(await issue("Camera full", 10));
  try {
    await full.button.tap();
    await full.page.locator('[data-slot="files-note"]').getByText(copy("en", "imageLimit"), { exact: true }).waitFor();
    assert.deepEqual([await full.camera.count(), (await stats(full.page)).streams.length], [0, 0]);
  } finally { await full.context.close(); }

  const computer = await chat(id, {});
  try {
    assert.equal(await computer.button.count(), 0);
  } finally { await computer.context.close(); }
});

test("customer: after Android closed the page while its camera was open, one line says so once, and the words are there", async () => {
  const id = await issue("Camera reload"), line = mediaUxCopy("en").phoneClosedPage;
  const { context, page, box, button, errors } = await chat(id, phone, async context => { await context.addInitScript(() => { Object.defineProperty(navigator, "mediaDevices", { value: undefined }); }); });
  try {
    await box.fill("Here is the roll");
    await box.evaluate(element => (element as HTMLElement).blur());
    // A browser without a camera function opens the phone's own camera straight away.
    let chooser = page.waitForEvent("filechooser");
    await button.tap();
    await chooser;
    await page.reload();
    await page.getByText(line, { exact: true }).waitFor();
    assert.equal(await box.inputValue(), "Here is the roll");
    await page.reload();
    await box.waitFor();
    await page.waitForTimeout(300);
    assert.equal(await page.getByText(line, { exact: true }).count(), 0, "once");
    // Closing the phone's camera without a photo is no loss.
    chooser = page.waitForEvent("filechooser");
    await button.tap();
    await chooser;
    await page.locator('[data-slot="phone-camera"]').dispatchEvent("cancel");
    await page.reload();
    await box.waitFor();
    await page.waitForTimeout(300);
    assert.equal(await page.getByText(line, { exact: true }).count(), 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: while writing on a phone one button stands for both ways to add a photo", async () => {
  const { context, page, box, button, errors } = await chat(await issue("Camera plus"));
  try {
    const add = page.getByRole("button", { name: chatCopy.en.addPhoto, exact: true }), choose = page.getByRole("button", { name: copy("en", "threadAddMedia"), exact: true });
    await button.waitFor();
    assert.equal(await add.count(), 0);
    const width = (await box.boundingBox())!.width;
    await box.tap();
    await add.waitFor();
    assert.deepEqual([await button.count(), await choose.count()], [0, 0]);
    assert.ok((await box.boundingBox())!.width > width + 30, "the words have more room");
    await add.tap();
    await choose.waitFor();
    assert.equal(await box.evaluate(element => element === document.activeElement), true, "the keyboard stays open");
    await button.tap();
    await ready(page);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});
