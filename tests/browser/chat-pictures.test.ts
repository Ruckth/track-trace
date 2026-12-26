// What a LINE group will see, chosen by staff: the preview in page sharing and the photos in the closing dialog.
// Set STAFF_SHOTS to a directory to also keep screenshots of each screen.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { after } from "node:test";
import type { BrowserContext, Page } from "playwright";
import sharp from "sharp";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { templateFormData } from "../../shared/ticket-pages";
import { staffCopy } from "../../src/lib/staff-copy";
import { jpegWithNotes, notesIn, pngWithText } from "../metadata-fixture";
import { expectAccessible } from "./a11y";
import { baseURL, convex, copy, open, openPart, picture, seed, stored, suiteBrowser, workflowTest as test } from "./harness";
import { lineGroup, until } from "./line-group";

const browsers = suiteBrowser();
after(() => browsers.close());
const phone = { viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true };
const computer = { viewport: { width: 1280, height: 900 } };
const example = new URL("../../scripts/ticket/examples/result/", import.meta.url);

async function shot(page: Page, name: string) {
  const directory = process.env.STAFF_SHOTS;
  if (!directory) return;
  mkdirSync(directory, { recursive: true });
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(directory, `${name}.png`) });
}
const fits = async (page: Page) => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, "page overflows sideways");

/** A customer's issue with a photo, from a group that hears about its own issues. */
async function issueFromGroup(letter: string, files: File[] = [picture]) {
  const [staffToken, customerToken] = seed.sessions;
  const group = await lineGroup(letter);
  const invite = await convex.mutation(api.identity.createCustomerInvitation, { token: staffToken, projectId: group.projectId, eligibilityConfirmed: true });
  await convex.mutation(api.identity.joinWithInvitation, { token: customerToken, invitation: invite.secret });
  const [member] = await convex.query(api.projects.listProjectMembers, { token: staffToken, projectId: group.projectId });
  await convex.mutation(api.line.updateChat, { token: staffToken, chatId: group.chat._id, joinedAt: group.chat.joinedAt, approve: true, allowCreate: false, notify: "own", ownerCustomerId: member.customerId });
  const id = await convex.mutation(api.tickets.createTicket, { token: customerToken, projectId: group.projectId, title: "Printer offline", description: "The printer stops after midnight.", requestId: crypto.randomUUID(), ...await stored(customerToken, files) });
  await group.link(id);
  const ticket = (await convex.query(api.tickets.getTicket, { token: staffToken, id }))!;
  await convex.mutation(api.tickets.updateTicketStatus, { token: staffToken, id, status: "in_progress", expectedVersion: ticket.version });
  return { ...group, id, reference: formatTicketNumber(ticket.ticketNumber, group.key) };
}

async function publishResult(reference: string) {
  const token = seed.sessions[0], { siteUrl } = await convex.query(api.pages.publishTarget, { token });
  const content = JSON.parse(await readFile(new URL("result.json", example), "utf8")) as object;
  const files = await Promise.all(["before.avif", "pay.avif", "settings.avif", "slip.avif"].map(async name => ({ path: name, blob: new Blob([new Uint8Array(await readFile(new URL(name, example)))]) })));
  const body = templateFormData(JSON.stringify({ ...content, title: "Receipts print again" }), files);
  const response = await fetch(`${siteUrl}/v1/tickets/${reference}/pages`, { method: "POST", body, headers: { Authorization: `Bearer ${token}`, "Idempotency-Key": crypto.randomUUID() } });
  const published = await response.json() as { pageId: Id<"ticketPages">; group?: { kind: string; pictures?: number } };
  assert.equal(response.status, 201, JSON.stringify(published));
  return published;
}

type SyncMessage = {
  type: string; requestId?: number; udfPath?: string; args?: { mediaKey?: string }[]; result?: unknown;
  modifications?: { type: string; queryId: number; udfPath?: string; value?: { thumbs?: string[] } | null }[];
};
/** Sees what goes both ways. Either side's message may be changed, or held back by answering nothing. */
const rewire = (fromPage: (message: SyncMessage, answer: (reply: object) => void) => boolean, fromServer: (message: SyncMessage) => void) => async (context: BrowserContext) => {
  await context.routeWebSocket(url => url.pathname.endsWith("/sync"), socket => {
    const server = socket.connectToServer();
    socket.onMessage(raw => { if (fromPage(JSON.parse(String(raw)), reply => socket.send(JSON.stringify(reply)))) server.send(raw); });
    server.onMessage(raw => { const message = JSON.parse(String(raw)) as SyncMessage; fromServer(message); socket.send(JSON.stringify(message)); });
  });
};

async function staff(device: object, configure?: (context: BrowserContext) => Promise<void>) {
  const f = await open(await browsers.get(), "staff", "en", configure, device);
  await f.page.getByRole("dialog").getByRole("button", { name: copy("en", "closeDialog"), exact: true }).click();
  return f;
}
/** Images that are on the screen and have their pixels. */
const drawn = (page: Page, count: number, selector: string) => page.waitForFunction(([selector, count]) =>
  [...document.querySelectorAll<HTMLImageElement>(selector as string)].filter(image => image.complete && image.naturalWidth > 0).length === count, [selector, count] as const);

test("chat pictures: page sharing shows what the group will read, and the pictures can be left out", { timeout: 120_000 }, async () => {
  const issue = await issueFromGroup("P");
  const published = await publishResult(issue.reference);
  assert.deepEqual(published.group && { kind: published.group.kind, pictures: published.group.pictures }, { kind: "page", pictures: 3 });
  const preview = () => convex.query(api.chat_pictures.forPage, { token: seed.sessions[0], ticketId: issue.id, pageId: published.pageId });
  for (const [device, name] of [[computer, "desktop"], [phone, "phone"]] as const) {
    const f = await staff(device);
    try {
      await f.page.goto(`${baseURL}/staff?project=${issue.key}&view=queue&ticket=${issue.id}`);
      const pages = await openPart(f.page.locator("#staff-ticket-detail"), copy("en", "pagesTitle"));
      await pages.getByRole("button", { name: "Share Receipts print again", exact: true }).click();
      const dialog = f.page.getByRole("dialog");
      const group = dialog.getByRole("group", { name: `In LINE, ${issue.chat.name} reads:`, exact: true });
      await group.getByText("“Receipts print again” and Open.").waitFor();
      await drawn(f.page, 3, "[role=dialog] [role=group] img");
      const choice = group.getByRole("checkbox", { name: "With these pictures" });
      assert.equal(await choice.isChecked(), true);
      await group.scrollIntoViewIfNeeded();
      await fits(f.page);
      await shot(f.page, `share-pictures-${name}`);
      await expectAccessible(f.page, `share dialog with pictures ${name}`);
      if (device === phone) {
        await choice.uncheck();
        await shot(f.page, "share-without-pictures-phone");
        await dialog.getByRole("button", { name: "Share", exact: true }).click();
        await until(async () => (await preview())?.kind === "page" && (await preview() as { thumbs: string[] }).thumbs.length === 0, "the copies to be taken back");
      }
      assert.deepEqual(f.errors.filter(message => !/Service worker is disabled/.test(message)), []);
    } finally { await f.context.close(); }
  }
});

test("chat pictures: the closing dialog copies a chosen photo and resolves with it", { timeout: 120_000 }, async () => {
  const words = staffCopy.en;
  for (const [device, name, letter] of [[computer, "desktop", "Q"], [phone, "phone", "R"]] as const) {
    const issue = await issueFromGroup(letter);
    const f = await staff(device);
    let asked: number | undefined, copied: boolean | undefined;
    f.page.on("websocket", socket => {
      socket.on("framesent", ({ payload }) => {
        const message = JSON.parse(String(payload)) as { type: string; udfPath?: string; requestId?: number };
        if (message.type === "Action" && message.udfPath === "chat_pictures:addPhoto") asked = message.requestId;
      });
      socket.on("framereceived", ({ payload }) => {
        const message = JSON.parse(String(payload)) as { type: string; requestId?: number; result?: unknown };
        if (message.type === "ActionResponse" && message.requestId === asked) copied = message.result === true;
      });
    });
    try {
      await f.page.goto(`${baseURL}/staff?project=${issue.key}&view=queue&ticket=${issue.id}`);
      await f.page.getByRole("button", { name: `${copy("en", "queueResolve")} · ${issue.reference}`, exact: true }).click();
      const dialog = f.page.getByRole("dialog", { name: words.closeTitle(issue.reference), exact: true });
      const photos = dialog.getByRole("group", { name: /^Photos for the chat/ });
      const photo = photos.getByRole("button", { name: "Send picture.png", exact: true });
      await drawn(f.page, 1, "[role=dialog] fieldset img");
      await dialog.getByLabel(words.closingProblem).fill("The receipt printer stopped after midnight.");
      await dialog.getByLabel(words.closingChanged).fill("The till now uses Bangkok time.");
      // By keyboard: the photo is a button that stays pressed.
      await photo.focus();
      await f.page.keyboard.press("Space");
      assert.equal(await photo.getAttribute("aria-pressed"), "true");
      await until(async () => copied !== undefined, "the copy to be stored");
      assert.equal(copied, true);
      assert.equal(await dialog.getByRole("alert").count(), 0);
      await photos.scrollIntoViewIfNeeded();
      await fits(f.page);
      await shot(f.page, `close-photos-${name}`);
      await expectAccessible(f.page, `closing dialog with photos ${name}`);
      await dialog.getByRole("button", { name: words.closeSend, exact: true }).click();
      await until(async () => (await convex.query(api.closings.forTicket, { token: seed.sessions[0], ticketId: issue.id }))?.pictures?.length === 1, "the closing with its photo");
      assert.deepEqual(f.errors, []);
    } finally { await f.context.close(); }
  }
});

test("chat pictures: a second choice does not retry a failed photo, choosing it again does", { timeout: 120_000 }, async () => {
  const words = staffCopy.en;
  const second = new File([new Uint8Array(await sharp({ create: { width: 240, height: 320, channels: 3, background: "#b96" } }).png().toBuffer())], "second.png", { type: "image/png" });
  const issue = await issueFromGroup("S", [picture, second]);
  const asked: { requestId: number; mediaKey: string }[] = [], answered = new Map<number, unknown>();
  // The first copy is refused, as when storage is down. It never reaches the server.
  const f = await staff(computer, rewire((message, answer) => {
    if (message.type !== "Action" || message.udfPath !== "chat_pictures:addPhoto") return true;
    asked.push({ requestId: message.requestId!, mediaKey: message.args![0].mediaKey! });
    if (asked.length > 1) return true;
    answered.set(message.requestId!, false);
    answer({ type: "ActionResponse", requestId: message.requestId, success: true, result: false, logLines: [] });
    return false;
  }, message => { if (message.type === "ActionResponse") answered.set(message.requestId!, message.result); }));
  try {
    await f.page.goto(`${baseURL}/staff?project=${issue.key}&view=queue&ticket=${issue.id}`);
    await f.page.getByRole("button", { name: `${copy("en", "queueResolve")} · ${issue.reference}`, exact: true }).click();
    const dialog = f.page.getByRole("dialog", { name: words.closeTitle(issue.reference), exact: true });
    const failed = dialog.getByRole("alert").filter({ hasText: "A photo could not be added." });
    const one = dialog.getByRole("button", { name: "Send picture.png", exact: true });
    const two = dialog.getByRole("button", { name: "Send second.png", exact: true });
    await one.click();
    await failed.waitFor();
    await two.click();
    await until(async () => asked.length > 1 && answered.get(asked[1].requestId) === true, "the other photo to be stored");
    assert.equal(asked.length, 2, "the failed photo was tried again by itself");
    assert.notEqual(asked[1].mediaKey, asked[0].mediaKey);
    await one.click();
    await failed.waitFor({ state: "hidden" });
    await one.click();
    await until(async () => asked.length > 2 && answered.get(asked[2].requestId) === true, "the second try to be stored");
    assert.equal(asked.length, 3);
    assert.equal(asked[2].mediaKey, asked[0].mediaKey);
    assert.equal(await failed.count(), 0);
    assert.deepEqual(f.errors, []);
  } finally { await f.context.close(); }
});

test("chat pictures: pictures that do not come are said so, and sharing is not held back", { timeout: 120_000 }, async () => {
  const issue = await issueFromGroup("T");
  await publishResult(issue.reference);
  let watched: number | undefined;
  const f = await staff(computer, rewire(message => {
    watched = message.modifications?.find(change => change.udfPath === "chat_pictures:forPage")?.queryId ?? watched;
    return true;
  }, message => {
    for (const change of message.modifications ?? []) if (change.queryId === watched && change.value?.thumbs) change.value.thumbs = [];
  }));
  try {
    await f.page.goto(`${baseURL}/staff?project=${issue.key}&view=queue&ticket=${issue.id}`);
    const pages = await openPart(f.page.locator("#staff-ticket-detail"), copy("en", "pagesTitle"));
    await pages.getByRole("button", { name: "Share Receipts print again", exact: true }).click();
    const dialog = f.page.getByRole("dialog");
    await dialog.getByText("Getting the pictures ready…").waitFor();
    await dialog.getByText("No pictures yet. If they are not ready, it goes without them.").waitFor({ timeout: 25_000 });
    assert.equal(await dialog.getByRole("button", { name: "Share", exact: true }).isEnabled(), true);
    assert.deepEqual(f.errors.filter(message => !/Service worker is disabled/.test(message)), []);
  } finally { await f.context.close(); }
});

test("chat pictures: the browser's copy of a photo carries none of its notes", { timeout: 60_000 }, async () => {
  const flat = () => sharp({ create: { width: 320, height: 240, channels: 3, background: "#8ab" } });
  const noted = jpegWithNotes(await flat().jpeg().toBuffer(), await flat().resize(64).jpeg().toBuffer());
  const text = pngWithText(await flat().png().toBuffer());
  for (const word of ["Exif", "PhoneMakerMarker", "private-comment-marker", "a second picture inside"]) assert.ok(notesIn(noted).includes(word), `the fixture lacks ${word}`);
  assert.ok(Buffer.from(text).includes("tEXtComment"));
  const f = await staff(computer);
  try {
    await f.page.goto(`${baseURL}/staff?project=POS&view=queue`);
    // The same code the closing sheet runs, taken from the app's own dev server.
    const copies = await f.page.evaluate(async ([module, sources]) => {
      const { chatCopy } = await import(/* @vite-ignore */ module) as { chatCopy: (address: string) => Promise<ArrayBuffer> };
      return Promise.all(sources.map(async ({ data, type }) => Array.from(new Uint8Array(await chatCopy(URL.createObjectURL(new Blob([new Uint8Array(data)], { type })))))));
    }, ["/src/features/tickets/chat-copy.ts", [{ data: Array.from(noted), type: "image/jpeg" }, { data: Array.from(text), type: "image/png" }]] as const);
    for (const bytes of copies) {
      assert.deepEqual(notesIn(new Uint8Array(bytes)), []);
      assert.equal((await sharp(Buffer.from(bytes)).metadata()).width, 320);
    }
    assert.deepEqual(f.errors, []);
  } finally { await f.context.close(); }
});
