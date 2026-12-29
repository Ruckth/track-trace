// The new issue form in the browser history, and sending when the connection or an upload fails.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after } from "node:test";
import type { BrowserContext, Locator, Page } from "playwright";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { answer, baseURL, chooseProject, convex, copy, draftFiles, editPicture, files, holdAnswer, isUpload, open as openWith, picture, seed, stats, suiteBrowser, workflowTest as test } from "./harness";
import { expectAccessible } from "./a11y";
import { chatCopy } from "../../src/features/tickets/chat/chat-copy";
import { mediaUxCopy } from "../../src/lib/media-ux-copy";

const browsers = suiteBrowser();
after(() => browsers.close());
const place = (page: Page) => page.evaluate(() => (history.state as { __TSR_index: number }).__TSR_index);
async function tapMiddle(surface: Locator) {
  const box = (await surface.boundingBox())!;
  await surface.tap({ position: { x: box.width / 2, y: box.height / 2 } });
}
const posProject = seed.projects.find(project => project.key === "POS")!.id;
const sentTimes = async (token: string, title: string) =>
  (await convex.query(api.tickets.searchTickets, { token, projectId: posProject, search: title, lifecycle: "active" })).matches.filter(item => item.title === title).length;

for (const role of ["customer", "staff"] as const) test(`${role}: Back closes the new issue form with its draft, and no other way of closing leaves a stray step`, async () => {
  const { context, page, title, token, errors } = await openWith(await browsers.get(), role);
  try {
    const dialog = page.getByRole("dialog", { name: copy("en", "newTicket", {}, role), exact: true });
    const reopen = page.getByRole("button", { name: copy("en", "resumeTicket", {}, role), exact: true });
    const close = dialog.getByRole("button", { name: copy("en", "closeDialog"), exact: true });
    const name = `Back ${role} ${crypto.randomUUID()}`;
    const start = await place(page) - 1;
    await title.fill(name);
    await page.goBack();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(new URL(page.url()).pathname, `/${role}`);
    assert.equal(await place(page), start);
    // Forward shows the kept draft again, and its own button steps back.
    await page.goForward();
    assert.equal(await title.inputValue(), name);
    await close.click();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await place(page), start);
    await reopen.click();
    await title.waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await place(page), start);
    // After sending, the Ticket stands where the form was: one Back returns to the list.
    await reopen.click();
    await dialog.getByRole("button", { name: copy("en", "submitTicket", {}, role), exact: true }).click();
    await page.waitForURL(url => url.searchParams.has("ticket"));
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await place(page), start + 1);
    assert.equal(await sentTimes(token, name), 1);
    await page.goBack();
    await page.waitForURL(url => !url.searchParams.has("ticket"));
    assert.equal(await dialog.count(), 0);
    // A reload drops the draft and shows the list, also from the form.
    page.on("dialog", prompt => void prompt.accept());
    await page.getByRole("button", { name: copy("en", "newTicket", {}, role), exact: true }).first().click();
    await title.fill("Dropped by reload");
    await page.reload();
    const create = page.getByRole("button", { name: copy("en", "newTicket", {}, role), exact: true }).first();
    await create.waitFor({ timeout: 30_000 });
    assert.equal(await dialog.count(), 0);
    await create.click();
    assert.equal(await title.inputValue(), "");
    await page.goBack();
    await dialog.waitFor({ state: "hidden" });
    assert.equal(new URL(page.url()).pathname, `/${role}`);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: Back closes an open photo, with its own question, before it closes the form", async () => {
  const { context, page, title, errors } = await openWith(await browsers.get(), "customer", "en", undefined, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  try {
    await title.fill("Photo on top");
    await files(page, "receipt.png");
    await editPicture(page, "receipt.png");
    const editor = page.getByRole("dialog", { name: copy("en", "editDraftImage"), exact: true });
    // Back asks from the moment the mark shows, however soon it comes.
    await page.evaluate(() => {
      const seen = new MutationObserver(() => {
        if (!document.querySelector("[role=dialog] [role=application] ellipse")) return;
        seen.disconnect();
        window.history.back();
      });
      seen.observe(document.body, { childList: true, subtree: true });
    });
    await tapMiddle(editor.locator('[role="application"]'));
    await answer(page, copy("en", "discardImageTitle"), "cancel");
    assert.equal(await editor.locator("ellipse").count() > 0, true);
    await page.goBack();
    await answer(page, copy("en", "discardImageTitle"), "confirm");
    await editor.waitFor({ state: "hidden" });
    const photo = page.getByRole("dialog", { name: "receipt.png", exact: true });
    await photo.getByRole("button", { name: copy("en", "addPin"), exact: true }).tap();
    await tapMiddle(photo.locator("img[data-pin-surface]"));
    const note = photo.getByRole("textbox", { name: copy("en", "describeIssue") });
    await note.fill("Unsaved note");
    await page.goBack();
    await answer(page, copy("en", "discardNoteTitle"), "cancel");
    assert.equal(await note.inputValue(), "Unsaved note");
    await page.goBack();
    await answer(page, copy("en", "discardNoteTitle"), "confirm");
    await photo.waitFor({ state: "hidden" });
    assert.equal(await title.inputValue(), "Photo on top");
    // With nothing on top, Back closes the form as usual.
    await page.goBack();
    await title.waitFor({ state: "hidden" });
    assert.equal(new URL(page.url()).pathname, "/customer");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: a send without an answer says why, lets the form close and arrives once", async () => {
  const hold = holdAnswer("tickets:createTicket");
  const { context, page, title, token, errors } = await openWith(await browsers.get(), "customer", "en", hold.configure);
  try {
    const dialog = page.getByRole("dialog", { name: copy("en", "newTicket", {}, "customer"), exact: true });
    const close = dialog.getByRole("button", { name: copy("en", "closeDialog"), exact: true });
    const name = `Offline ${crypto.randomUUID()}`;
    await title.fill(name);
    await dialog.getByRole("button", { name: copy("en", "submitTicket", {}, "customer"), exact: true }).click();
    await dialog.getByRole("status").getByText(copy("en", "savingTicket", {}, "customer"), { exact: true }).waitFor();
    // Beside the list on a computer the form can close at any time. It goes on sending.
    assert.equal(await close.isDisabled(), false);
    await dialog.getByRole("status").getByText(copy("en", "sendSlow"), { exact: true }).waitFor({ timeout: 12_000 });
    await context.setOffline(true);
    await dialog.getByRole("status").getByText(copy("en", "sendOffline"), { exact: true }).waitFor();
    assert.equal(await dialog.getByRole("button", { name: copy("en", "discardDraft"), exact: true }).isDisabled(), true);
    await close.click();
    await dialog.waitFor({ state: "hidden" });
    // The list keeps the draft and says what happens to it.
    const strip = page.getByRole("status").filter({ hasText: name });
    await strip.getByText(copy("en", "sendOffline"), { exact: true }).waitFor();
    await strip.getByRole("button", { name: copy("en", "draftContinue"), exact: true }).click();
    assert.equal(await title.inputValue(), name);
    assert.equal(await title.isDisabled(), true);
    await page.goBack();
    await dialog.waitFor({ state: "hidden" });
    await context.setOffline(false);
    hold.release();
    await page.getByText(copy("en", "ticketSubmitted", {}, "customer"), { exact: true }).waitFor();
    await strip.waitFor({ state: "hidden" });
    assert.equal(new URL(page.url()).searchParams.has("ticket"), false, "whoever closed the form stays where they are");
    assert.equal(new Set(hold.requests).size, 1);
    assert.equal(await sentTimes(token, name), 1);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: an issue that arrives after the Project changed opens in its own Project", async () => {
  const hold = holdAnswer("tickets:createTicket");
  const { context, page, title, errors } = await openWith(await browsers.get(), "customer", "en", hold.configure);
  try {
    const dialog = page.getByRole("dialog", { name: copy("en", "newTicket", {}, "customer"), exact: true });
    const name = `Other Project ${crypto.randomUUID()}`;
    await title.fill(name);
    await dialog.getByRole("button", { name: copy("en", "submitTicket", {}, "customer"), exact: true }).click();
    await dialog.getByRole("status").getByText(copy("en", "sendSlow"), { exact: true }).waitFor({ timeout: 12_000 });
    await page.goBack();
    await dialog.waitFor({ state: "hidden" });
    await chooseProject(page, "APP");
    await page.waitForURL(url => url.searchParams.get("project") === "APP");
    await page.getByRole("status").filter({ hasText: name }).getByRole("button", { name: copy("en", "draftContinue"), exact: true }).click();
    await title.waitFor();
    hold.release();
    await page.waitForURL(url => url.searchParams.get("project") === "POS" && url.searchParams.has("ticket"));
    await page.getByRole("heading", { name, exact: true }).waitFor();
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: words leave the box at once and say in the chat what they wait for", async () => {
  const hold = holdAnswer("conversations:send");
  const { context, page, errors } = await openWith(await browsers.get(), "customer", "en", hold.configure);
  try {
    const { box, detail, send } = await openIssue(page, "Reply");
    await box.fill("It still prints twice");
    const message = detail.locator("[data-message-id]").filter({ hasText: "It still prints twice" });
    await send.click();
    await message.waitFor();
    assert.equal(await box.inputValue(), "");
    // The box is free: the next words can be written while the first are on their way.
    await box.fill("And the drawer");
    await message.getByText(chatCopy.en.sending, { exact: true }).waitFor();
    await context.setOffline(true);
    await message.getByText(chatCopy.en.waitingForConnection, { exact: true }).waitFor();
    await detail.getByRole("status").getByText(chatCopy.en.noConnection, { exact: true }).waitFor();
    assert.deepEqual([await message.count(), await box.inputValue()], [1, "And the drawer"]);
    await context.setOffline(false);
    hold.release();
    await message.getByRole("img", { name: chatCopy.en.sent, exact: true }).waitFor();
    await detail.getByText(chatCopy.en.noConnection, { exact: true }).waitFor({ state: "hidden" });
    assert.deepEqual([await message.count(), await box.inputValue()], [1, "And the drawer"]);
    assert.equal(new Set(hold.requests).size, 1);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: words the server refuses stay in the chat with the reason, and go or leave when the customer says so", async () => {
  let refuse = true;
  const { context, page, errors } = await openWith(await browsers.get(), "customer", "en", context => context.routeWebSocket(url => url.pathname.endsWith("/sync"), socket => {
    const server = socket.connectToServer();
    socket.onMessage(raw => {
      const message = JSON.parse(String(raw));
      if (!refuse || message.type !== "Mutation" || message.udfPath !== "conversations:send") return server.send(raw);
      setTimeout(() => socket.send(JSON.stringify({ type: "MutationResponse", requestId: message.requestId, success: false, result: "Server Error", logLines: [] })), 300);
    });
    server.onMessage(raw => socket.send(raw));
  }));
  try {
    const { ticket, box, detail, send } = await openIssue(page, "Refused");
    const say = async (text: string) => { await box.fill(text); await send.click(); };
    const message = (text: string) => detail.locator("[data-message-id]").filter({ hasText: text });
    await say("It still prints twice");
    await message("It still prints twice").getByRole("alert").getByText(chatCopy.en.notSure).waitFor();
    assert.equal(await box.inputValue(), "");
    await say("Never mind");
    await message("Never mind").getByRole("alert").waitFor();
    // Deleted, brought back, and deleted again.
    await message("Never mind").getByRole("button", { name: chatCopy.en.remove, exact: true }).click();
    await message("Never mind").waitFor({ state: "detached" });
    await page.getByRole("button", { name: copy("en", "undo"), exact: true }).click();
    await message("Never mind").getByRole("button", { name: chatCopy.en.remove, exact: true }).click();
    await message("Never mind").waitFor({ state: "detached" });
    // A reload keeps it, and Try again sends it.
    await page.reload();
    await message("It still prints twice").getByRole("alert").waitFor();
    refuse = false;
    await message("It still prints twice").getByRole("button", { name: chatCopy.en.tryAgain, exact: true }).click();
    await message("It still prints twice").getByRole("img", { name: chatCopy.en.sent, exact: true }).waitFor();
    assert.deepEqual(await bodies(ticket), ["It still prints twice"]);
    assert.equal(await savedReplies(page), 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: messages written without a connection arrive once and in order, also after a reload", async () => {
  // The page cannot load without a connection, so only the way to the server is cut.
  let cut = false;
  const { context, page, errors } = await openWith(await browsers.get(), "customer", "en", context => context.routeWebSocket(url => url.pathname.endsWith("/sync"), socket => {
    const server = socket.connectToServer();
    socket.onMessage(raw => { if (!cut || JSON.parse(String(raw)).udfPath !== "conversations:send") server.send(raw); });
    server.onMessage(raw => socket.send(raw));
  }));
  try {
    const { ticket, box, detail, send } = await openIssue(page, "Offline");
    const said = () => detail.locator("[data-message-id]").allInnerTexts();
    cut = true;
    for (const text of ["First words", "Second words"]) { await box.fill(text); await send.click(); }
    await detail.locator("[data-message-id]").nth(1).waitFor();
    await page.reload();
    await detail.locator("[data-message-id]").nth(1).waitFor();
    assert.deepEqual((await said()).map(text => /(First|Second) words/.exec(text)?.[0]), ["First words", "Second words"]);
    assert.deepEqual(await bodies(ticket), []);
    // From the list they go too: nobody has to open the issue again.
    cut = false;
    await page.goto(`${baseURL}/customer?project=POS`);
    await page.locator(`[data-ticket-id="${ticket}"]`).first().waitFor();
    for (let left = 50; left && (await bodies(ticket)).length < 2; left--) await page.waitForTimeout(100);
    assert.deepEqual(await bodies(ticket), ["First words", "Second words"]);
    await page.waitForFunction(() => !Object.keys(sessionStorage).some(name => name.startsWith("track-ease.replies.")));
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

/** An issue of the customer, open in the page. */
async function openIssue(page: Page, name: string) {
  const ticket = await convex.mutation(api.tickets.createTicket, { token: seed.sessions[1], projectId: posProject, requestId: crypto.randomUUID(), title: `${name} ${crypto.randomUUID()}`, description: "", media: [], annotations: [] }) as Id<"tickets">;
  await page.goto(`${baseURL}/customer?project=POS&ticket=${ticket}`);
  const box = page.getByLabel(copy("en", "replyLabel"), { exact: true });
  await box.waitFor();
  return { ticket, box, detail: page.locator("#customer-ticket-detail"), send: page.locator("#customer-ticket-detail").getByRole("button", { name: copy("en", "sendReply"), exact: true }) };
}
/** What the server has, oldest first. */
const bodies = async (ticket: Id<"tickets">) => (await convex.query(api.conversations.page, { token: seed.sessions[1], id: ticket, paginationOpts: { numItems: 10, cursor: null } })).page.map(message => message.body).reverse();
const savedReplies = (page: Page) => page.evaluate(() => Object.keys(sessionStorage).filter(name => name.startsWith("track-ease.replies.")).length);

test("customer: a long text says how it goes, and arrives whole as two messages", async () => {
  const { context, page, errors } = await openWith(await browsers.get(), "customer");
  try {
    const { ticket, box, detail, send } = await openIssue(page, "Long");
    const line = detail.locator('[data-slot="reply-count"]');
    const typed = Array.from({ length: 200 }, (_, index) => `Line ${index + 1} of it`).join("\n").slice(0, 3678);
    await box.fill("a".repeat(1880));
    assert.equal(await line.textContent(), chatCopy.en.charactersLeft(120));
    await box.fill("word ".repeat(2200));
    assert.match((await line.textContent())!, /too many$/);
    assert.equal(await send.isDisabled(), true);
    await box.fill(typed);
    assert.equal(await line.textContent(), chatCopy.en.goesAs(2));
    await send.click();
    await page.getByRole("status").getByText(copy("en", "replySent"), { exact: true }).waitFor();
    const { page: messages } = await convex.query(api.conversations.page, { token: seed.sessions[1], id: ticket, paginationOpts: { numItems: 10, cursor: null } });
    assert.equal(messages.length, 2);
    assert.equal(messages.reverse().map(message => message.body).join("").replace(/\s/g, ""), typed.replace(/\s/g, ""));
    assert.deepEqual([await box.inputValue(), await line.count(), errors], ["", 0, []]);
  } finally { await context.close(); }
});

test("customer: unsent words are there after a reload, and gone after Send", async () => {
  const { context, page, errors } = await openWith(await browsers.get(), "customer");
  try {
    const { ticket, box, send } = await openIssue(page, "Kept");
    await box.fill("Half a sentence");
    await page.reload();
    await box.waitFor();
    assert.equal(await box.inputValue(), "Half a sentence");
    await send.click();
    await page.getByRole("status").getByText(copy("en", "replySent"), { exact: true }).waitFor();
    assert.equal(await savedReplies(page), 0);
    await page.reload();
    await box.waitFor();
    assert.equal(await box.inputValue(), "");
    const { page: messages } = await convex.query(api.conversations.page, { token: seed.sessions[1], id: ticket, paginationOpts: { numItems: 10, cursor: null } });
    assert.equal(messages.length, 1);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: a dropped photo is in the reply, a PDF is refused by name, and nothing opens beside the chat", async () => {
  const { context, page, errors } = await openWith(await browsers.get(), "customer");
  const folder = mkdtempSync(path.join(tmpdir(), "ticket-drop-"));
  try {
    const { box, detail } = await openIssue(page, "Dropped");
    const photo = path.join(folder, "receipt.png"), pdf = path.join(folder, "bill.pdf");
    writeFileSync(photo, Buffer.from(await picture.arrayBuffer()));
    writeFileSync(pdf, "%PDF-1.4");
    await page.locator('[data-slot="file-drop"]').waitFor({ state: "attached" });
    const session = await context.newCDPSession(page);
    const drop = async (x: number, y: number, ...dropped: string[]) => {
      const data = { items: [], files: dropped, dragOperationsMask: 1 };
      for (const type of ["dragEnter", "dragOver", "drop"] as const) await session.send("Input.dispatchDragEvent", { type, x, y, data });
    };
    const url = page.url();
    const at = (await box.boundingBox())!;
    await drop(at.x + 20, at.y + 10, photo, pdf);
    await detail.getByRole("button", { name: copy("en", "removeFile", { name: "receipt.png" }), exact: true }).waitFor();
    const note = detail.locator('[data-slot="files-note"]');
    await note.getByText(mediaUxCopy("en").selectionSummary(1, 1), { exact: true }).waitFor();
    await note.getByText(`bill.pdf: ${copy("en", "imageVideoOnly")}`, { exact: true }).waitFor();
    // Between the rows nothing takes it, and the browser does not open the file either.
    const heading = (await page.locator("#customer-list h2").first().boundingBox())!;
    await drop(heading.x + 4, heading.y + 4, photo);
    await page.waitForTimeout(300);
    assert.deepEqual([context.pages().length, page.url()], [1, url]);
    assert.equal(await detail.getByRole("button", { name: copy("en", "removeFile", { name: "receipt.png" }), exact: true }).count(), 1);
    assert.deepEqual(errors, []);
  } finally { rmSync(folder, { recursive: true, force: true }); await context.close(); }
});

/** Stored files wait here until `go`, or their connection breaks. */
async function heldUploads(context: BrowserContext) {
  let open = () => {}, broken = false;
  let gate = new Promise<void>(resolve => { open = resolve; });
  await context.route(isUpload, async route => {
    if (broken) return route.abort();
    await gate;
    await route.continue().catch(() => undefined); // Cancelled meanwhile.
  });
  return {
    go: () => { broken = false; open(); }, breakAll: () => { broken = true; },
    hold: () => { broken = false; gate = new Promise(resolve => { open = resolve; }); },
  };
}
const saidOn = async (id: Id<"tickets">) => (await convex.query(api.conversations.page, { token: seed.sessions[1], id, paginationOpts: { numItems: 20, cursor: null } })).page.map(message => [message.body, message.media.length]);

test("customer: a photo stands in the chat at once, words pass it, it goes on when the chat is closed, and each arrives once", async () => {
  let uploads: Awaited<ReturnType<typeof heldUploads>>;
  const { context, page, errors } = await openWith(await browsers.get(), "customer", "en", async context => { uploads = await heldUploads(context); });
  try {
    const { ticket, box, detail, send } = await openIssue(page, "With photo");
    await files(page, "till.png", detail.locator('[data-slot="ticket-reply-files"]'));
    await detail.locator("[data-photo] img").waitFor();
    await box.fill("This is the till");
    // From the press to the drawn picture, in the page itself.
    await page.evaluate(() => {
      document.addEventListener("click", () => {
        const pressed = performance.now();
        const look = () => {
          const image = document.querySelector<HTMLImageElement>('[data-message-id] [data-slot="pictures"] img');
          if (image?.complete && image.naturalWidth) Object.assign(window, { shownAfter: performance.now() - pressed });
          else requestAnimationFrame(look);
        };
        look();
      }, { once: true, capture: true });
    });
    await send.click();
    const photo = detail.locator("[data-message-id]").filter({ hasText: "This is the till" });
    await photo.getByText(chatCopy.en.sendingFiles(1, 0), { exact: true }).waitFor();
    await page.waitForFunction(() => "shownAfter" in window);
    const after = await page.evaluate(() => (window as never as { shownAfter: number }).shownAfter);
    console.log(`photo in the chat after ${Math.round(after)} ms`);
    assert.ok(after < 1_000, `it shows before anything is uploaded (${after} ms)`);
    assert.deepEqual([await box.inputValue(), await detail.locator("[data-photo]").count()], ["", 0]);
    await box.fill("And the paper is new");
    await send.click();
    await detail.locator("[data-message-id]").filter({ hasText: "And the paper is new" }).getByRole("img", { name: chatCopy.en.sent, exact: true }).waitFor();
    assert.deepEqual(await saidOn(ticket), [["And the paper is new", 0]]);

    // Another issue takes the place of this chat while it uploads.
    await page.locator(`button[data-ticket-id]:not([data-ticket-id="${ticket}"])`).first().click();
    await photo.waitFor({ state: "detached" });
    uploads!.go();
    for (let tries = 0; (await saidOn(ticket)).length < 2 && tries < 100; tries++) await page.waitForTimeout(100);
    assert.deepEqual(await saidOn(ticket), [["This is the till", 1], ["And the paper is new", 0]]);
    await page.locator(`button[data-ticket-id="${ticket}"]`).first().click();
    await photo.locator("[data-slot=pictures] img").waitFor();
    assert.match((await photo.locator("[data-slot=pictures] img").getAttribute("src"))!, /^blob:/, "the picture of this phone is still used");
    assert.equal(await photo.locator('[data-slot="outgoing-reply"]').count(), 0);
    assert.equal((await saidOn(ticket)).length, 2);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: a reload while a photo uploads puts its words back into the box and says that the photo is missing", async () => {
  let uploads: Awaited<ReturnType<typeof heldUploads>>;
  const { context, page, errors } = await openWith(await browsers.get(), "customer", "en", async context => {
    uploads = await heldUploads(context);
    // The code for messages on their way comes late, as on a slow line.
    await context.route(/send-kept|chat\/outbox/, async route => { await new Promise(resolve => setTimeout(resolve, 1_500)); await route.continue().catch(() => undefined); });
  });
  try {
    const { ticket, box, detail, send } = await openIssue(page, "Reload while uploading");
    await files(page, "till.png", detail.locator('[data-slot="ticket-reply-files"]'));
    await box.fill("This is the till");
    await send.click();
    await detail.locator('[data-slot="outgoing-reply"]').waitFor();
    page.on("dialog", dialog => void dialog.accept());
    await page.reload();
    await detail.getByText(chatCopy.en.photosLost(1), { exact: true }).waitFor();
    assert.equal(await box.inputValue(), "This is the till");
    assert.deepEqual(await saidOn(ticket), []);
    uploads!.go();
    await send.click();
    await detail.locator("[data-message-id]").filter({ hasText: "This is the till" }).getByRole("img", { name: chatCopy.en.sent, exact: true }).waitFor();
    assert.deepEqual(await saidOn(ticket), [["This is the till", 0]]);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: Cancel puts a photo and its words back, and one that did not go can be tried again", async () => {
  let uploads: Awaited<ReturnType<typeof heldUploads>>;
  const { context, page, errors } = await openWith(await browsers.get(), "customer", "en", async context => { uploads = await heldUploads(context); }, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  try {
    const { ticket, box, detail, send } = await openIssue(page, "Back again");
    await files(page, "till.png", detail.locator('[data-slot="ticket-reply-files"]'));
    await box.fill("First words");
    await send.tap();
    const outgoing = detail.locator('[data-slot="outgoing-reply"]');
    await outgoing.waitFor();
    await box.fill("Later words");
    await outgoing.getByRole("button", { name: copy("en", "cancel"), exact: true }).tap();
    await outgoing.waitFor({ state: "detached" });
    await detail.locator("[data-photo] img").waitFor();
    assert.equal(await box.inputValue(), "First words\nLater words");
    assert.deepEqual(await draftFiles(page), ["till.png"]);

    uploads!.breakAll();
    await send.tap();
    const message = detail.locator("[data-message-id]").filter({ hasText: "First words" });
    await message.getByRole("alert").getByText(copy("en", "photoUploadFailed"), { exact: true }).waitFor({ timeout: 40_000 });
    assert.deepEqual(await saidOn(ticket), []);
    await expectAccessible(page, "photo not sent");
    uploads!.go();
    await message.getByRole("button", { name: chatCopy.en.tryAgain, exact: true }).tap();
    await message.getByRole("img", { name: chatCopy.en.sent, exact: true }).waitFor({ timeout: 20_000 });
    assert.deepEqual(await saidOn(ticket), [["First words\nLater words", 1]]);
    assert.equal((await stats(page)).revoked.length > 0, true, "the large file is free again");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: paste works with nothing selected, in the form in front, and cells of a sheet stay words", async () => {
  const { context, page, errors } = await openWith(await browsers.get(), "customer");
  try {
    const { box, detail } = await openIssue(page, "Pasted");
    /** Pastes where the focus is, and says whether the page used it itself. */
    const paste = (name: string, cells = false) => page.evaluate(({ name, cells }) => {
      const clipboardData = new DataTransfer();
      clipboardData.items.add(new File([new Uint8Array([137, 80, 78, 71])], name, { type: "image/png" }));
      if (cells) { clipboardData.setData("text/plain", "Total\t120"); clipboardData.setData("text/html", "<table><tr><td>Total<td>120</table>"); }
      return !(document.activeElement ?? document.body).dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }));
    }, { name, cells });
    const inReply = () => detail.locator("[data-photo]").count();
    await box.evaluate(element => element.blur());
    assert.equal(await paste("screenshot.png"), true);
    await detail.getByRole("button", { name: copy("en", "openMedia", { name: "screenshot.png" }), exact: true }).waitFor();
    assert.equal(await box.evaluate(element => element === document.activeElement), true, "the next words go there, too");
    // A sheet copies its cells as words and as a picture of them.
    assert.equal(await paste("cells.png", true), false);
    await page.waitForTimeout(100);
    assert.equal(await inReply(), 1);
    // A new issue over the chat is the one to paste into.
    await page.getByRole("button", { name: copy("en", "newTicket", {}, "customer"), exact: true }).first().click();
    const form = page.getByRole("dialog", { name: copy("en", "newTicket", {}, "customer"), exact: true });
    // The part that takes photos loads after the words.
    await form.locator('[data-slot="media-upload-dropzone"]').waitFor();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    assert.equal(await paste("for-the-new-one.png"), true);
    await form.getByRole("button", { name: copy("en", "openMedia", { name: "for-the-new-one.png" }), exact: true }).waitFor();
    assert.equal(await form.locator("[data-photo]").count(), 1);
    assert.equal(await inReply(), 1, "the chat behind it takes nothing");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: a photo that does not upload can be removed, and the issue goes without it", async () => {
  const { context, page, title, token, uploads } = await openWith(await browsers.get(), "customer");
  try {
    const dialog = page.getByRole("dialog", { name: copy("en", "newTicket", {}, "customer"), exact: true });
    const name = `Without photo ${crypto.randomUUID()}`;
    await title.fill(name);
    await files(page);
    // The provider is blocked here, so the upload fails before anything is created.
    await dialog.getByRole("button", { name: copy("en", "submitTicket", {}, "customer"), exact: true }).click();
    await dialog.getByText(copy("en", "photoUploadFailed"), { exact: true }).waitFor({ timeout: 30_000 });
    assert.ok(uploads() > 0);
    assert.equal(await dialog.getByText(copy("en", "retryFrozenTicket", {}, "customer"), { exact: true }).count(), 0);
    assert.equal(await sentTimes(token, name), 0);
    assert.equal(await title.isDisabled(), false);
    await dialog.getByRole("button", { name: copy("en", "removeFile", { name: "draft.png" }), exact: true }).click();
    await dialog.getByRole("button", { name: copy("en", "sendAgain"), exact: true }).click();
    await page.waitForURL(url => url.searchParams.has("ticket"));
    assert.equal(await sentTimes(token, name), 1);
  } finally { await context.close(); }
});

test("customer: a cancelled upload is never promised to be sent, not even without a connection", async () => {
  const hold = holdAnswer("uploads:createUploadIntent");
  const { context, page, title, token, errors } = await openWith(await browsers.get(), "customer", "en", hold.configure);
  try {
    const dialog = page.getByRole("dialog", { name: copy("en", "newTicket", {}, "customer"), exact: true });
    const name = `Cancelled ${crypto.randomUUID()}`;
    await title.fill(name);
    await files(page);
    await dialog.getByRole("button", { name: copy("en", "submitTicket", {}, "customer"), exact: true }).click();
    // Until the upload is asked for, cancelling ends at once.
    while (!hold.requests.length) await page.waitForTimeout(50);
    await context.setOffline(true);
    await dialog.getByRole("button", { name: copy("en", "cancelUpload"), exact: true }).click();
    const canceling = copy("en", "uploadCanceling");
    await dialog.getByRole("status").getByText(canceling, { exact: true }).waitFor();
    // Nobody waits for a connection to come back: the cancel ends by itself, and the form says so.
    const canceled = "Upload canceled. Your draft is ready to retry.";
    await dialog.getByText(canceled, { exact: true }).waitFor({ timeout: 6_000 });
    assert.equal(await dialog.getByText(canceling, { exact: true }).count(), 0);
    await dialog.getByRole("button", { name: copy("en", "closeDialog"), exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    const strip = page.getByRole("status").filter({ hasText: name });
    await strip.getByText(copy("en", "draftSessionHint"), { exact: true }).waitFor();
    await context.setOffline(false);
    hold.release();
    // The late answer changes nothing: the words stay, and nothing is sent.
    await page.waitForTimeout(1_000);
    await strip.getByText(copy("en", "draftSessionHint"), { exact: true }).waitFor();
    assert.equal(await sentTimes(token, name), 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});
