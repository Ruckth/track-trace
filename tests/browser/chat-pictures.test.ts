// What a LINE group will see, chosen by staff: the preview in page sharing and the photos in the closing dialog.
// Set STAFF_SHOTS to a directory to also keep screenshots of each screen.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { after } from "node:test";
import type { Page } from "playwright";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { templateFormData } from "../../shared/ticket-pages";
import { staffCopy } from "../../src/lib/staff-copy";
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
async function issueFromGroup(letter: string) {
  const [staffToken, customerToken] = seed.sessions;
  const group = await lineGroup(letter);
  const invite = await convex.mutation(api.identity.createCustomerInvitation, { token: staffToken, projectId: group.projectId, eligibilityConfirmed: true });
  await convex.mutation(api.identity.joinWithInvitation, { token: customerToken, invitation: invite.secret });
  const [member] = await convex.query(api.projects.listProjectMembers, { token: staffToken, projectId: group.projectId });
  await convex.mutation(api.line.updateChat, { token: staffToken, chatId: group.chat._id, joinedAt: group.chat.joinedAt, approve: true, allowCreate: false, notify: "own", ownerCustomerId: member.customerId });
  const id = await convex.mutation(api.tickets.createTicket, { token: customerToken, projectId: group.projectId, title: "Printer offline", description: "The printer stops after midnight.", requestId: crypto.randomUUID(), ...await stored(customerToken, [picture]) });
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

async function staff(device: object) {
  const f = await open(await browsers.get(), "staff", "en", undefined, device);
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

test("chat pictures: the closing dialog copies a ticked photo and resolves with it", { timeout: 120_000 }, async () => {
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
      const photo = photos.getByRole("checkbox", { name: "Send picture.png", exact: true });
      await drawn(f.page, 1, "[role=dialog] fieldset img");
      await dialog.getByLabel(words.closingProblem).fill("The receipt printer stopped after midnight.");
      await dialog.getByLabel(words.closingChanged).fill("The till now uses Bangkok time.");
      // By keyboard: the tile is a checkbox.
      await photo.focus();
      await f.page.keyboard.press("Space");
      assert.equal(await photo.isChecked(), true);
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
