// The new issue form in the browser history, and sending when the connection or an upload fails.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after } from "node:test";
import type { Locator, Page } from "playwright";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { answer, baseURL, chooseProject, convex, copy, files, holdAnswer, open as openWith, picture, seed, suiteBrowser, workflowTest as test } from "./harness";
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
    await page.getByRole("button", { name: copy("en", "editImageNamed", { name: "receipt.png" }), exact: true }).tap();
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
    assert.equal(await title.inputValue(), "Photo on top");
    await page.getByRole("button", { name: copy("en", "openMedia", { name: "receipt.png" }), exact: true }).tap();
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
    assert.equal(await close.isDisabled(), true);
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
    // The header takes nothing, and the browser does not open the file either.
    await drop(600, 10, photo);
    await page.waitForTimeout(300);
    assert.deepEqual([context.pages().length, page.url()], [1, url]);
    assert.equal(await detail.getByRole("button", { name: copy("en", "removeFile", { name: "receipt.png" }), exact: true }).count(), 1);
    assert.deepEqual(errors, []);
  } finally { rmSync(folder, { recursive: true, force: true }); await context.close(); }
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
