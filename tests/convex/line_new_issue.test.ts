// What goes with an issue the bot opens or adds to: the photos sent with the message, and whether work
// can go on. The AI and the app's file store are fakes behind the real requests.
import { createHmac } from "node:crypto";
import sharp from "sharp";
import { afterEach, beforeEach, expect, test, vi, type Mock } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { lineAiModels } from "../../convex/adapters/line_ai_provider";
import { sealLineAiKey } from "../../convex/domain/line_ai_settings";
import type { LineChoice } from "../../shared/line-choice";
import { lineTexts, type LineMessage } from "../../shared/line-messages";
import { makeReceipt } from "../../shared/media-pass";
import { HOUR, lineTalkSetup, MINUTE, MORNING } from "./line-talk-fixture";
import { MEDIA_ENV } from "./media-fixture";
import { TOKEN } from "./ticket-routing-fixture";

const line = vi.hoisted(() => ({ pushMessages: vi.fn(), replyMessages: vi.fn(), member: vi.fn(), quota: vi.fn(), getContent: vi.fn() }));
vi.mock("../../convex/adapters/line", async original => ({
  ...await original<typeof import("../../convex/adapters/line")>(), createLine: () => line,
}));

const base = lineTalkSetup(line);
const texts = lineTexts.en;
const worker = vi.fn();
/** A phone photo: larger than a screen, and it says where it was taken. */
let photo: { bytes: Uint8Array; mimeType: string };
/** What the file store got, by the path under `/u/`. */
const stored = new Map<string, Uint8Array>();
let takes = true;
/** Runs while the first photo is on its way. */
let onUpload: (() => unknown) | undefined;
let says: Partial<LineChoice> = {};

beforeEach(async () => {
  stored.clear();
  takes = true;
  onUpload = undefined;
  says = { intent: "report", title: "Printer stopped" };
  vi.stubEnv("LINE_AI_ENABLED", "true");
  for (const [name, value] of Object.entries(MEDIA_ENV)) vi.stubEnv(name, value);
  const jpeg = await sharp({ create: { width: 2400, height: 1600, channels: 3, background: { r: 190, g: 40, b: 40 } } })
    .jpeg().withExif({ IFD0: { Model: "Synthetic Phone" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "13/1 45/1 0/1" } }).toBuffer();
  photo = { bytes: new Uint8Array(jpeg), mimeType: "image/jpeg" };
  worker.mockImplementation(async (url: string, init: RequestInit) => {
    if (url.startsWith(`${MEDIA_ENV.MEDIA_FILES_URL}/u/`)) {
      const path = new URL(url).pathname.slice("/u/".length), key = path.split("/")[0];
      const during = onUpload;
      onUpload = undefined;
      await during?.();
      if (!takes) return new Response(null, { status: 422 });
      stored.set(path, new Uint8Array(await new Response(init.body).arrayBuffer()));
      return Response.json({ receipt: await makeReceipt(MEDIA_ENV.MEDIA_FILES_SECRET, key) });
    }
    const content = JSON.stringify({ intent: "skip", ref: null, answerId: null, period: null, title: null, summary: null, points: [], sure: true, ...says });
    return Response.json({ choices: [{ finish_reason: "stop", message: { role: "assistant", content } }] });
  });
  vi.stubGlobal("fetch", worker);
});
afterEach(() => { vi.unstubAllGlobals(); });

async function setup() {
  const f = await base();
  const { t, chatId, projectId, joinedAt } = f;
  let bot = 0;
  const name = async (_to: string, sent: LineMessage[]) => ({ ids: sent.map(() => `bot-${++bot}`) });
  (line.pushMessages as Mock).mockImplementation(name);
  (line.replyMessages as Mock).mockImplementation(name);
  line.getContent.mockImplementation(async () => photo);
  const keyCipher = await sealLineAiKey(projectId, "openrouter", "synthetic-openrouter-key");
  await t.run(({ db }) => db.insert("lineAiConnections", {
    projectId, provider: "openrouter", model: lineAiModels.openrouter, keyCipher, keyHint: "-key", enabled: true,
    revision: 1, authorizationRevision: 1, testedAt: MORNING - HOUR, updatedAt: MORNING - HOUR,
  }));
  await t.mutation(api.line.setAssistantEnabled, { chatId, token: TOKEN.owner, joinedAt, enabled: true, itself: true });
  await f.wait();
  await f.wait();
  line.pushMessages.mockClear();

  /** One event as LINE sends it, without waiting for what follows. */
  const post = async (event: object, id: string, userId = "Usom") => {
    const body = JSON.stringify({ destination: "Ubot", events: [{
      timestamp: Date.now(), webhookEventId: id, replyToken: `token-${id}`, mode: "active", source: { type: "group", groupId: "Cgroup", userId }, ...event,
    }] });
    await t.fetch("/line/webhook/fixture", { method: "POST", body, headers: { "x-line-signature": createHmac("sha256", "synthetic-line-channel-secret").update(body).digest("base64") } });
  };
  const file = async (id: string, type = "image", userId = "Usom") => {
    await post({ type: "message", message: { id, type, contentProvider: { type: "line" } } }, `event-${id}`, userId);
    await f.wait();
  };
  const unsend = (messageId: string) => post({ type: "unsend", unsend: { messageId } }, `unsend-${messageId}`);
  let said = 0;
  const words = async (text: string, id = `words-${++said}`) => {
    await post({ type: "message", message: { id, type: "text", text: `@POS Help ${text}`, mention: { mentionees: [{ type: "user", index: 0, length: 9, userId: "Ubot", isSelf: true }] } } }, `event-${id}`);
    await f.wait();
  };
  /** Lets the bot read, act and copy: it waits a moment for a file first. */
  const read = async () => { for (const ms of [16_000, 5, 5, 5]) await f.wait(ms); };
  const tickets = () => t.run(({ db }) => db.query("tickets").collect());
  const opened = async () => (await tickets()).at(-1)!;
  const answers = () => f.replied().map(sent => sent[0]);
  const everything = () => [...f.replied(), ...f.pushed()].flatMap(sent => sent.flatMap(message => message.words));
  const events = async (ticketId: string) => (await t.run(({ db }) => db.query("ticketEvents").collect())).filter(event => event.ticketId === ticketId).map(event => event.action);
  /** Who was reminded, once for each line in their inbox. */
  const nudges = async () => (await t.run(({ db }) => db.query("staffInbox").collect())).filter(item => item.kind === "cannot_work").map(item => item.staffId);
  /** LINE's id of the bot's last message. */
  const latest = () => `bot-${bot}`;
  return { ...f, latest, post, file, unsend, words, read, tickets, opened, answers, everything, events, nudges };
}

test("photos sent with a new issue go on it, cut to size and with nothing about the phone or the place", async () => {
  const f = await setup();
  await f.file("before-1");
  await f.file("other-person", "image", "Uother");
  await f.words("the printer stopped");
  await f.file("after-1");
  await f.file("film-1", "video");
  await f.read();

  const ticket = await f.opened();
  expect(ticket.media.map(file => file.type.startsWith("image/"))).toEqual([true]);
  // Two files a message is the limit of today: the photo before and the one after. The third is not read.
  expect(line.getContent.mock.calls.map(([id]) => id)).not.toContain("other-person");
  const bytes = stored.get(ticket.media[0].key)!;
  const meta = await sharp(Buffer.from(bytes)).metadata();
  expect(meta.width).toBeLessThanOrEqual(1920);
  expect(meta.exif).toBeUndefined();
  expect(stored.has(`${ticket.media[0].key}/small`)).toBe(true);
});

/** The team writes on the issue, and somebody in the group replies to that message with a photo. */
async function photoReply(f: Awaited<ReturnType<typeof setup>>, ticketId: Id<"tickets">, before: () => unknown) {
  await f.reply(ticketId, "We are looking at it.");
  await f.wait(MINUTE);
  await f.wait();
  const about = f.latest();
  await before();
  says = { intent: "add", ref: "POS-0001", sure: false };
  await f.post({ type: "message", message: { id: "reply-1", type: "text", quotedMessageId: about, text: "it looks like this" } }, "event-reply-1");
  await f.wait();
  await f.file("photo-1");
  await f.read();
}

test("a photo sent with a reply the bot saves goes on that issue", async () => {
  const f = await setup();
  const ticketId = await f.create("Printer stopped");
  await photoReply(f, ticketId, () => {});
  expect((await f.ticket(ticketId)).media).toHaveLength(1);
});

test("a photo sent with words for a closed issue waits for the yes that reopens it", async () => {
  const f = await setup();
  const ticketId = await f.create("Printer stopped");
  await photoReply(f, ticketId, async () => {
    await f.status(ticketId, "done");
    await f.wait(MINUTE);
    await f.wait();
  });
  expect((await f.ticket(ticketId)).media).toEqual([]);
  const yes = f.replied().flat().map(message => message.taps[texts.openYes]).find(Boolean)!;
  await f.tap(yes);
  await f.read();
  expect((await f.ticket(ticketId)).status).not.toBe("done");
  expect((await f.ticket(ticketId)).media).toHaveLength(1);
});

test("a video is left out, and both the Ticket and the bot say so", async () => {
  const f = await setup();
  await f.words("the printer stopped");
  await f.file("photo-1");
  await f.file("film-1", "video");
  await f.read();

  const ticket = await f.opened();
  expect(ticket.media).toHaveLength(1);
  expect(ticket.filesMissed).toBe(1);
  expect(f.answers()[0].words).toContain(texts.fileLeftOut);
  expect(f.everything().filter(text => text.includes(texts.fileLeftOut))).toHaveLength(1);
  const detail = await f.t.query(api.tickets.getTicket, { token: TOKEN.customer, id: ticket._id });
  expect(detail).toMatchObject({ filesMissed: 1 });
  expect((await f.events(ticket._id)).filter(action => action === "media_attached")).toHaveLength(1);
});

test("photos go with words added to an issue", async () => {
  const f = await setup();
  const ticketId = await f.create("Printer stopped");
  says = { intent: "add", ref: "POS-0001" };
  await f.words("here is how it looks POS-1");
  await f.file("photo-1");
  await f.read();
  expect((await f.ticket(ticketId)).media).toHaveLength(1);
  expect((await f.tickets())).toHaveLength(1);
});

test.each(["the photo", "the message"])("when %s is unsent before the copy is done, no file goes", async what => {
  const f = await setup();
  onUpload = () => f.unsend(what === "the photo" ? "photo-1" : "words-1");
  await f.words("the printer stopped", "words-1");
  await f.file("photo-1");
  await f.read();
  const ticket = await f.opened();
  expect(ticket.media).toEqual([]);
  expect(ticket.filesMissed).toBeUndefined();
  expect(await f.t.run(({ db }) => db.query("lineFileCopies").collect())).toEqual([]);
});

test("a photo unsent before the bot has read the message is never taken", async () => {
  const f = await setup();
  await f.words("the printer stopped");
  await f.file("photo-1");
  await f.unsend("photo-1");
  await f.read();
  expect((await f.opened()).media).toEqual([]);
  expect(line.getContent).not.toHaveBeenCalled();
});

test("an issue that becomes restricted while a photo is on its way gets none, and the chat hears nothing of it", async () => {
  const f = await setup();
  onUpload = async () => {
    const ticket = await f.opened();
    await f.t.run(({ db }) => db.patch(ticket._id, { routingClassification: { restricted: true, reviewed: true } }));
  };
  await f.words("the printer stopped");
  await f.file("photo-1");
  await f.read();
  expect((await f.opened()).media).toEqual([]);
  expect(f.everything().filter(text => text.includes(texts.fileLeftOut))).toEqual([]);
});

test.each(["LINE", "the file store"])("when %s fails, the issue stays and says one file short, once in the chat", async broken => {
  const f = await setup();
  if (broken === "LINE") line.getContent.mockRejectedValue(new Error("LINE_CONTENT_EXPIRED"));
  else takes = false;
  await f.words("the printer stopped");
  await f.file("photo-1");
  await f.file("photo-2");
  await f.read();

  const ticket = await f.opened();
  expect(ticket).toMatchObject({ title: "Printer stopped", media: [], filesMissed: 2 });
  expect(f.everything().filter(text => text.includes(texts.fileLeftOut))).toHaveLength(1);
});

test("a copy that never ran is counted as left out", async () => {
  const f = await setup();
  const ticketId = await f.create("Printer stopped");
  const copyId = await f.t.run(async ({ db }) => {
    const { _id: sessionId } = (await db.query("sessionAdmissions").first())!;
    return db.insert("lineFileCopies", {
      chatId: f.chatId, joinedAt: f.joinedAt, botId: f.botId, projectId: f.projectId, ticketId, textMessageId: "words-1",
      files: [{ messageId: "photo-1", type: "image" }], sessionId, customerId: f.customerId, told: false, createdAt: Date.now(),
    });
  });
  await f.t.mutation(internal.line_files.giveUp, { copyId });
  await f.wait();
  expect((await f.ticket(ticketId)).filesMissed).toBe(1);
  expect(f.everything().filter(text => text.includes(texts.fileLeftOut))).toHaveLength(1);
});

/** The bot has opened an issue and asked. */
async function asked() {
  const f = await setup();
  await f.words("the printer stopped");
  await f.read();
  const answer = f.answers()[0];
  return { ...f, answer, ticketId: (await f.opened())._id, yes: answer.taps[texts.workYes], no: answer.taps[texts.workNo] };
}

test("No makes the issue urgent and reminds the team once, however often and by whomever it is tapped", async () => {
  const f = await asked();
  expect(f.answer.words).toEqual(expect.arrayContaining([texts.sentToTeam, texts.canWork]));
  await f.tap(f.no);
  await f.tap(f.no);
  await f.tap(f.no, "Uother");
  await f.tap(f.yes, "Uother");

  expect((await f.ticket(f.ticketId)).urgencyScore).toBe(90);
  const reminded = await f.nudges();
  expect(reminded.length).toBeGreaterThan(0);
  expect(new Set(reminded).size).toBe(reminded.length);
  expect((await f.events(f.ticketId)).filter(action => action === "cannot_work" || action === "can_work")).toEqual(["cannot_work"]);
  expect(f.everything().filter(text => text.includes(texts.workTold))).toHaveLength(1);
  const history = await f.t.query(api.tickets.pageTicketActivity, { token: TOKEN.customer, id: f.ticketId, paginationOpts: { numItems: 30, cursor: null } });
  expect(history.page.map(event => event.action)).toContain("cannot_work");
  expect(history.page.map(event => event.action)).not.toContain("urgency_changed");

  // Writing more does not take the reminder away.
  says = { intent: "add", ref: "POS-0001" };
  await f.words("it is still broken");
  await f.read();
  const inbox = await f.t.query(api.staff_inbox.page, { token: TOKEN.primary, projectId: f.projectId, paginationOpts: { numItems: 50, cursor: null } });
  expect(inbox.page.map(item => item.kind)).toContain("cannot_work");
});

test("Yes is written in the history and changes nothing else", async () => {
  const f = await asked();
  await f.tap(f.yes);
  await f.tap(f.no);
  expect((await f.ticket(f.ticketId)).urgencyScore).toBeUndefined();
  expect(await f.nudges()).toEqual([]);
  expect((await f.events(f.ticketId)).filter(action => action.endsWith("_work"))).toEqual(["can_work"]);
});

test.each([["set", [40]], ["set and taken off", [40, undefined]]] as const)("No leaves an urgency that staff %s", async (_how, scores) => {
  const f = await asked();
  for (const urgencyScore of scores) {
    await f.t.mutation(api.tickets.updateUrgencyScore, { token: TOKEN.owner, id: f.ticketId, urgencyScore, expectedVersion: (await f.ticket(f.ticketId)).version });
  }
  await f.tap(f.no);
  expect((await f.ticket(f.ticketId)).urgencyScore).toBe(scores.at(-1));
  expect(await f.nudges()).not.toEqual([]);
});

test("the question is over after a day, and on a closed or restricted issue or in another chat it does nothing", async () => {
  const late = await asked();
  vi.setSystemTime(Date.now() + 24 * HOUR);
  await late.tap(late.no);
  expect((await late.ticket(late.ticketId)).urgencyScore).toBeUndefined();
  expect(late.everything().at(-1)).toContain(texts.closed);

  const count = () => late.everything().length;
  let before = count();
  await late.tap(late.no, "Usom", "Cother");
  expect(count()).toBe(before);
  await late.t.run(({ db }) => db.patch(late.ticketId, { routingClassification: { restricted: true, reviewed: true } }));
  before = count();
  await late.tap(late.no);
  expect(count()).toBe(before);
  expect(await late.nudges()).toEqual([]);
});

test("a closed issue is not made urgent", async () => {
  const f = await asked();
  await f.status(f.ticketId, "done");
  await f.wait(MINUTE);
  await f.tap(f.no);
  expect((await f.ticket(f.ticketId)).urgencyScore).toBeUndefined();
  expect(await f.nudges()).toEqual([]);
});

test("at night a tap is answered and the team reminded at once", async () => {
  const f = await asked();
  vi.setSystemTime(Date.UTC(2026, 10, 20, 16));
  await f.tap(f.no);
  expect(f.everything().at(-1)).toContain(texts.workTold);
  expect(await f.nudges()).not.toEqual([]);
});

test("a Project asks in its own words, or not at all", async () => {
  const f = await setup();
  await f.t.mutation(api.line_work.save, { token: TOKEN.owner, projectId: f.projectId, off: false, en: "Is the shop open?" });
  await f.words("the printer stopped");
  await f.read();
  expect(f.answers()[0].words).toContain("Is the shop open?");

  await f.t.mutation(api.line_work.save, { token: TOKEN.owner, projectId: f.projectId, off: true, en: "Is the shop open?" });
  await f.words("the card reader stopped");
  await f.read();
  expect(f.answers()[1].taps).toEqual({});
  expect(f.answers()[1].words.join("\n")).toContain(texts.sentToTeam);
});

test("the words are one short line without a price, saved by staff only", async () => {
  const f = await setup();
  const save = (token: string, en: string) => f.t.mutation(api.line_work.save, { token, projectId: f.projectId, off: false, en });
  for (const bad of ["x".repeat(81), "two\nlines", "Pay 500 baht to go on?"]) await expect(save(TOKEN.owner, bad)).rejects.toThrow("INVALID_INPUT");
  await expect(save(TOKEN.customer, "Is the shop open?")).rejects.toThrow();
  await save(TOKEN.owner, "   ");
  expect(await f.t.query(api.line_work.get, { token: TOKEN.owner, projectId: f.projectId })).toEqual({ off: false });
});

/** A fixed issue seems to be back, with a photo: the bot has asked whether it is the same, and the words wait. */
async function back(also: string[] = []) {
  const f = await setup();
  const ticketId = await f.create("Printer stopped");
  await f.status(ticketId, "done");
  await f.wait(3 * MINUTE);
  await f.wait();
  says = { intent: "again", ref: "POS-0001" };
  await f.words("the printer stopped again", "words-back");
  await f.file("photo-1");
  for (const id of also) await f.file(id, "video");
  await f.read();
  const taps = f.replied().at(-1)![0].taps;
  const held = async () => (await f.t.run(({ db }) => db.query("lineReopens").collect()))[0];
  const asks = () => f.t.run(({ db }) => db.query("lineWorkAsks").collect());
  const said = () => f.everything().filter(text => text.includes(texts.fileLeftOut));
  const tapped = async (data: string) => { await f.tap(data); await f.read(); };
  return { ...f, ticketId, yes: taps[texts.sameYes], no: taps[texts.sameNo], held, asks, said, tapped };
}

test("No, something new takes the message's photos along and asks whether work can go on, at the tap", async () => {
  const f = await back();
  // Nothing before the tap: no new issue, no copy and no question.
  expect(await f.held()).toMatchObject({ files: [{ messageId: "photo-1", type: "image" }] });
  expect(await f.asks()).toEqual([]);
  expect((await f.ticket(f.ticketId)).media).toEqual([]);

  await f.tapped(f.no);
  const made = await f.opened();
  expect(made._id).not.toBe(f.ticketId);
  expect(made.media).toHaveLength(1);
  expect((await f.ticket(f.ticketId)).media).toEqual([]);
  expect(await f.asks()).toMatchObject([{ ticketId: made._id }]);
  expect(f.answers().at(-1)!.words).toEqual([`POS-0002 ${made.title}`, texts.sentToTeam, texts.canWork, texts.workYes, texts.workNo]);
  expect((await f.held()).files).toBeUndefined();

  await f.tapped(f.no);
  expect(await f.tickets()).toHaveLength(2);
  expect((await f.opened()).media).toHaveLength(1);
});

test("Yes, the same puts the photos on the issue that is opened again, and does not ask", async () => {
  const f = await back(["film-1"]);
  await f.tapped(f.yes);
  const ticket = await f.ticket(f.ticketId);
  expect(ticket.status).not.toBe("done");
  expect(ticket.media).toHaveLength(1);
  expect(ticket.filesMissed).toBe(1);
  expect(await f.asks()).toEqual([]);
  expect(f.answers().at(-1)!.words.join("\n")).toContain(texts.fileLeftOut);
  expect(f.said()).toHaveLength(1);
  expect(await f.tickets()).toHaveLength(1);
});

test("Yes on an issue opened meanwhile adds the words and the photos", async () => {
  const f = await back();
  await f.status(f.ticketId, "in_progress");
  await f.tapped(f.yes);
  expect((await f.ticket(f.ticketId)).media).toHaveLength(1);
});

test.each(["yes", "no"] as const)("a photo LINE no longer has when %s is tapped is counted as left out, and said once", async which => {
  const f = await back();
  line.getContent.mockRejectedValue(new Error("LINE_CONTENT_GONE"));
  await f.tapped(f[which]);
  await f.wait(MINUTE);
  const ticket = which === "yes" ? await f.ticket(f.ticketId) : await f.opened();
  expect(ticket.media).toEqual([]);
  expect(ticket.filesMissed).toBe(1);
  expect(f.said()).toHaveLength(1);
});

test("unsending the words takes their photos with them", async () => {
  const f = await back();
  await f.unsend("words-back");
  await f.wait();
  expect((await f.held()).files).toBeUndefined();
  await f.tapped(f.no);
  expect(await f.tickets()).toHaveLength(1);
  expect((await f.ticket(f.ticketId)).media).toEqual([]);
  expect(await f.t.run(({ db }) => db.query("lineFileCopies").collect())).toEqual([]);
});

test.each(["yes", "no"] as const)("a photo and a video unsent while the words wait are neither taken nor counted on %s", async which => {
  const f = await back(["film-1"]);
  await f.unsend("photo-1");
  await f.unsend("film-1");
  await f.wait();
  line.getContent.mockClear();
  await f.tapped(f[which]);
  const ticket = which === "yes" ? await f.ticket(f.ticketId) : await f.opened();
  expect(ticket.media).toEqual([]);
  expect(ticket.filesMissed).toBeUndefined();
  expect(line.getContent).not.toHaveBeenCalled();
  expect(f.said()).toEqual([]);
});

test("words that go to staff keep their files: nothing is copied or erased", async () => {
  const f = await setup();
  await f.t.run(({ db }) => db.patch(f.chatId, { allowCreate: false }));
  await f.words("the printer stopped");
  await f.file("photo-1");
  await f.read();
  const [intake] = await f.t.run(({ db }) => db.query("lineAiIntakes").collect());
  expect(intake).toMatchObject({ state: "draft", files: [{ messageId: "photo-1", type: "image" }] });
  expect(await f.tickets()).toEqual([]);
  expect(await f.t.run(({ db }) => db.query("lineFileCopies").collect())).toEqual([]);
  expect(stored.size).toBe(0);
});
