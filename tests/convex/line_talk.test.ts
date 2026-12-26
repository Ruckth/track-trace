import { createHmac } from "node:crypto";
import { beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { sealLineSecret } from "../../convex/line_crypto";
import { lineTexts, type LineMessage } from "../../shared/line-messages";
import { fixtures } from "./identity-harness";
import { routingFixture, setupRoutingTestClock, TOKEN } from "./ticket-routing-fixture";

const line = vi.hoisted(() => ({ pushMessages: vi.fn(), replyMessages: vi.fn(), member: vi.fn(), quota: vi.fn() }));
vi.mock("../../convex/adapters/line", async original => ({
  ...await original<typeof import("../../convex/adapters/line")>(), createLine: () => line,
}));

setupRoutingTestClock();
/** Ten in the morning in Bangkok. */
const MORNING = Date.UTC(2026, 10, 20, 3);
const MINUTE = 60_000, HOUR = 60 * MINUTE;
const secret = "synthetic-line-channel-secret", texts = lineTexts.en;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("LINE_SECRETS_KEY", Buffer.alloc(32, 1).toString("base64"));
  vi.stubEnv("LINE_TALK_ENABLED", "true");
  vi.stubEnv("TICKET_APP_ORIGINS", "https://app.example");
  vi.stubEnv("CONVEX_SITE_URL", "https://site.example");
  line.pushMessages.mockResolvedValue("accepted");
  line.replyMessages.mockResolvedValue("accepted");
  line.member.mockResolvedValue({ displayName: "Som" });
  line.quota.mockResolvedValue({ limit: 300, used: 12 });
});

/** The words of a message and the taps it offers, in the order they stand. */
function read(message: LineMessage) {
  const words: string[] = [], taps: Record<string, string> = {}, links: string[] = [];
  const walk = (part: unknown) => {
    if (!part || typeof part !== "object") return;
    const { text, action, contents } = part as { text?: string; action?: { type: string; label: string; data: string; uri: string }; contents?: unknown[] };
    if (text) words.push(text);
    if (action?.type === "postback") taps[action.label] = action.data;
    if (action?.type === "uri") links.push(action.uri);
    contents?.forEach(walk);
  };
  if (message.type === "text") words.push(message.text);
  else walk(message.contents.body);
  return { words, taps, links };
}

async function setup() {
  const f = await routingFixture(), { t, projectId, customerId } = f;
  const [secretCipher, tokenCipher] = await Promise.all([sealLineSecret(secret), sealLineSecret("synthetic-line-access-token")]);
  const joinedAt = MORNING - HOUR;
  const { botId, chatId } = await t.run(async ({ db }) => {
    const botId = await db.insert("lineBots", {
      projectId, name: "POS Help", lineUserId: "Ubot", basicId: "@pos", displayName: "POS Help", locale: "en", state: "active", webhookSlug: "fixture",
      signatureFailures: 0, secretCipher, tokenCipher, secretHint: "cret", tokenHint: "oken", allowDirectChats: false, createdAt: joinedAt, updatedAt: joinedAt,
    });
    const chat = { projectId, botId, kind: "group" as const, state: "active" as const, notify: "own" as const, allowCreate: true, joinedAt, lastEventAt: joinedAt };
    const chatId = await db.insert("lineChats", { ...chat, lineChatId: "Cgroup", name: "Shop group", ownerCustomerId: customerId });
    await db.insert("lineChats", { ...chat, lineChatId: "Cother", name: "Other shop" });
    return { botId, chatId };
  });
  let sequence = 0;
  const ticket = async (id: Id<"tickets">) => (await t.run(({ db }) => db.get(id)))!;
  /** A Ticket that came from the group. */
  const create = async (title: string, token = TOKEN.customer, classification?: { restricted: boolean }) => {
    const ticketId = await f.create(title, token, classification);
    await t.run(async ({ db }) => {
      const { ticketNumber } = (await db.get(ticketId))!;
      await db.insert("lineAiTicketLinks", { projectId, chatId, joinedAt, ticketId, ticketNumber, told: "sent" });
    });
    return ticketId;
  };
  const wait = async (ms = 5) => {
    await vi.advanceTimersByTimeAsync(ms);
    await t.finishInProgressScheduledFunctions();
  };
  const status = async (id: Id<"tickets">, next: Doc<"tickets">["status"]) =>
    await t.mutation(api.tickets.updateTicketStatus, { token: TOKEN.owner, id, status: next, expectedVersion: (await ticket(id)).version });
  const reply = (id: Id<"tickets">, body: string, extra: object = {}) =>
    t.mutation(api.conversations.send, { token: TOKEN.owner, id, body, requestReply: false, requestId: `reply-${++sequence}`, ...extra });
  const yesNo = async (ticketId: Id<"tickets">, prompt: string) =>
    (await t.mutation(api.asks.sendYesNo, { token: TOKEN.owner, ticketId, prompt, requestId: `ask-${++sequence}` })).id;
  const receive = async (event: object, id = `event-${++sequence}`, lineChatId = "Cgroup") => {
    const body = JSON.stringify({ destination: "Ubot", events: [{
      timestamp: Date.now(), webhookEventId: id, replyToken: `token-${id}`, mode: "active", source: { type: "group", groupId: lineChatId, userId: "Usom" }, ...event,
    }] });
    const response = await t.fetch("/line/webhook/fixture", { method: "POST", body, headers: { "x-line-signature": createHmac("sha256", secret).update(body).digest("base64") } });
    expect(response.status).toBe(200);
    await wait();
    await wait();
  };
  const tap = (data: string, userId = "Usom", lineChatId = "Cgroup", id?: string) =>
    receive({ type: "postback", postback: { data }, source: { type: "group", groupId: lineChatId, userId } }, id, lineChatId);
  const say = (text: string, tag = "@POS Help") => receive({ type: "message", message: {
    id: `message-${++sequence}`, type: "text", text: `${tag} ${text}`.trim(),
    mention: { mentionees: [{ type: "user", index: 0, length: tag.length, userId: "Ubot", isSelf: true }] },
  } });
  const sent = (mock: typeof line.pushMessages) => mock.mock.calls.map(([, messages]) => (messages as LineMessage[]).map(read));
  const pushed = () => sent(line.pushMessages), replied = () => sent(line.replyMessages);
  vi.setSystemTime(MORNING);
  return { ...f, botId, chatId, joinedAt, ticket, create, wait, status, reply, yesNo, receive, tap, say, pushed, replied };
}

test("changes that follow each other reach the group as one message, and only when they are news", async () => {
  const f = await setup();
  const printer = await f.create("Printer offline"), dates = await f.create("Dates are wrong");
  vi.setSystemTime(MORNING);
  await f.status(printer, "acknowledged");
  await f.wait(MINUTE);
  await f.status(dates, "in_progress");
  expect(line.pushMessages).not.toHaveBeenCalled();
  await f.wait(MINUTE + 10);
  await f.wait();
  expect(f.pushed()).toEqual([[
    { words: [`POS-0001 Printer offline\n${texts.working}`], taps: {}, links: [] },
    { words: [`POS-0002 Dates are wrong\n${texts.working}`], taps: {}, links: [] },
  ]]);
  expect(line.pushMessages.mock.calls[0][0]).toBe("Cgroup");
  // The same to a customer, and something that was undone, say nothing.
  await f.status(printer, "in_progress");
  const { eventId } = await f.status(dates, "done") as { eventId: Id<"ticketEvents"> };
  await f.t.mutation(api.tickets.undoTicketStatus, { token: TOKEN.owner, eventId, expectedVersion: (await f.ticket(dates)).version });
  await f.wait(5 * MINUTE);
  await f.wait();
  expect(line.pushMessages).toHaveBeenCalledOnce();
});

test("a status waits for the morning, and a reply does not", async () => {
  const f = await setup(), id = await f.create("Printer offline");
  // 22:30 in Bangkok.
  vi.setSystemTime(Date.UTC(2026, 10, 20, 15, 30));
  await f.status(id, "in_progress");
  await f.wait(HOUR);
  expect(line.pushMessages).not.toHaveBeenCalled();
  await f.reply(id, "Please keep the printer on tonight.");
  await f.wait(21_000);
  await f.wait();
  expect(f.pushed()).toEqual([[expect.objectContaining({ words: ["POS-0001 Printer offline\nPlease keep the printer on tonight."] })]]);
  await f.wait(9 * HOUR);
  await f.wait();
  expect(new Date(Date.now()).getUTCHours()).toBe(1);
  expect(f.pushed()[1]).toEqual([expect.objectContaining({ words: [`POS-0001 Printer offline\n${texts.working}`] })]);
});

test("a chat hears only of its own Tickets, and nothing while the switch is off", async () => {
  const f = await setup();
  const secretTicket = await f.create("Wages are wrong", TOKEN.customer, { restricted: true });
  const elsewhere = await f.t.mutation(fixtures.customer, { username: "someoneelse", projectIds: [f.projectId] });
  const foreign = await f.create("Somebody else", elsewhere.session), own = await f.create("Printer offline");
  vi.setSystemTime(MORNING);
  for (const id of [secretTicket, foreign]) { await f.status(id, "in_progress"); await f.reply(id, "Private words"); }
  await f.wait(3 * MINUTE);
  await f.t.run(({ db }) => db.patch(f.chatId, { notify: "off" }));
  await f.status(own, "in_progress");
  await f.wait(3 * MINUTE);
  await f.t.run(({ db }) => db.patch(f.chatId, { notify: "own" }));
  vi.stubEnv("LINE_TALK_ENABLED", "false");
  await f.reply(own, "Still quiet");
  await f.say("status");
  await f.wait(3 * MINUTE);
  expect(line.pushMessages).not.toHaveBeenCalled();
  expect(line.replyMessages).not.toHaveBeenCalled();
  expect(await f.t.run(({ db }) => db.query("lineNews").collect())).toEqual([]);
  expect(await f.t.query(api.line_news.forTicket, { token: TOKEN.owner, ticketId: own })).toBeNull();
});

test("without a customer the group hears only the status, and more news than fits goes in two requests", async () => {
  const f = await setup(), unowned = await f.create("Opened by staff", TOKEN.owner);
  const owned = [];
  for (const title of ["One", "Two", "Three", "Four", "Five", "Six"]) owned.push(await f.create(title));
  vi.setSystemTime(MORNING);
  await f.status(unowned, "in_progress");
  await f.wait(3 * MINUTE);
  await f.wait();
  expect(f.pushed()).toEqual([[expect.objectContaining({ words: [`POS-0001 Opened by staff\n${texts.working}`] })]]);
  expect(await f.t.query(api.line_news.forTicket, { token: TOKEN.owner, ticketId: unowned })).toEqual({ chat: "Shop group", statusOnly: true, missed: null });
  line.pushMessages.mockClear();
  for (const id of owned) await f.reply(id, "Which printer?");
  await f.wait(21_000);
  for (const ms of [5, 1_100, 5, 5]) await f.wait(ms);
  expect(f.pushed().map(messages => messages.length)).toEqual([5, 1]);
  expect(new Set(f.pushed().flat().map(message => message.words[0].split(" ")[0])).size).toBe(6);
});

test("a tap in the group answers a question, once, under the name of who tapped", async () => {
  const f = await setup(), id = await f.create("Printer offline");
  vi.setSystemTime(MORNING);
  const askId = await f.yesNo(id, "Does it print now?");
  await f.wait(21_000);
  await f.wait();
  const [[question]] = f.pushed();
  expect(question.words).toEqual(["POS-0001 Printer offline", "Does it print now?", "Yes", "No", texts.unsure]);
  const ask = () => f.t.query(api.asks.get, { token: TOKEN.owner, id: askId });

  // The same button in a chat that has nothing to do with it.
  await f.tap(question.taps.Yes, "Ustranger", "Cother");
  expect(await ask()).toMatchObject({ state: "open" });
  expect(line.replyMessages).not.toHaveBeenCalled();

  await f.tap(question.taps.Yes, "Usom", "Cgroup", "tap-1");
  expect(await ask()).toMatchObject({ state: "answered", answers: [{ questionId: "q1", choices: ["yes"] }], lineName: "Som" });
  expect(line.member).toHaveBeenCalledWith("group", "Cgroup", "Usom");
  expect(line.replyMessages).toHaveBeenCalledWith("token-tap-1", [{ type: "text", text: `POS-0001 ${texts.saved("Yes")}` }]);
  // LINE delivers it again, and somebody taps the same again.
  await f.tap(question.taps.Yes, "Usom", "Cgroup", "tap-1");
  await f.tap(question.taps.Yes, "Unok");
  expect(line.replyMessages).toHaveBeenCalledOnce();

  // The group changes its mind.
  line.member.mockResolvedValue({ displayName: "Nok" });
  await f.tap(question.taps[texts.unsure], "Unok");
  expect(await ask()).toMatchObject({ answers: [{ choices: ["unsure"] }], lineName: "Nok" });
  expect(await f.t.query(api.asks.get, { token: TOKEN.customer, id: askId })).not.toHaveProperty("lineName");

  // An answer given in the app stands.
  await f.t.mutation(api.asks.answer, { token: TOKEN.customer, id: askId, answers: [{ questionId: "q1", choices: ["no"] }], requestId: "in-the-app" });
  await f.tap(question.taps.Yes);
  expect(f.replied().at(-1)![0].words).toEqual([`POS-0001 ${texts.answeredElsewhere}`]);
  expect(await ask()).toMatchObject({ answers: [{ choices: ["no"] }] });
  // Nobody signs in with the session of a person in LINE, and no LINE ID stays behind.
  const [events, sessions] = await f.t.run(async ({ db }) => [await db.query("lineTalkEvents").collect(), await db.query("sessionAdmissions").collect()]);
  expect(events.every(event => event.senderCipher === undefined && event.replyToken === undefined && event.doneAt !== undefined)).toBe(true);
  expect(sessions.filter(session => session.method === "line")).toHaveLength(2);
});

test("a withdrawn question says it is closed, and longer questions open in the app", async () => {
  const f = await setup(), id = await f.create("Printer offline");
  vi.setSystemTime(MORNING);
  const askId = await f.yesNo(id, "Does it print now?");
  await f.wait(21_000);
  await f.wait();
  const [[question]] = f.pushed();
  await f.t.mutation(api.asks.withdraw, { token: TOKEN.owner, id: askId });
  await f.tap(question.taps.Yes);
  expect(f.replied()).toEqual([[expect.objectContaining({ words: [`POS-0001 ${texts.closed}`] })]]);

  const draft = await f.t.mutation(api.asks.saveDraft, { token: TOKEN.owner, ticketId: id, title: "Two things", requestId: "two", questions: [
    { id: "q1", prompt: "Which printer?", answer: "text", required: true, options: [] },
    { id: "q2", prompt: "Since when?", answer: "text", required: true, options: [] },
  ] });
  await f.t.mutation(api.asks.send, { token: TOKEN.owner, id: draft.id, expectedRevision: draft.revision });
  await f.wait(21_000);
  await f.wait();
  const [set] = f.pushed()[1];
  expect(set).toMatchObject({ words: ["POS-0001 Printer offline", "Two things", "2 questions", "Answer"], taps: {} });
  expect(new URL(set.links[0]).searchParams.get("ask")).toBe(draft.id);
});

test("a question about a price tells the group only that there is one", async () => {
  const f = await setup(), id = await f.create("Pay by QR");
  const askId = await f.yesNo(id, "OK to start for 8,000 baht?");
  // As when staff share a plan page that shows what the work costs.
  await f.t.run(async ({ db }) => {
    const { projectId } = (await db.get(id))!, { sessionId } = (await db.query("ticketEvents").withIndex("by_ticket", q => q.eq("ticketId", id)).first())!;
    const pageId = await db.insert("ticketPages", {
      ticketId: id, projectId, requestId: "plan", actorRole: "staff", sessionId: sessionId!, audience: "customer", template: "plan", title: "Pay by QR for 8,000 baht", priced: true,
      inputDigest: "plan", entryPath: "index.html", folder: "plan", manifest: [], files: [], totalBytes: 0, state: "published", expiresAt: MORNING, createdAt: MORNING, updatedAt: MORNING,
    });
    await db.patch(askId, { pageId });
  });
  await f.wait(21_000);
  await f.wait();
  const [[question]] = f.pushed();
  expect(question).toMatchObject({ words: ["POS-0001 Pay by QR", "1 question", "Answer"], taps: {} });
  expect(new URL(question.links[0]).searchParams.get("ask")).toBe(askId);
  await f.say("status");
  expect(JSON.stringify([line.pushMessages.mock.calls, line.replyMessages.mock.calls])).not.toMatch(/8,000|baht/);
  // Nobody can say yes to it from the chat either.
  await f.tap(`1|ask|${askId}|${(await f.t.run(({ db }) => db.get(askId)))!.sentAt}|yes`);
  expect(f.replied().at(-1)).toEqual([expect.objectContaining({ words: [`POS-0001 ${texts.closed}`] })]);
  expect((await f.t.run(({ db }) => db.get(askId)))!.state).toBe("open");
});

test("“Is it fixed?” closes the Ticket or brings it back", async () => {
  const f = await setup(), id = await f.create("Printer offline");
  vi.setSystemTime(MORNING);
  const fix = async () => {
    await f.status(id, "done");
    await f.wait(3 * MINUTE);
    await f.wait();
    const [message] = f.pushed().at(-1)!;
    expect(message.words).toEqual(["POS-0001 Printer offline", texts.isItFixed, texts.fixedYes, texts.fixedNo]);
    return message.taps;
  };
  const first = await fix();
  await f.tap(first[texts.fixedNo]);
  expect(await f.ticket(id)).toMatchObject({ status: "in_progress" });
  expect(f.replied()[0][0].words).toEqual([`POS-0001 ${texts.keepGoing}`]);
  const history = await f.t.query(api.tickets.pageTicketActivity, { token: TOKEN.owner, id, paginationOpts: { numItems: 5, cursor: null } });
  expect(history.page[0]).toMatchObject({ action: "status_changed", lineName: "Som" });
  // It brought the Ticket back itself, so that is no news.
  await f.wait(5 * MINUTE);
  expect(line.pushMessages).toHaveBeenCalledOnce();

  const second = await fix();
  await f.tap(first[texts.fixedYes]);
  expect(await f.ticket(id)).toMatchObject({ status: "done", customerCheck: "asked" });
  await f.tap(second[texts.fixedYes]);
  expect(await f.ticket(id)).toMatchObject({ status: "done", customerCheck: "confirmed" });
  expect(f.replied().at(-1)![0].words).toEqual([`POS-0001 ${texts.thanks}`]);
});

test("tagging the bot lists what is open, with the questions that wait", async () => {
  const f = await setup();
  const printer = await f.create("Printer offline"), finished = await f.create("Old one"), dates = await f.create("Dates are wrong");
  await f.create("Wages are wrong", TOKEN.customer, { restricted: true });
  vi.setSystemTime(MORNING);
  await f.status(finished, "done");
  await f.yesNo(printer, "Does it print now?");
  await f.status(dates, "in_progress");
  await f.say("Status?");
  const [[list, question]] = f.replied();
  expect(list.words).toEqual([`2 open issues\n\nPOS-0003 Dates are wrong\n${texts.working}\n\nPOS-0001 Printer offline\n${texts.waiting}`]);
  expect(question.words).toContain("Does it print now?");
  // They have read that status now. The question is still sent, because nobody may have looked.
  await f.wait(3 * MINUTE);
  await f.wait();
  expect(f.pushed().flat().flatMap(message => message.words).join("\n")).not.toContain(texts.working);
  // Other words are not a request to the bot.
  line.replyMessages.mockClear();
  await f.say("the status light blinks");
  expect(line.replyMessages).not.toHaveBeenCalled();
});

test("an answer falls back to a push, and news is tried again only with the same key", async () => {
  const f = await setup(), id = await f.create("Printer offline");
  vi.setSystemTime(MORNING);
  line.replyMessages.mockResolvedValue("rejected");
  await f.say("");
  expect(line.replyMessages).toHaveBeenCalledOnce();
  expect(line.pushMessages).toHaveBeenCalledOnce();
  // Silence may mean that the group has it.
  line.replyMessages.mockResolvedValue("unknown");
  await f.say("");
  await f.wait(10 * MINUTE);
  expect(line.replyMessages).toHaveBeenCalledTimes(2);
  expect(line.pushMessages).toHaveBeenCalledOnce();

  line.pushMessages.mockClear();
  line.pushMessages.mockResolvedValueOnce("unknown");
  await f.reply(id, "We are looking at it.");
  await f.wait(21_000);
  await f.wait();
  await f.wait(31_000);
  await f.wait();
  expect(line.pushMessages).toHaveBeenCalledTimes(2);
  expect(line.pushMessages.mock.calls[1]).toEqual(line.pushMessages.mock.calls[0]);
  const reads = () => f.t.query(api.line_news.forTicket, { token: TOKEN.owner, ticketId: id });
  expect(await reads()).toEqual({ chat: "Shop group", statusOnly: false, missed: null });

  line.pushMessages.mockResolvedValue("limited");
  line.quota.mockResolvedValue({ limit: 300, used: 300 });
  await f.reply(id, "It is fixed in the next version.");
  for (const ms of [21_000, 5, 31_000, 5, 5 * MINUTE, 5]) await f.wait(ms);
  expect(await reads()).toMatchObject({ missed: "limit" });
  expect(await f.t.query(api.line.listBots, { token: TOKEN.owner, projectId: f.projectId })).toMatchObject([{ talks: true, quota: { limit: 300, used: 300 } }]);
});

test("what a chat did before the bot left and came back is not used", async () => {
  const f = await setup(), id = await f.create("Printer offline");
  vi.setSystemTime(MORNING);
  await f.yesNo(id, "Does it print now?");
  await f.wait(21_000);
  await f.wait();
  const [[question]] = f.pushed();
  await f.t.run(({ db }) => db.patch(f.chatId, { joinedAt: Date.now() }));
  await f.wait(MINUTE);
  await f.tap(question.taps.Yes);
  await f.status(id, "in_progress");
  await f.wait(3 * MINUTE);
  expect(line.replyMessages).not.toHaveBeenCalled();
  expect(line.pushMessages).toHaveBeenCalledOnce();
  // Old rows go after a month.
  await f.wait(31 * 24 * HOUR);
  await f.t.mutation(internal.line_news.expire, {});
  expect(await f.t.run(async ({ db }) => [...await db.query("lineNews").collect(), ...await db.query("lineDeliveries").collect(), ...await db.query("lineTalkEvents").collect()])).toEqual([]);
});

// What we fixed

const CLOSING = { problem: "After midnight, receipts showed yesterday’s date.", changed: "The till now uses Bangkok time.", todo: "Restart the till once." };
const LINES = [texts.done, texts.problem, CLOSING.problem, texts.changed, CLOSING.changed, texts.todo, CLOSING.todo];

async function closingSetup() {
  const f = await setup();
  const close = async (id: Id<"tickets">, closing?: { problem: string; changed: string; todo?: string }) =>
    await f.t.mutation(api.tickets.updateTicketStatus, { token: TOKEN.owner, id, status: "done", expectedVersion: (await f.ticket(id)).version, closing });
  const saved = () => f.t.run(({ db }) => db.query("ticketClosings").collect());
  const shown = (id: Id<"tickets">, token = TOKEN.owner) => f.t.query(api.closings.forTicket, { token, ticketId: id });
  /** Lets the waiting time pass and returns the words of what the group got last. */
  const arrive = async () => {
    await f.wait(3 * MINUTE);
    await f.wait();
    return f.pushed().at(-1)?.[0];
  };
  const reopen = (id: Id<"tickets">) => f.status(id, "in_progress");
  return { ...f, close, saved, shown, arrive, reopen };
}

test("what was fixed is read above “Does it work now?”", async () => {
  const f = await closingSetup(), id = await f.create("Wrong date on receipts");
  vi.setSystemTime(MORNING);
  await f.close(id, { problem: `  ${CLOSING.problem}  `, changed: CLOSING.changed, todo: CLOSING.todo });
  const message = (await f.arrive())!;
  expect(message.words).toEqual(["POS-0001 Wrong date on receipts", ...LINES, texts.worksNow, texts.fixedYes, texts.fixedNo]);
  expect(line.pushMessages).toHaveBeenCalledOnce();
  expect(await f.saved()).toMatchObject([{ ticketId: id, ...CLOSING, by: "staff", staffId: expect.any(String) }]);
  expect(await f.shown(id, TOKEN.customer)).toEqual(CLOSING);
  const stranger = await f.t.mutation(fixtures.customer, { username: "someoneelse", projectIds: [f.projectId] });
  expect(await f.shown(id, stranger.session)).toBeNull();
  // The buttons under the lines work as they always did, and a reopened Ticket keeps the lines.
  await f.tap(message.taps[texts.fixedNo]);
  expect(await f.ticket(id)).toMatchObject({ status: "in_progress" });
  expect(await f.shown(id)).toBeNull();
  expect(await f.saved()).toHaveLength(1);
});

test("Undo of the close removes the lines and sends nothing", async () => {
  const f = await closingSetup(), id = await f.create("Printer offline");
  vi.setSystemTime(MORNING);
  const { eventId } = await f.close(id, CLOSING) as { eventId: Id<"ticketEvents"> };
  await f.t.mutation(api.tickets.undoTicketStatus, { token: TOKEN.owner, eventId, expectedVersion: (await f.ticket(id)).version });
  await f.wait(5 * MINUTE);
  await f.wait();
  expect(line.pushMessages).not.toHaveBeenCalled();
  expect(await f.saved()).toEqual([]);
});

test("the newest close decides which lines are shown, and a taken back reopening brings its own back", async () => {
  const f = await closingSetup(), id = await f.create("Printer offline");
  vi.setSystemTime(MORNING);
  await f.close(id, CLOSING);
  await f.arrive();
  const { eventId } = await f.reopen(id) as { eventId: Id<"ticketEvents"> };
  await f.t.mutation(api.tickets.undoTicketStatus, { token: TOKEN.owner, eventId, expectedVersion: (await f.ticket(id)).version });
  expect(await f.shown(id)).toEqual(CLOSING);
  await f.reopen(id);
  await f.arrive();
  // Closed again without lines: today’s short message, and the old lines stay unshown.
  await f.close(id);
  expect((await f.arrive())!.words).toEqual(["POS-0001 Printer offline", texts.isItFixed, texts.fixedYes, texts.fixedNo]);
  expect(await f.shown(id)).toBeNull();
  await f.reopen(id);
  await f.close(id, { problem: "It stopped again.", changed: "New cable." });
  expect((await f.arrive())!.words).toEqual(["POS-0001 Printer offline", texts.done, texts.problem, "It stopped again.", texts.changed, "New cable.", texts.worksNow, texts.fixedYes, texts.fixedNo]);
  expect(await f.saved()).toHaveLength(2);
});

test("a retry writes and sends nothing twice, and lines go only with a close", async () => {
  const f = await closingSetup(), id = await f.create("Printer offline");
  vi.setSystemTime(MORNING);
  const { version } = await f.ticket(id);
  const call = (extra: object) => f.t.mutation(api.tickets.updateTicketStatus, { token: TOKEN.owner, id, status: "done", expectedVersion: version, ...extra });
  await expect(call({ status: "in_progress", closing: CLOSING })).rejects.toMatchObject({ data: { code: "INVALID_INPUT" } });
  for (const closing of [{ ...CLOSING, problem: " " }, { ...CLOSING, changed: "a\nb" }, { ...CLOSING, todo: "x".repeat(301) }]) {
    await expect(call({ closing })).rejects.toMatchObject({ data: { code: "CLOSING_INVALID" } });
  }
  expect(await f.ticket(id)).toMatchObject({ status: "new", version });
  expect(await f.saved()).toEqual([]);
  await call({ closing: CLOSING });
  await expect(call({ closing: CLOSING })).rejects.toMatchObject({ data: { code: "VERSION_CONFLICT" } });
  await f.arrive();
  expect(line.pushMessages).toHaveBeenCalledOnce();
  expect(await f.saved()).toHaveLength(1);
});

test("without a customer the group reads the lines and is not asked, and at night they wait", async () => {
  const f = await closingSetup(), id = await f.create("Opened by staff", TOKEN.owner);
  // 22:30 in Bangkok.
  vi.setSystemTime(Date.UTC(2026, 10, 20, 15, 30));
  await f.close(id, CLOSING);
  await f.wait(HOUR);
  expect(line.pushMessages).not.toHaveBeenCalled();
  await f.wait(9 * HOUR);
  await f.wait();
  expect(f.pushed()).toEqual([[{ words: ["POS-0001 Opened by staff", ...LINES], taps: {}, links: [] }]]);
});

test("lines of a restricted Ticket reach no chat, and nothing is sent while the switch is off", async () => {
  const f = await closingSetup();
  const secretTicket = await f.create("Wages are wrong", TOKEN.customer, { restricted: true }), own = await f.create("Printer offline");
  vi.setSystemTime(MORNING);
  await f.close(secretTicket, CLOSING);
  vi.stubEnv("LINE_TALK_ENABLED", "false");
  await f.close(own, CLOSING);
  await f.wait(5 * MINUTE);
  await f.wait();
  expect(line.pushMessages).not.toHaveBeenCalled();
  expect(await f.shown(own, TOKEN.customer)).toEqual(CLOSING);
  // Restricted keeps it out of chats. Its own customer and staff still read it in the app, and no other customer does.
  const stranger = await f.t.mutation(fixtures.customer, { username: "someoneelse", projectIds: [f.projectId] });
  expect(await f.shown(secretTicket, TOKEN.customer)).toEqual(CLOSING);
  expect(await f.shown(secretTicket)).toEqual(CLOSING);
  expect(await f.shown(secretTicket, stranger.session)).toBeNull();
  expect(await f.shown(own, stranger.session)).toBeNull();
});

test("on a resolved Ticket the same lines change nothing, and other lines are refused", async () => {
  const f = await closingSetup(), id = await f.create("Printer offline");
  vi.setSystemTime(MORNING);
  await f.close(id, CLOSING);
  await f.arrive();
  const { version } = await f.ticket(id);
  // The current version, so the answer comes from the lines and not from a stale read.
  expect(await f.close(id, { ...CLOSING, problem: ` ${CLOSING.problem} ` })).toEqual({ eventId: null, version });
  await expect(f.close(id, { ...CLOSING, changed: "Something else." })).rejects.toMatchObject({ data: { code: "TICKET_RESOLVED" } });
  await f.arrive();
  expect(await f.ticket(id)).toMatchObject({ status: "done", version });
  expect(await f.saved()).toMatchObject([CLOSING]);
  expect(line.pushMessages).toHaveBeenCalledOnce();
});

test("resolved again with new lines and taken back within the wait, the group hears that work goes on", async () => {
  const f = await closingSetup(), id = await f.create("Printer offline");
  vi.setSystemTime(MORNING);
  await f.close(id, CLOSING);
  await f.arrive();
  await f.reopen(id);
  const { eventId } = await f.close(id, { problem: "It stopped again.", changed: "New cable." }) as { eventId: Id<"ticketEvents"> };
  await f.t.mutation(api.tickets.undoTicketStatus, { token: TOKEN.owner, eventId, expectedVersion: (await f.ticket(id)).version });
  // The reopening is real news; the close that was taken back is not.
  expect((await f.arrive())!.words).toEqual([`POS-0001 Printer offline\n${texts.working}`]);
  expect(line.pushMessages).toHaveBeenCalledTimes(2);
  expect(await f.saved()).toMatchObject([CLOSING]);
});

test("two Tickets resolved within the wait reach the group in one request, each with its own lines", async () => {
  const f = await closingSetup(), printer = await f.create("Printer offline"), dates = await f.create("Dates are wrong");
  vi.setSystemTime(MORNING);
  await f.close(printer, { problem: "No paper came out.", changed: "New cable." });
  await f.close(dates, CLOSING);
  await f.arrive();
  expect(line.pushMessages).toHaveBeenCalledOnce();
  expect(f.pushed()[0].map(message => message.words.slice(0, -3))).toEqual([
    ["POS-0001 Printer offline", texts.done, texts.problem, "No paper came out.", texts.changed, "New cable."],
    ["POS-0002 Dates are wrong", ...LINES],
  ]);
});

test("a chat that hears no news keeps what it last heard when lines are saved", async () => {
  const f = await closingSetup(), id = await f.create("Printer offline");
  const told = () => f.t.run(async ({ db }) => (await db.query("lineAiTicketLinks").collect())[0].told);
  vi.setSystemTime(MORNING);
  await f.close(id, CLOSING);
  await f.arrive();
  await f.t.run(({ db }) => db.patch(f.chatId, { notify: "off" }));
  await f.reopen(id);
  await f.close(id, { problem: "It stopped again.", changed: "New cable." });
  expect(await told()).toBe("done");
});

test("an agent resolves with the lines, once, and reads which language the group has", async () => {
  const f = await closingSetup(), id = await f.create("Printer offline");
  await f.create("Dates are wrong");
  vi.setSystemTime(MORNING);
  const change = (extra: object, refs = ["POS-0001"]) => f.t.mutation(api.agent.change, { token: TOKEN.owner, refs, status: "done", ...extra });
  await expect(change({ closing: CLOSING }, ["POS-0001", "POS-0002"])).rejects.toMatchObject({ data: { code: "INVALID_INPUT", detail: expect.stringMatching(/one Ticket/) } });
  await expect(change({ closing: CLOSING, status: "in_progress" })).rejects.toMatchObject({ data: { code: "INVALID_INPUT" } });
  await expect(change({ closing: { ...CLOSING, problem: "" } })).rejects.toMatchObject({ data: { code: "CLOSING_INVALID" } });
  expect(await change({ closing: CLOSING })).toMatchObject([{ status: "done", changed: true }]);
  expect(await change({ closing: CLOSING })).toMatchObject([{ changed: false }]);
  await expect(change({ closing: { ...CLOSING, changed: "Something else." } })).rejects.toMatchObject({ data: { code: "TICKET_RESOLVED" } });
  expect(await f.saved()).toMatchObject([{ ticketId: id, by: "agent" }]);
  const [first, second] = await f.t.query(api.agent.read, { token: TOKEN.owner, refs: ["POS-0001", "POS-0002"] });
  expect(first).toMatchObject({ closing: CLOSING, groupLanguage: "en" });
  expect(second).toMatchObject({ groupLanguage: "en" });
  expect(second).not.toHaveProperty("closing");
  await f.arrive();
  expect(line.pushMessages).toHaveBeenCalledOnce();
});

test("a reply that resolves carries the lines, and its retry sends nothing again", async () => {
  const f = await closingSetup(), id = await f.create("Printer offline");
  vi.setSystemTime(MORNING);
  const send = () => f.t.mutation(api.agent.change, { token: TOKEN.owner, refs: ["POS-0001"], status: "done", closing: CLOSING,
    reply: { body: "Please try it now.", requestId: "resolve-1" } });
  expect(await send()).toMatchObject([{ status: "done", changed: true }]);
  await f.wait(3 * MINUTE);
  await f.wait();
  expect(await send()).toMatchObject([{ changed: false }]);
  await f.wait(3 * MINUTE);
  await f.wait();
  const words = f.pushed().flat().flatMap(message => message.words).join("\n");
  expect(words.split("Please try it now.")).toHaveLength(2);
  expect(words.split(CLOSING.changed)).toHaveLength(2);
  expect(await f.saved()).toHaveLength(1);
});

test("only a Ticket from a chat, without a customer, is marked to be asked about before it resolves", async () => {
  const f = await closingSetup();
  const fromChat = await f.create("Opened by staff", TOKEN.owner), customers = await f.create("Printer offline");
  const { ticket: alone } = await f.t.mutation(api.tickets.createTextTicket, { token: TOKEN.owner, projectKey: "POS", title: "Nobody outside", description: "Fixture", requestId: "alone-1" });
  const read = async (id: Id<"tickets">, token = TOKEN.owner) => (await f.t.query(api.tickets.getTicket, { token, id }))!;
  expect(await read(fromChat)).toMatchObject({ lineLinked: true });
  for (const other of [await read(alone._id), await read(customers), await read(customers, TOKEN.customer)]) expect(other).not.toHaveProperty("lineLinked");
  await f.close(fromChat);
  expect(await read(fromChat)).not.toHaveProperty("lineLinked");
});
