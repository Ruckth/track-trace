// Pictures, guides and prices in a LINE group. The pictures are the only files
// anyone can open without signing in, so most of this is about when they open.
// The page Worker and the app Worker are stand-ins that check every signature;
// tests/app_worker.test.ts runs the real app Worker.
import { readFileSync } from "node:fs";
import sharp from "sharp";
import { beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { ARCHIVE_RETENTION_MS } from "../../convex/domain/media_jobs";
import { chatPictureCheckPath } from "../../shared/chat-picture";
import { addDays, bangkokDay } from "../../shared/planned-day";
import { lineTexts, type LineMessage } from "../../shared/line-messages";
import { assertPreparedRaster } from "../../shared/raster-structure";
import { checkRequest, signRequest } from "../../shared/signing";
import { sha256Hex, templateFormData } from "../../shared/ticket-pages";
import { lineTalkSetup, MINUTE, MORNING, HOUR } from "./line-talk-fixture";
import { MEDIA_ENV } from "./media-fixture";
import { installPageWorker } from "./page-worker-fixture";
import { TOKEN } from "./ticket-routing-fixture";

const line = vi.hoisted(() => ({ pushMessages: vi.fn(), replyMessages: vi.fn(), member: vi.fn(), quota: vi.fn() }));
vi.mock("../../convex/adapters/line", async original => ({
  ...await original<typeof import("../../convex/adapters/line")>(), createLine: () => line,
}));

const setup = lineTalkSetup(line);
const texts = lineTexts.en;

/** What the app Worker holds under `chat/`, and whether it takes new files. */
const files = new Map<string, Uint8Array>();
let storing = true;

beforeEach(() => {
  files.clear();
  storing = true;
  for (const [name, value] of Object.entries(MEDIA_ENV)) vi.stubEnv(name, value);
  installPageWorker();
  const pages = globalThis.fetch;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (!url.startsWith(`${MEDIA_ENV.MEDIA_FILES_URL}/`)) return await pages(url, init);
    const request = new Request(url, init), signed = await checkRequest(MEDIA_ENV.MEDIA_FILES_SECRET, request);
    const body = new Uint8Array(await request.arrayBuffer());
    if (!signed || await sha256Hex(body) !== signed.sha256) return new Response(null, { status: 403 });
    const { pathname } = new URL(url);
    if (request.method === "PUT") {
      if (!storing) return new Response(null, { status: 422 });
      files.set(pathname.slice("/files/".length), body);
    } else for (const key of JSON.parse(new TextDecoder().decode(body)) as string[]) files.delete(key);
    return new Response(null, { status: 204 });
  });
});

const folder = new URL("../../scripts/ticket/examples/result/", import.meta.url);
const NAMES = ["settings.avif", "pay.avif", "slip.avif", "before.avif"];
const screens = () => NAMES.map(path => ({ path, blob: new Blob([readFileSync(new URL(path, folder))]) }));
const result = (title?: string) => JSON.stringify({ ...JSON.parse(readFileSync(new URL("result.json", folder), "utf8")) as object, ...(title ? { title } : {}) });
/** A plan that says what it costs, and asks to go ahead. */
const WORDS = { title: "Card reader for 8,000 baht", prompt: "Start the reader work?", yes: "OK, start", item: "Reader fitting" };
const priced = JSON.stringify({ template: "plan", version: 1, title: WORDS.title, summary: "What the reader costs", date: "2026-12-23", parts: [
  { type: "flow", heading: "How it goes", lanes: ["Shop"], nodes: [{ id: "a", lane: 0, icon: "calendar", label: "Order", note: "We order it" }, { id: "b", lane: 0, icon: "circle-check", label: "Fit", note: "We fit it" }],
    routes: [{ label: "As planned", path: ["a", "b"] }] },
  { type: "decisions", heading: "Choose", questions: [{ id: "start", prompt: WORDS.prompt, options: [{ id: "yes", label: WORDS.yes }, { id: "no", label: "Let us talk first" }] }] },
  { type: "money", heading: "Price", items: [{ id: "reader", icon: "credit-card", label: WORDS.item, price: 8000, fixed: true }], pay: [{ share: 100, label: "When done" }] },
] });

const NAME = /^https:\/\/files\.fixture\.invalid\/v1\/chat-picture\/([0-9a-f]{32})\.jpg$/;
/** Every picture address in what the chat got. */
function pictures(messages: unknown) {
  const found: string[] = [];
  const walk = (part: unknown) => {
    if (!part || typeof part !== "object") return;
    const { type, url } = part as { type?: string; url?: string };
    if (type === "image" && url) found.push(url);
    Object.values(part).forEach(walk);
  };
  walk(messages);
  return found;
}
const messages = () => [...line.pushMessages.mock.calls, ...line.replyMessages.mock.calls].flatMap(([, sent]) => sent as LineMessage[]);
const last = () => line.pushMessages.mock.calls.at(-1)![1] as LineMessage[];

async function fixture() {
  const f = await setup();
  let sequence = 0;
  const publish = async (ticketId: Id<"tickets">, content = result(), sent = screens(), headers: Record<string, string> = {}) => {
    const { ticketNumber } = await f.ticket(ticketId);
    const response = await f.t.raw.withIdentity({ subject: TOKEN.owner }).fetch(`/v1/tickets/POS-${String(ticketNumber).padStart(4, "0")}/pages`, { method: "POST",
      body: templateFormData(content, sent), headers: { Authorization: `Bearer ${TOKEN.owner}`, "Idempotency-Key": `page-${++sequence}`, ...headers } });
    return await response.json() as { pageId: Id<"ticketPages">; code?: string; problems?: string[]; group?: object };
  };
  const settle = async () => { await f.wait(); await f.wait(); };
  const share = async (ticketId: Id<"tickets">, pageId: Id<"ticketPages">, audience: "customer" | "link" | "staff", extra: { message?: string; pictures?: boolean } = {}) => {
    await f.t.mutation(api.pages.sharePage, { token: TOKEN.owner, id: ticketId, pageId, audience, requestId: `share-${++sequence}`, ...extra });
    await settle();
  };
  /** The waiting time passes and the message goes out. */
  const send = async (ms = 3 * MINUTE) => { await f.wait(ms); await settle(); };
  /** The app Worker's own question about an address. */
  const opens = async (url: string) => {
    const path = chatPictureCheckPath(NAME.exec(url)![1]);
    const response = await f.t.raw.fetch(path, { headers: await signRequest(MEDIA_ENV.MEDIA_FILES_SECRET, { method: "GET", path }) });
    return response.status === 200;
  };
  const copies = () => f.t.run(({ db }) => db.query("chatPictures").collect());
  const jobs = () => f.t.run(async ({ db }) => (await db.query("mediaJobs").collect()).filter(job => job.kind === "chat_pictures"));
  const address = (name: string) => `${MEDIA_ENV.MEDIA_FILES_URL}/v1/chat-picture/${name}.jpg`;
  /** A guide, published and shared with the customer, and the message about it. */
  const shared = async (title = "Pay by QR") => {
    const id = await f.create(title), { pageId } = await publish(id);
    await share(id, pageId, "customer");
    await send(MINUTE);
    return { id, pageId, urls: pictures(last()) };
  };
  return { ...f, publish, share, settle, send, opens, copies, jobs, address, shared };
}

test("a shared guide reaches the group as its title, up to three pictures and Open", async () => {
  const f = await fixture(), id = await f.create("Pay by QR");
  const page = await f.publish(id);
  expect(page.group).toEqual({ kind: "page", chat: "Shop group", pictures: 3 });
  // Published is not shared: the copies are ready and their addresses are closed.
  const ready = await f.copies();
  expect(ready.map(copy => copy.state)).toEqual(["ready", "ready", "ready"]);
  for (const copy of ready) expect(await f.opens(f.address(copy.name))).toBe(false);
  expect(await f.t.query(api.chat_pictures.forPage, { token: TOKEN.owner, ticketId: id, pageId: page.pageId }))
    .toMatchObject({ kind: "page", chat: "Shop group", pictures: 3, thumbs: [expect.stringMatching(/^data:image\/webp/), expect.any(String), expect.any(String)] });

  await f.share(id, page.pageId, "customer", { message: "How to take a deposit" });
  await f.send(MINUTE);
  const [note, card] = last();
  expect(note).toEqual({ type: "text", text: "POS-0001 Pay by QR\nHow to take a deposit" });
  const urls = pictures(card);
  expect(urls).toHaveLength(3);
  for (const url of urls) {
    expect(url).toMatch(NAME);
    expect(await f.opens(url)).toBe(true);
    const bytes = new Uint8Array(files.get(`chat/${NAME.exec(url)![1]}`)!), { type, width, height } = assertPreparedRaster(bytes);
    expect(type).toBe("image/jpeg");
    expect(Math.max(width, height)).toBeLessThanOrEqual(1024);
    expect(bytes.byteLength).toBeLessThanOrEqual(1024 * 1024);
  }
  // Nothing about the Ticket is in an address.
  expect(urls.join()).not.toMatch(new RegExp(`${id}|${page.pageId}|POS|QR`));
  const written = JSON.stringify(card);
  expect(written).toContain("Deposits when booking");
  expect(written).toContain(texts.open);
  expect(written).toContain(`https://app.example/customer?project=POS&ticket=${id}&page=${page.pageId}&openExternalBrowser=1`);
});

test("a page for anyone with the link opens without sign-in, a customer page asks for it", async () => {
  const f = await fixture(), id = await f.create("Pay by QR"), { pageId } = await f.publish(id);
  await f.share(id, pageId, "link");
  await f.send(MINUTE);
  const open = JSON.stringify(last());
  expect(open).toMatch(/http:\/\/127\.0\.0\.1:8788\/p\/[\w-]{43}\/index\.html\?openExternalBrowser=1/);
  expect(open).not.toContain("/customer?");
});

test("staff can leave the pictures out, and a picture that could not be stored never holds back a message", async () => {
  const f = await fixture(), id = await f.create("Pay by QR"), { pageId } = await f.publish(id);
  await f.share(id, pageId, "customer", { pictures: false });
  await f.send(MINUTE);
  expect(pictures(last())).toEqual([]);
  expect(JSON.stringify(last())).toContain("Deposits when booking");
  expect((await f.copies()).every(copy => copy.state === "gone")).toBe(true);

  storing = false;
  const other = await f.create("Printer offline"), page = await f.publish(other);
  expect(page.group).toMatchObject({ kind: "page", pictures: 0 });
  await f.share(other, page.pageId, "customer");
  await f.send(MINUTE);
  expect(pictures(last())).toEqual([]);
  expect(JSON.stringify(last())).toContain("Deposits when booking");
});

test("taking a page back closes its pictures at once, and a media job removes the files", async () => {
  const f = await fixture(), { id, pageId, urls } = await f.shared();
  expect(files.size).toBe(3);
  await f.share(id, pageId, "staff");
  for (const url of urls) expect(await f.opens(url)).toBe(false);
  // Cleanup is off here, so the files wait in the queue with their addresses closed.
  expect((await f.jobs()).map(job => job.state)).toEqual(["pending", "pending", "pending"]);
  expect(files.size).toBe(3);

  vi.stubEnv("MEDIA_CLEANUP_ENABLED", "true");
  await f.t.mutation(internal.retention.recover, {});
  await f.settle();
  await f.settle();
  expect(files.size).toBe(0);
  expect(await f.copies()).toEqual([]);
  expect((await f.jobs()).map(job => job.state)).toEqual(["completed", "completed", "completed"]);
});

test("a page taken back before its message went out says nothing and leaves no copy open", async () => {
  const f = await fixture(), id = await f.create("Pay by QR"), { pageId } = await f.publish(id);
  await f.share(id, pageId, "customer");
  await f.share(id, pageId, "staff");
  await f.send();
  expect(line.pushMessages).not.toHaveBeenCalled();
  expect((await f.copies()).filter(copy => copy.state !== "gone")).toEqual([]);
});

test("a new version brings its own pictures, and removing the page takes them all back", async () => {
  const f = await fixture(), { id, pageId, urls } = await f.shared();
  await f.publish(id, result("Deposits, the new way"), screens(), { "X-Ticket-Page-Replace": pageId });
  for (const url of urls) expect(await f.opens(url)).toBe(false);
  const fresh = (await f.copies()).filter(copy => copy.state === "ready");
  expect(fresh).toHaveLength(3);
  for (const copy of fresh) expect(await f.opens(f.address(copy.name))).toBe(true);

  await f.t.mutation(api.pages.revokeTicketPage, { token: TOKEN.owner, pageId });
  for (const copy of fresh) expect(await f.opens(f.address(copy.name))).toBe(false);
  expect((await f.copies()).every(copy => copy.state === "gone")).toBe(true);
});

test("pictures open only while the bot is on and the Ticket may be shown", async () => {
  const f = await fixture(), { id, urls } = await f.shared();
  vi.stubEnv("LINE_TALK_ENABLED", "false");
  expect(await f.opens(urls[0])).toBe(false);
  vi.stubEnv("LINE_TALK_ENABLED", "true");
  await f.t.run(async ({ db }) => db.patch(id, { routingClassification: { restricted: true, reviewed: false } }));
  expect(await f.opens(urls[0])).toBe(false);
  await f.t.run(async ({ db }) => db.patch(id, { routingClassification: undefined }));
  expect(await f.opens(urls[0])).toBe(true);
  await f.t.run(async ({ db }) => db.patch(id, { lifecycle: "archived" }));
  expect(await f.opens(urls[0])).toBe(false);
});

test("nobody can ask about a picture without the app Worker's signature", async () => {
  const f = await fixture(), { urls } = await f.shared();
  const path = chatPictureCheckPath(NAME.exec(urls[0])![1]);
  expect((await f.t.raw.fetch(path)).status).toBe(403);
  const wrong = await signRequest("another-secret-of-the-right-length-0123", { method: "GET", path });
  expect((await f.t.raw.fetch(path, { headers: wrong })).status).toBe(403);
  for (const name of ["0".repeat(32), "short"]) expect(await f.opens(f.address(name)).catch(() => false)).toBe(false);
});

test("no copy is made without a chat that reads along, for a restricted Ticket or with the bot off", async () => {
  const f = await fixture();
  // Not from the group.
  const alone = await f.t.mutation(api.tickets.createTicket, { token: TOKEN.customer, requestId: "no-chat", title: "No chat", description: "x", projectId: f.projectId, media: [] });
  const secret = await f.create("Restricted", TOKEN.owner, { restricted: true });
  for (const id of [alone, secret]) {
    const page = await f.publish(id);
    expect(page.group).toBeUndefined();
  }
  vi.stubEnv("LINE_TALK_ENABLED", "false");
  const off = await f.create("Bot off"), page = await f.publish(off);
  expect(page.group).toBeUndefined();
  expect(await f.copies()).toEqual([]);
  expect(files.size).toBe(0);
});

test("no amount and no word of a priced page is in any LINE message", async () => {
  const f = await fixture(), id = await f.create("Card reader"), page = await f.publish(id, priced, []);
  expect(page.code, page.problems?.join()).toBeUndefined();
  expect(page.group).toEqual({ kind: "price", chat: "Shop group", accepts: true });

  // The page and its questions go out together.
  await f.share(id, page.pageId, "customer", { message: "Here is the price: 8,000 baht" });
  await f.send(MINUTE);
  expect(last()).toHaveLength(1);
  const price = JSON.stringify(last());
  expect(price).toContain(texts.priceReady);
  expect(price).toContain("openExternalBrowser=1");
  const ask = (await f.t.run(({ db }) => db.query("customerAsks").first()))!;
  // A reminder, what is open, when it is ready, the accepted price, the day and the status.
  await f.wait(25 * HOUR);
  vi.setSystemTime(MORNING + 48 * HOUR);
  await f.t.mutation(api.asks.remind, { token: TOKEN.owner, id: ask._id });
  await f.send(MINUTE);
  await f.say("status");
  await f.say("when?");
  await f.t.mutation(api.asks.answer, { token: TOKEN.customer, id: ask._id, answers: [{ questionId: "start", choices: ["yes"] }], requestId: "ok" });
  await f.send();
  await f.status(id, "in_progress");
  await f.send();
  await f.t.mutation(api.tickets.updatePlannedFor, { token: TOKEN.owner, id, plannedFor: addDays(bangkokDay(Date.now()), 4), expectedVersion: (await f.ticket(id)).version });
  await f.send();
  await f.status(id, "done");
  await f.send();

  // A price without questions of its own goes out as a reply with the page. So the words go nowhere either.
  const other = await f.create("Second reader"), plain = await f.publish(other, result(WORDS.title));
  await f.t.run(({ db }) => db.patch(plain.pageId, { priced: true }));
  await f.share(other, plain.pageId, "customer", { message: "It is 8,000 baht" });
  await f.send(MINUTE);
  expect(JSON.stringify(last())).toContain(texts.priceReady);

  const all = JSON.stringify(messages());
  expect(all).not.toMatch(/8,000|8000|baht|Card reader for|Start the reader work|OK, start|Reader fitting|Let us talk/i);
  expect(messages().filter(message => JSON.stringify(message).includes(texts.priceReady)).length).toBeGreaterThanOrEqual(4);
  expect(all).toContain(texts.priceAccepted);
  expect(pictures(messages())).toEqual([]);
  // A page made a price after its copies were made keeps them closed.
  for (const copy of await f.copies()) expect(await f.opens(f.address(copy.name))).toBe(false);
});

async function asked(audience: "customer" | "link" = "customer") {
  const f = await fixture(), id = await f.create("Card reader"), { pageId } = await f.publish(id, priced, []);
  await f.share(id, pageId, audience);
  await f.send(MINUTE);
  const ask = (await f.t.run(({ db }) => db.query("customerAsks").first()))!;
  line.pushMessages.mockClear();
  let sequence = 0;
  const answer = (choice: string) => f.t.mutation(api.asks.answer, { token: TOKEN.customer, id: ask._id, answers: [{ questionId: "start", choices: [choice] }], requestId: `answer-${++sequence}` });
  return { ...f, id, pageId, askId: ask._id, answer };
}

test("after the owner's OK the group reads that the price is accepted, without the amount", async () => {
  const f = await asked();
  await f.answer("yes");
  await f.send();
  expect(f.pushed()).toEqual([[{ words: [`POS-0001 Card reader\n${texts.priceAccepted}`], taps: {}, links: [] }]]);
  // Once said, changing it back and forth says it no second time.
  await f.answer("no");
  await f.answer("yes");
  await f.send();
  expect(line.pushMessages).toHaveBeenCalledOnce();
});

test("a no says nothing, and neither does a yes taken back before it went out", async () => {
  const f = await asked();
  await f.answer("no");
  await f.send();
  expect(line.pushMessages).not.toHaveBeenCalled();
  await f.answer("yes");
  await f.answer("no");
  await f.send();
  expect(line.pushMessages).not.toHaveBeenCalled();
});

test("a price accepted at night is said in the morning", async () => {
  const f = await asked();
  // Eleven at night in Bangkok.
  vi.setSystemTime(MORNING + 13 * HOUR);
  await f.answer("yes");
  await f.send();
  expect(line.pushMessages).not.toHaveBeenCalled();
  await f.send(9 * HOUR);
  expect(f.pushed()).toEqual([[{ words: [`POS-0001 Card reader\n${texts.priceAccepted}`], taps: {}, links: [] }]]);
});

/** A small clean JPEG, as the browser makes one of a ticked photo. */
const jpeg = async (width = 60, height = 80) => new Uint8Array(await sharp({ create: { width, height, channels: 3, background: "#1457ad" } }).jpeg().toBuffer()).buffer;
const LINES = { problem: "The drawer stayed shut", changed: "Replaced the lock" };

async function withPhotos(token = TOKEN.customer) {
  const f = await fixture(), id = await f.create("Drawer", token);
  const media = ["a", "b", "c", "d"].map(letter => ({ key: letter.repeat(32), name: `${letter}.jpg`, size: 10, type: "image/jpeg" }));
  await f.t.run(({ db }) => db.patch(id, { media: [...media, { key: "e".repeat(32), name: "e.mp4", size: 10, type: "video/mp4" }] }));
  const keys = media.map(file => file.key);
  const tick = async (mediaKey: string, bytes?: ArrayBuffer) => f.t.action(api.chat_pictures.addPhoto, { token: TOKEN.owner, ticketId: id, mediaKey, bytes: bytes ?? await jpeg() });
  const close = async (chosen?: string[]) => {
    const { eventId } = await f.t.mutation(api.tickets.updateTicketStatus, { token: TOKEN.owner, id, status: "done", expectedVersion: (await f.ticket(id)).version,
      closing: { ...LINES, ...(chosen ? { pictures: chosen } : {}) } }) as { eventId: Id<"ticketEvents"> };
    return eventId;
  };
  const undo = async (eventId: Id<"ticketEvents">) => f.t.mutation(api.tickets.undoTicketStatus, { token: TOKEN.owner, eventId, expectedVersion: (await f.ticket(id)).version });
  const copyUrl = async (mediaKey: string) => f.address((await f.copies()).find(copy => copy.mediaKey === mediaKey)!.name);
  return { ...f, id, keys, tick, close, undo, copyUrl };
}

test("the closing message carries the ticked photos, and no other photo has an open address", async () => {
  const f = await withPhotos(), [first, second, third] = f.keys;
  expect((await f.t.query(api.chat_pictures.photos, { token: TOKEN.owner, ticketId: f.id })).map(photo => photo.key)).toEqual(f.keys);
  for (const key of [first, second, third]) expect(await f.tick(key)).toBe(true);
  // Ticked twice is one copy.
  expect(await f.tick(first)).toBe(true);
  expect(await f.copies()).toHaveLength(3);
  // Nothing is chosen until the Ticket closes with it.
  for (const key of [first, second, third]) expect(await f.opens(await f.copyUrl(key))).toBe(false);

  await f.close([second, first]);
  await f.send();
  const urls = pictures(last());
  expect(urls).toEqual([await f.copyUrl(second), await f.copyUrl(first)]);
  for (const url of urls) expect(await f.opens(url)).toBe(true);
  // Ticked and unticked again: a copy, and no open address.
  expect(await f.opens(await f.copyUrl(third))).toBe(false);
  expect(JSON.stringify(last())).toContain("Replaced the lock");

  // What nothing came to use is removed after a day; what was sent stays.
  await f.wait(25 * HOUR);
  expect(await f.t.mutation(internal.chat_pictures.expire, {})).toBe(1);
  expect((await f.copies()).filter(copy => copy.state === "ready").map(copy => copy.mediaKey).sort()).toEqual([first, second]);
});

test("undo of the close within the waiting time sends nothing and leaves no copy", async () => {
  const f = await withPhotos(), [first] = f.keys;
  await f.tick(first);
  const eventId = await f.close([first]), url = await f.copyUrl(first);
  await f.wait(MINUTE);
  await f.undo(eventId);
  await f.send(5 * MINUTE);
  expect(line.pushMessages).not.toHaveBeenCalled();
  expect(await f.opens(url)).toBe(false);
  expect((await f.copies()).filter(copy => copy.state !== "gone")).toEqual([]);
  // The same close sent twice is one close.
  await f.tick(first);
  await f.close([first]);
  await f.send();
  expect(pictures(last())).toHaveLength(1);
});

test("a group hears about a Ticket without an owner, photos included", async () => {
  const f = await withPhotos(TOKEN.owner), [first] = f.keys;
  await f.tick(first);
  await f.close([first]);
  await f.send();
  expect(pictures(last())).toHaveLength(1);
});

test("only staff send a photo, only a clean small JPEG of a photo on the Ticket", async () => {
  const f = await withPhotos(), [first] = f.keys, bytes = await jpeg();
  await expect(f.t.action(api.chat_pictures.addPhoto, { token: TOKEN.customer, ticketId: f.id, mediaKey: first, bytes })).rejects.toThrow();
  const notes = new Uint8Array(await sharp({ create: { width: 10, height: 10, channels: 3, background: "#fff" } }).withExif({ IFD0: { Make: "A phone" } }).jpeg().toBuffer()).buffer;
  const png = new Uint8Array(await sharp({ create: { width: 10, height: 10, channels: 3, background: "#fff" } }).png().toBuffer()).buffer;
  for (const wrong of [notes, png, await jpeg(1025, 100), await jpeg(100, 1025), new ArrayBuffer(8)]) await expect(f.tick(first, wrong)).rejects.toThrow();
  for (const key of ["f".repeat(32), "e".repeat(32)]) await expect(f.tick(key)).rejects.toThrow();
  expect(files.size).toBe(0);
  // Nor can a close name anything else, or more than three.
  await expect(f.close(["f".repeat(32)])).rejects.toMatchObject({ data: { code: "CLOSING_INVALID" } });
  await expect(f.close(["e".repeat(32)])).rejects.toMatchObject({ data: { code: "CLOSING_INVALID" } });
  await expect(f.close(f.keys)).rejects.toMatchObject({ data: { code: "CLOSING_INVALID" } });
});

test("a chat with notices off, or a photo that could not be stored, gets the lines without pictures", async () => {
  const f = await withPhotos(), [first] = f.keys;
  await f.t.run(({ db }) => db.patch(f.chatId, { notify: "off" }));
  expect(await f.t.query(api.chat_pictures.photos, { token: TOKEN.owner, ticketId: f.id })).toEqual([]);
  expect(await f.tick(first)).toBe(true);
  expect(await f.copies()).toEqual([]);
  await f.t.run(({ db }) => db.patch(f.chatId, { notify: "own" }));
  storing = false;
  expect(await f.tick(first)).toBe(false);
  await f.close([first]);
  await f.send();
  expect(pictures(last())).toEqual([]);
  expect(JSON.stringify(last())).toContain("Replaced the lock");
});

test("deleting the Ticket deletes its copies", async () => {
  const f = await withPhotos(), [first] = f.keys;
  const { pageId } = await f.publish(f.id);
  await f.share(f.id, pageId, "customer");
  await f.tick(first);
  await f.close([first]);
  await f.send();
  expect(files.size).toBe(4);
  // The made-up photos have no stored files of their own, so the purge gets an empty list.
  await f.t.run(({ db }) => db.patch(f.id, { media: [] }));
  await f.t.mutation(api.tickets.archiveTicket, { token: TOKEN.owner, id: f.id, expectedVersion: (await f.ticket(f.id)).version });
  await f.t.run(({ db }) => db.patch(f.id, { archivedAt: Date.now() - ARCHIVE_RETENTION_MS }));
  vi.stubEnv("MEDIA_CLEANUP_ENABLED", "true");
  await f.t.mutation(internal.retention.claimPurges, {});
  for (let step = 0; step < 6; step++) await f.send(MINUTE);
  expect(await f.t.run(({ db }) => db.get(f.id))).toBeNull();
  expect(await f.copies()).toEqual([]);
  expect(files.size).toBe(0);
});
