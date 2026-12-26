// Catch me up, and replies to the bot: whole conversations with the fake group.
import { expect, test, vi, type Mock } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import type { MutationCtx } from "../../convex/_generated/server";
import { acceptLineTalk } from "../../convex/domain/line_talk";
import { lineTexts, type LineMessage } from "../../shared/line-messages";
import { fixtures } from "./identity-harness";
import { HOUR, lineTalkSetup, MINUTE, MORNING } from "./line-talk-fixture";
import { TOKEN } from "./ticket-routing-fixture";

const line = vi.hoisted(() => ({ pushMessages: vi.fn(), replyMessages: vi.fn(), member: vi.fn(), quota: vi.fn() }));
vi.mock("../../convex/adapters/line", async original => ({
  ...await original<typeof import("../../convex/adapters/line")>(), createLine: () => line,
}));
const scan = vi.hoisted(() => vi.fn());
vi.mock("../../convex/adapters/line_ai_provider", async original => ({
  ...await original<typeof import("../../convex/adapters/line_ai_provider")>(), scanLineRequest: scan,
}));

const base = lineTalkSetup(line);
const texts = lineTexts.en;
const DAY = 24 * HOUR;

async function setup() {
  const f = await base();
  let messages = 0, said = 0;
  /** What LINE named each message the bot sent. */
  const ids: string[] = [];
  const name = async (_to: string, sent: LineMessage[]) => ({ ids: sent.map(() => { ids.push(`bot-${ids.length + 1}`); return ids.at(-1)!; }) });
  (line.pushMessages as Mock).mockImplementation(name);
  (line.replyMessages as Mock).mockImplementation(name);

  const source = (userId = "Usom", groupId = "Cgroup") => ({ type: "group", groupId, userId });
  /** Somebody replies to one message. */
  const quote = async (quotedMessageId: string, text: string, { tag = false, userId = "Usom", chat = "Cgroup", messageId, eventId }: {
    tag?: boolean; userId?: string; chat?: string; messageId?: string; eventId?: string;
  } = {}) => {
    const id = messageId ?? `said-${++said}`;
    await f.receive({ type: "message", source: source(userId, chat), message: {
      id, type: "text", quotedMessageId, text: tag ? `@POS Help ${text}` : text,
      ...(tag ? { mention: { mentionees: [{ type: "user", index: 0, length: 9, userId: "Ubot", isSelf: true }] } } : {}),
    } }, eventId, chat);
    return id;
  };
  const unsend = (messageId: string, chat = "Cgroup") => f.receive({ type: "unsend", unsend: { messageId }, replyToken: undefined, source: source("Usom", chat) }, undefined, chat);
  const saved = async (ticketId: Id<"tickets">) => (await f.t.run(({ db }) => db.query("ticketMessages").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).collect()))
    .filter(row => row.role === "customer").map(row => row.body);
  /** The words of everything the bot has said as an answer, newest last. */
  const answers = () => f.replied().map(sent => sent[0].words.join("\n"));
  const last = () => f.replied().at(-1)![0];
  const counts = () => line.pushMessages.mock.calls.length + line.replyMessages.mock.calls.length;
  /** One message of the bot about this issue alone, as its number. */
  const news = async (ticketId: Id<"tickets">, words = "We are looking at it.") => {
    await f.reply(ticketId, words);
    await f.wait(MINUTE);
    await f.wait();
    return ids.at(-1)!;
  };
  const close = async (id: Id<"tickets">, closing?: { problem: string; changed: string; todo?: string }) =>
    await f.t.mutation(api.tickets.updateTicketStatus, { token: TOKEN.owner, id, status: "done", expectedVersion: (await f.ticket(id)).version, closing });
  const arrive = async () => {
    await f.wait(3 * MINUTE);
    await f.wait();
    return f.pushed().at(-1)![0];
  };
  const restrict = (id: Id<"tickets">) => f.t.run(({ db }) => db.patch(id, { routingClassification: { restricted: true, reviewed: true } }));
  /** A page with a price, and the question that belongs to it. */
  const price = (id: Id<"tickets">, askId: Id<"customerAsks">) => f.t.run(async ({ db }) => {
    const { projectId } = (await db.get(id))!, { sessionId } = (await db.query("ticketEvents").withIndex("by_ticket", q => q.eq("ticketId", id)).first())!;
    const pageId = await db.insert("ticketPages", {
      ticketId: id, projectId, requestId: "plan", actorRole: "staff", sessionId: sessionId!, audience: "customer", template: "plan", title: "Plan", priced: true,
      inputDigest: "plan", entryPath: "index.html", folder: "plan", manifest: [], files: [], totalBytes: 0, state: "published", expiresAt: MORNING, createdAt: MORNING, updatedAt: MORNING,
    });
    await db.patch(askId, { pageId });
  });
  /** Turns the assistant on for the group, and tells what it has read. */
  const assistant = async () => {
    vi.stubEnv("LINE_AI_ENABLED", "true");
    scan.mockResolvedValue({ intent: "ignore", title: null, description: null, ticketNumber: null, reply: null, evidence: [] });
    await f.t.action(api.line_ai_settings.testAndSave, { projectId: f.projectId, token: TOKEN.owner, provider: "gemini", apiKey: "synthetic-model-key" });
    await f.t.mutation(api.line.setAssistantEnabled, { chatId: f.chatId, token: TOKEN.owner, joinedAt: f.joinedAt, enabled: true });
    await f.wait(MINUTE);
    return async () => (await f.t.run(({ db }) => db.query("lineAiIntakes").collect())).map(intake => intake.text);
  };
  return { ...f, ids, quote, unsend, saved, answers, last, counts, news, close, arrive, restrict, price, assistant };
}

test("a reply to a message of the bot is a message on the issue, once, under the name of who wrote it", async () => {
  const f = await setup(), id = await f.create("Printer offline");
  const about = await f.news(id);
  await f.quote(about, "It is plugged in.\nStill nothing", { eventId: "plugged" });
  await f.quote(about, "It is plugged in.\nStill nothing", { eventId: "plugged" });
  expect(await f.saved(id)).toEqual(["It is plugged in.\nStill nothing"]);
  expect(f.answers()).toEqual([`POS-0001 ${texts.added}`]);
  expect(line.member).toHaveBeenCalledWith("group", "Cgroup", "Usom");
  const thread = (token: string) => f.t.query(api.conversations.page, { token, id, paginationOpts: { numItems: 5, cursor: null } });
  expect((await thread(TOKEN.owner)).page[0]).toMatchObject({ role: "customer", lineName: "Som" });
  expect((await thread(TOKEN.customer)).page[0]).not.toHaveProperty("lineName");
  // The confirmation is about the same issue, so it can be replied to. A tag changes nothing.
  await f.quote(f.ids.at(-1)!, "One more thing", { tag: true });
  expect(await f.saved(id)).toHaveLength(2);
  // Neither the words nor the sender's LINE ID stay behind.
  const events = await f.t.run(({ db }) => db.query("lineTalkEvents").collect());
  expect(events.every(event => event.words === undefined && event.senderCipher === undefined && event.doneAt !== undefined)).toBe(true);
});

test("a reply answers the team when the team waits for an answer", async () => {
  const f = await setup(), id = await f.create("Printer offline");
  await f.reply(id, "Which printer is it?", { requestReply: true, expectedVersion: (await f.ticket(id)).version });
  await f.wait(MINUTE);
  await f.wait();
  await f.quote(f.ids.at(-1)!, "The one at the door");
  expect(await f.saved(id)).toEqual(["The one at the door"]);
  expect((await f.ticket(id)).latestReply).toMatchObject({ role: "customer", awaitingCustomer: false, answeredCustomerRequest: true });
});

test("a reply to a person’s or another bot’s message is left to whoever reads messages next", async () => {
  const f = await setup(), id = await f.create("Printer offline"), read = await f.assistant();
  const about = await f.news(id);
  await f.quote("a-persons-message", "thanks");
  await f.quote("a-persons-message", "the till is broken too", { tag: true });
  expect(await read()).toEqual(["the till is broken too"]);
  // What replies to the bot is the bot’s, so the assistant reads none of it, tagged or not, also when LINE sends it twice.
  await f.quote(about, "Still broken", { tag: true, eventId: "twice" });
  await f.quote(about, "Still broken", { tag: true, eventId: "twice" });
  expect(await read()).toEqual(["the till is broken too"]);
  expect(await f.saved(id)).toEqual(["Still broken"]);
});

test("a reply about an issue the chat may not hear of gets no answer and saves nothing", async () => {
  const f = await setup();
  const restricted = await f.create("Wages are wrong"), archived = await f.create("Old printer"), elsewhere = await f.create("Other shop’s till");
  const mine = await f.create("Printer offline");
  const [first, second, third, fourth] = [await f.news(restricted), await f.news(archived), await f.news(elsewhere), await f.news(mine)];
  await f.restrict(restricted);
  await f.t.mutation(api.tickets.archiveTicket, { token: TOKEN.owner, id: archived, expectedVersion: (await f.ticket(archived)).version });
  // As if the third message had gone to the other shop’s group.
  await f.t.run(async ({ db }) => {
    const other = (await db.query("lineChats").collect()).find(chat => chat.lineChatId === "Cother")!;
    for (const row of (await db.query("lineSent").collect()).filter(row => row.messageId === third)) await db.patch(row._id, { chatId: other._id });
  });
  const before = f.counts();
  for (const quoted of [first, second, third]) {
    await f.quote(quoted, "Still broken");
    await f.quote(quoted, "what happened?");
  }
  await f.quote(first, "when?", { tag: true });
  await f.quote(second, "when?");
  await f.quote(first, "status");
  await f.quote(second, "this week");
  for (const id of [restricted, archived, elsewhere]) expect(await f.saved(id)).toEqual([]);
  expect(f.counts()).toBe(before);
  // The same words in the other group, about this group’s message.
  await f.quote(fourth, "Still broken", { chat: "Cother" });
  expect(f.counts()).toBe(before);
  expect(await f.saved(mine)).toEqual([]);

  // The bot left and came back: it does not know its messages from before.
  await f.t.run(({ db }) => db.patch(f.chatId, { joinedAt: Date.now() }));
  await f.wait(MINUTE);
  await f.quote(fourth, "Still broken");
  expect(await f.saved(mine)).toEqual([]);
  expect(f.counts()).toBe(before);
});

test("with the switch off a reply is nothing, and without a customer nothing can be saved", async () => {
  const f = await setup(), id = await f.create("Printer offline"), unowned = await f.create("Opened by staff", TOKEN.owner);
  const about = await f.news(id);
  vi.stubEnv("LINE_TALK_ENABLED", "false");
  const off = f.counts();
  await f.quote(about, "Still broken");
  await f.quote(about, "what happened?", { tag: true });
  expect(await f.t.run(({ db }) => db.query("lineTalkEvents").collect())).toEqual([]);
  expect(f.counts()).toBe(off);
  vi.stubEnv("LINE_TALK_ENABLED", "true");
  await f.status(unowned, "in_progress");
  await f.arrive();
  const work = f.ids.at(-1)!, before = f.counts();
  // A Ticket nobody outside owns takes no customer’s words.
  await f.quote(work, "Any news?");
  // Without a Ticket owner the chat takes none at all.
  await f.t.run(({ db }) => db.patch(f.chatId, { ownerCustomerId: undefined }));
  await f.quote(about, "Still broken");
  await f.quote(work, "Any news?");
  expect([...await f.saved(id), ...await f.saved(unowned)]).toEqual([]);
  expect(f.counts()).toBe(before);
  // The story is still told there: it saves nothing.
  await f.quote(work, "what happened?");
  expect(f.last().words).toEqual(["POS-0002 Opened by staff\n20 Nov · Sent\n20 Nov · We started"]);
});

test("about several issues a reply names one, or is asked once to", async () => {
  const f = await setup(), printer = await f.create("Printer offline"), dates = await f.create("Dates are wrong");
  await f.say("status");
  const list = f.ids.at(-1)!;
  await f.quote(list, "It still happens");
  expect(f.last().words).toEqual([texts.writeNumber]);
  const hint = f.ids.at(-1)!;
  const answered = f.counts();
  await f.quote(list, "Really, it does");
  await f.quote(list, "what happened?");
  expect(f.counts()).toBe(answered);
  expect([...await f.saved(printer), ...await f.saved(dates)]).toEqual([]);

  await f.quote(list, "pos-2 happens every night");
  expect(await f.saved(dates)).toEqual(["pos-2 happens every night"]);
  expect(f.last().words).toEqual([`POS-0002 ${texts.added}`]);
  await f.quote(hint, "POS-0001 too");
  expect(await f.saved(printer)).toEqual(["POS-0001 too"]);
  await f.quote(list, "what happened POS-1");
  expect(f.last().words[0]).toMatch(/^POS-0001 Printer offline\n/);
  // Two numbers name no one issue.
  const count = f.counts();
  await f.quote(list, "POS-1 and POS-2 again");
  expect(f.counts()).toBe(count);
  // "help" under one issue's message is about that issue; tagged it lists what is open.
  const about = await f.news(printer);
  await f.quote(about, "help");
  expect(await f.saved(printer)).toEqual(["POS-0001 too", "help"]);
  await f.quote(about, "help", { tag: true });
  expect(f.last().words[0]).toContain(texts.openIssues(2));
});

test("words for a closed issue wait for a yes, which works once and only in this chat", async () => {
  const f = await setup(), id = await f.create("Printer offline");
  line.member.mockImplementation(async (_kind, _chat, userId) => ({ displayName: userId === "Unok" ? "Nok" : "Som" }));
  await f.close(id);
  const fixed = (await f.arrive(), f.ids.at(-1)!);
  await f.quote(fixed, "It stopped again", { userId: "Unok" });
  expect(f.last().words).toEqual(["POS-0001 Printer offline", texts.openAgain, texts.openYes, texts.openNo]);
  const { taps } = f.last();
  expect(await f.saved(id)).toEqual([]);
  expect(await f.ticket(id)).toMatchObject({ status: "done" });
  // The words are not in the button.
  expect(Object.values(taps).join()).not.toContain("stopped");
  const count = f.counts();
  await f.tap(taps[texts.openYes], "Usom", "Cother");
  expect(f.counts()).toBe(count);
  expect(await f.ticket(id)).toMatchObject({ status: "done" });

  await f.tap(taps[texts.openYes]);
  expect(await f.ticket(id)).toMatchObject({ status: "in_progress" });
  expect(await f.saved(id)).toEqual(["It stopped again"]);
  expect(f.last().words).toEqual([`POS-0001 ${texts.keepGoing}`]);
  // Opened under who tapped, written under who wrote.
  const history = await f.t.query(api.tickets.pageTicketActivity, { token: TOKEN.owner, id, paginationOpts: { numItems: 5, cursor: null } });
  expect(history.page[0]).toMatchObject({ action: "status_changed", lineName: "Som" });
  const thread = await f.t.query(api.conversations.page, { token: TOKEN.owner, id, paginationOpts: { numItems: 5, cursor: null } });
  expect(thread.page[0]).toMatchObject({ lineName: "Nok" });
  await f.tap(taps[texts.openYes]);
  await f.tap(taps[texts.openNo]);
  expect(f.answers().slice(-2)).toEqual([`POS-0001 ${texts.closed}`, `POS-0001 ${texts.closed}`]);
  expect(await f.saved(id)).toHaveLength(1);
});

test("no keeps it closed, an old question cannot speak for a later fix, and it expires after a day", async () => {
  const f = await setup(), id = await f.create("Printer offline");
  await f.close(id);
  const fixed = (await f.arrive(), f.ids.at(-1)!);
  const ask = async (words: string) => {
    await f.quote(fixed, words);
    return f.last().taps;
  };
  const no = await ask("Never mind");
  await f.tap(no[texts.openNo]);
  expect(f.last().words).toEqual([`POS-0001 ${texts.staysClosed}`]);
  await f.tap(no[texts.openYes]);
  expect(await f.ticket(id)).toMatchObject({ status: "done" });

  const old = await ask("Broken again");
  await f.status(id, "in_progress");
  await f.close(id);
  await f.tap(old[texts.openYes]);
  expect(f.last().words).toEqual([`POS-0001 ${texts.closed}`]);
  expect(await f.ticket(id)).toMatchObject({ status: "done" });

  const late = await ask("Broken at night");
  const held = () => f.t.run(async ({ db }) => (await db.query("lineReopens").collect()).flatMap(row => row.words ?? []));
  expect(await held()).toEqual(["Broken at night"]);
  await f.wait(DAY);
  await f.wait();
  expect(await held()).toEqual([]);
  await f.tap(late[texts.openYes]);
  expect(f.last().words).toEqual([`POS-0001 ${texts.closed}`]);
  expect(await f.ticket(id)).toMatchObject({ status: "done" });
  expect(await f.saved(id)).toEqual([]);
});

test("a withdrawn message is not added", async () => {
  const f = await setup(), id = await f.create("Printer offline");
  const about = await f.news(id);
  // LINE delivers the withdrawal first.
  await f.unsend("late");
  await f.quote(about, "Said by mistake", { messageId: "late" });
  expect(await f.saved(id)).toEqual([]);
  await f.close(id);
  const fixed = (await f.arrive(), f.ids.at(-1)!);
  const messageId = await f.quote(fixed, "Said by mistake too");
  const { taps } = f.last();
  await f.unsend(messageId);
  await f.tap(taps[texts.openYes]);
  expect(f.last().words).toEqual([`POS-0001 ${texts.closed}`]);
  expect(await f.saved(id)).toEqual([]);
  expect(await f.ticket(id)).toMatchObject({ status: "done" });
  // One withdrawn in another chat is not this one.
  const other = await f.create("Till offline"), more = await f.news(other);
  await f.unsend("theirs", "Cother");
  await f.quote(more, "Still broken", { messageId: "theirs" });
  expect(await f.saved(other)).toEqual(["Still broken"]);
});

test("this week and last week, with what was fixed, what goes on and what waits", async () => {
  const f = await setup();
  const old = await f.create("Old receipts"), dates = await f.create("Wrong date on receipts"), printer = await f.create("Printer offline");
  const qr = await f.create("Pay by QR"), logo = await f.create("Logo on receipts"), untouched = await f.create("Just sent");
  const secret = await f.create("Wages are wrong");
  await f.restrict(secret);
  await f.close(old);
  // A week later, Friday 27 November.
  vi.setSystemTime(MORNING + 7 * DAY);
  await f.close(dates, { problem: "Receipts showed yesterday’s date.", changed: "The till now uses Bangkok time." });
  await f.close(printer);
  await f.close(secret);
  await f.status(qr, "in_progress");
  await f.t.mutation(api.tickets.updatePlannedFor, { token: TOKEN.owner, id: qr, plannedFor: Date.UTC(2026, 11, 3, 17), expectedVersion: (await f.ticket(qr)).version });
  await f.yesNo(logo, "Blue or black?");
  await f.reply(qr, "A note the week must not quote.");
  await f.wait(3 * MINUTE);
  await f.wait();
  await f.say("this week");
  const [week, question] = f.replied().at(-1)!;
  expect(week.words).toEqual([[
    "This week, 23–29 Nov",
    `${texts.done}\nPOS-0003 Printer offline\nPOS-0002 Wrong date on receipts\n– The till now uses Bangkok time.`,
    `${texts.working}\nPOS-0004 Pay by QR · planned for Fri 4 Dec`,
    `${texts.waiting}\nPOS-0005 Logo on receipts`,
  ].join("\n\n")]);
  expect(question.words).toContain("Blue or black?");
  await f.say("last week please");
  expect(f.replied().at(-1)![0].words[0]).toBe([
    "Last week, 16–22 Nov", `${texts.done}\nPOS-0001 Old receipts`, `${texts.working}\nPOS-0004 Pay by QR · planned for Fri 4 Dec`,
    `${texts.waiting}\nPOS-0005 Logo on receipts`,
  ].join("\n\n"));
  // A new one is under no heading until work starts on it.
  expect(JSON.stringify(f.replied())).not.toContain("Just sent");
  expect(JSON.stringify(f.replied())).not.toMatch(/Wages|must not quote/);
  // Reopened: no longer fixed.
  await f.status(printer, "in_progress");
  await f.say("สัปดาห์นี้ครับ");
  expect(f.replied().at(-1)![0].words[0]).not.toContain(`${texts.done}\nPOS-0003`);
  // A week with nothing in it says so in one line.
  for (const id of [qr, logo, printer, untouched]) await f.restrict(id);
  vi.setSystemTime(MORNING + 21 * DAY);
  await f.say("last week");
  expect(f.last().words).toEqual([texts.quietLastWeek]);
});

test("the story of one issue is told from saved facts only", async () => {
  const f = await setup(), id = await f.create("Printer offline");
  const planned = async (day: number | undefined, reason?: string) => await f.t.mutation(api.tickets.updatePlannedFor,
    { token: TOKEN.owner, id, plannedFor: day, reason, expectedVersion: (await f.ticket(id)).version });
  vi.setSystemTime(MORNING + DAY);
  await f.status(id, "in_progress");
  const about = await f.news(id, "Staff words stay out of the story.");
  const askId = await f.yesNo(id, "Does it print now?");
  await f.wait(MINUTE);
  await f.wait();
  await f.tap(f.pushed().at(-1)![0].taps.Yes);
  vi.setSystemTime(MORNING + 2 * DAY);
  await planned(Date.UTC(2026, 10, 25, 17));
  await planned(Date.UTC(2026, 10, 26, 17), "We test it first.");
  // Taken back, so it never happened.
  const { eventId } = await planned(Date.UTC(2026, 10, 29, 17), "Typed by mistake.") as { eventId: Id<"ticketEvents"> };
  await f.t.mutation(api.tickets.undoPlannedFor, { token: TOKEN.owner, eventId, expectedVersion: (await f.ticket(id)).version });
  vi.setSystemTime(MORNING + 3 * DAY);
  await f.close(id, { problem: "No paper came out.", changed: "New cable.", todo: "Restart it once." });
  vi.setSystemTime(MORNING + 4 * DAY);
  await f.status(id, "in_progress");
  expect(await f.t.query(api.asks.get, { token: TOKEN.owner, id: askId })).toMatchObject({ state: "answered" });

  const story = [
    "POS-0001 Printer offline",
    "20 Nov · Sent",
    "21 Nov · We started",
    "21 Nov · We asked: Does it print now?",
    "21 Nov · Question answered",
    "22 Nov · Planned for Thu 26 Nov.",
    "22 Nov · New day: Fri 27 Nov.\nWhy: We test it first.",
    "23 Nov · Fixed\nProblem: No paper came out.\nChanged: New cable.\nFor you to do: Restart it once.",
    "24 Nov · Opened again",
  ];
  await f.quote(about, "what happened?");
  expect(f.last().words).toEqual([story.join("\n")]);
  const byReply = f.last().words;
  await f.say("what happened POS-1");
  expect(f.last().words).toEqual(byReply);
  await f.say("ถึงไหนแล้ว POS-0001 ครับ");
  expect(f.last().words).toEqual(byReply);
  await f.quote(about, "เกิดอะไรขึ้น", { tag: true });
  expect(f.last().words).toEqual(byReply);
  // "when" under an issue's message is about that issue.
  await f.quote(about, "when?");
  expect(f.last().words[0]).toContain("POS-0001 Printer offline\nPlanned for Fri 27 Nov.");
  // Without a number and without a reply it is not a request the bot knows; another chat's number finds nothing.
  const count = f.counts();
  await f.say("what happened");
  await f.say("what happened POS-77");
  expect(f.counts()).toBe(count);
  // Twelve lines at most: the oldest facts make room.
  vi.setSystemTime(MORNING + 5 * DAY);
  await f.close(id);
  await f.say("what happened POS-1");
  expect(f.last().words).toEqual([[story[0], ...story.slice(2), "25 Nov · Fixed"].join("\n")]);
});

test("a story never holds the price, a withdrawn question or a restricted issue", async () => {
  const f = await setup(), id = await f.create("Pay by QR"), hidden = await f.create("Wages are wrong");
  const askId = await f.yesNo(id, "OK to start for 8,000 baht?");
  const withdrawn = await f.yesNo(id, "Asked by mistake?");
  await f.t.mutation(api.asks.withdraw, { token: TOKEN.owner, id: withdrawn });
  await f.price(id, askId);
  await f.restrict(hidden);
  await f.say("what happened POS-1");
  expect(f.last().words[0]).toContain(texts.askedSomething);
  expect(f.last().words[0]).not.toMatch(/8,000|baht|mistake/);
  const count = f.counts();
  await f.say("what happened POS-2");
  expect(f.counts()).toBe(count);
});

test("past ten answers in ten minutes the bot says nothing, and still takes what is added", async () => {
  const f = await setup(), id = await f.create("Printer offline");
  const about = await f.news(id);
  const askId = await f.yesNo(id, "Does it print now?");
  await f.wait(MINUTE);
  await f.wait();
  const { taps } = f.pushed().at(-1)![0];
  line.replyMessages.mockClear();
  for (let at = 0; at < 8; at++) await f.say("status");
  await f.say("this week");
  await f.quote(about, "Still broken");
  expect(line.replyMessages).toHaveBeenCalledTimes(10);
  const told = () => f.t.run(async ({ db }) => (await db.query("lineAiTicketLinks").collect())[0]);
  const before = await told();
  await f.say("status");
  await f.say("when?");
  await f.say("what happened POS-1");
  await f.quote(about, "And smoke");
  expect(line.replyMessages).toHaveBeenCalledTimes(10);
  expect(await f.saved(id)).toEqual(["Still broken", "And smoke"]);
  // A request nobody answered changed nothing.
  expect(await told()).toEqual(before);
  expect((await f.ticket(id)).nudged?.asked).toBeUndefined();
  // Taps are never limited.
  await f.tap(taps.Yes);
  expect(line.replyMessages).toHaveBeenCalledTimes(11);
  expect(await f.t.query(api.asks.get, { token: TOKEN.owner, id: askId })).toMatchObject({ state: "answered" });
  await f.wait(10 * MINUTE);
  await f.say("status");
  expect(line.replyMessages).toHaveBeenCalledTimes(12);
});

test("an answer in the chat is no news from the team", async () => {
  const f = await setup(), id = await f.create("Printer offline");
  const about = await f.news(id);
  const heard = () => f.t.run(async ({ db }) => (await db.query("lineAiTicketLinks").collect())[0].heardAt);
  const then = await heard();
  await f.wait(DAY);
  await f.quote(about, "Still broken");
  await f.quote(about, "what happened?");
  await f.say("this week");
  expect(f.replied()).toHaveLength(3);
  expect(await heard()).toBe(then);
});

test("the numbers of the bot's messages go after 90 days, and LINE's own push gives them too", async () => {
  const f = await setup(), id = await f.create("Printer offline");
  line.replyMessages.mockResolvedValue("rejected");
  await f.say("status");
  const rows = () => f.t.run(({ db }) => db.query("lineSent").collect());
  expect(await rows()).toMatchObject([{ ticketId: id, chatId: f.chatId, messageId: f.ids.at(-1), joinedAt: f.joinedAt }]);
  expect(Object.keys((await rows())[0]).sort()).toEqual(["_creationTime", "_id", "chatId", "joinedAt", "messageId", "sentAt", "ticketId"]);
  await f.wait(89 * DAY);
  await f.t.mutation(internal.line_news.expire, {});
  expect(await rows()).toHaveLength(1);
  await f.wait(2 * DAY);
  await f.t.mutation(internal.line_news.expire, {});
  expect(await rows()).toEqual([]);
});

test("a purged Ticket takes the numbers of its messages and the words that waited with it", async () => {
  const f = await setup(), id = await f.create("Printer offline");
  await f.close(id);
  await f.arrive();
  await f.quote(f.ids.at(-1)!, "It stopped again");
  const rows = () => f.t.run(async ({ db }) => [(await db.query("lineSent").collect()).length, (await db.query("lineReopens").collect()).length]);
  expect((await rows()).every(count => count > 0)).toBe(true);
  await f.t.mutation(api.tickets.archiveTicket, { token: TOKEN.owner, id, expectedVersion: (await f.ticket(id)).version });
  vi.stubEnv("MEDIA_CLEANUP_ENABLED", "true");
  await f.wait(31 * DAY);
  await f.t.mutation(internal.retention.claimPurges, {});
  for (let step = 0; step < 6; step++) await f.wait(MINUTE);
  expect(await f.t.run(({ db }) => db.get(id))).toBeNull();
  expect(await rows()).toEqual([0, 0]);
});

test("a stranger who owns the chat now gets nothing saved", async () => {
  const f = await setup(), id = await f.create("Printer offline");
  const about = await f.news(id);
  const stranger = await f.t.mutation(fixtures.customer, { username: "someoneelse", projectIds: [f.projectId] });
  await f.t.run(({ db }) => db.patch(f.chatId, { ownerCustomerId: stranger.customerId }));
  const count = f.counts();
  await f.quote(about, "Still broken");
  await f.quote(about, "what happened?");
  expect(await f.saved(id)).toEqual([]);
  expect(f.counts()).toBe(count);
});

test("with several messages in one request, each of LINE’s numbers leads to its own issue", async () => {
  const f = await setup(), printer = await f.create("Printer offline"), logo = await f.create("Logo on receipts");
  await f.yesNo(logo, "Blue or black?");
  await f.wait(MINUTE);
  await f.wait();
  await f.say("status");
  expect(f.replied().at(-1)).toHaveLength(2);
  const [list, question] = f.ids.slice(-2);
  await f.quote(question, "what happened?");
  expect(f.last().words[0]).toMatch(/^POS-0002 /);
  await f.quote(question, "Black, please");
  await f.quote(list, "Black, please");
  expect(f.last().words).toEqual([texts.writeNumber]);
  expect([...await f.saved(printer), ...await f.saved(logo)]).toEqual(["Black, please"]);

  await f.reply(printer, "We ordered a part.");
  await f.reply(logo, "We are drawing it.");
  await f.wait(MINUTE);
  await f.wait();
  expect(f.pushed().at(-1)!.map(message => message.words.join(" ").match(/POS-\d+/)![0])).toEqual(["POS-0001", "POS-0002"]);
  const [first, second] = f.ids.slice(-2);
  await f.quote(first, "About the part");
  await f.quote(second, "About the drawing");
  expect(await f.saved(printer)).toEqual(["About the part"]);
  expect(await f.saved(logo)).toEqual(["Black, please", "About the drawing"]);
});

test("a push tried again after silence keeps the numbers LINE gives with its “already accepted”", async () => {
  const f = await setup(), id = await f.create("Printer offline");
  const { createLine } = await vi.importActual<typeof import("../../convex/adapters/line")>("../../convex/adapters/line");
  const keys: (string | null)[] = [];
  const transport: typeof fetch = async (_url, init) => {
    keys.push(new Headers(init?.headers).get("X-Line-Retry-Key"));
    if (keys.length === 1) throw new Error("no answer");
    return Response.json({ sentMessages: [{ id: "after-silence" }] }, { status: 409, headers: { "x-line-accepted-request-id": "first" } });
  };
  (line.pushMessages as Mock).mockImplementation((to: string, messages: LineMessage[], key: string) => createLine("test-token", transport).pushMessages(to, messages, key));
  await f.reply(id, "We are looking at it.");
  for (let step = 0; step < 2; step++) {
    await f.wait(MINUTE);
    await f.wait();
  }
  expect(keys).toHaveLength(2);
  expect(keys[1]).toBe(keys[0]);
  await f.quote("after-silence", "Still broken");
  expect(await f.saved(id)).toEqual(["Still broken"]);
});

test("a tap on an issue that is open again opens nothing and answers no newer question", async () => {
  const f = await setup();
  const asked = async (title: string) => {
    const id = await f.create(title);
    await f.close(id);
    await f.arrive();
    await f.quote(f.ids.at(-1)!, "It stopped again");
    const { taps } = f.last();
    await f.status(id, "in_progress");
    return { id, taps };
  };
  const opened = async (id: Id<"tickets">) => (await f.t.run(({ db }) => db.query("ticketEvents").withIndex("by_ticket", q => q.eq("ticketId", id)).collect())).length;

  const plain = await asked("Printer offline"), changes = await opened(plain.id);
  await f.tap(plain.taps[texts.openYes]);
  expect(f.last().words).toEqual([`POS-0001 ${texts.added}`]);
  expect(await f.saved(plain.id)).toEqual(["It stopped again"]);
  expect(await opened(plain.id)).toBe(changes);
  expect((await f.ticket(plain.id)).latestReply).not.toHaveProperty("answeredCustomerRequest");

  const questioned = await asked("Dates are wrong");
  await f.reply(questioned.id, "Which till is it?", { requestReply: true, expectedVersion: (await f.ticket(questioned.id)).version });
  await f.tap(questioned.taps[texts.openYes]);
  expect(f.last().words).toEqual([`POS-0002 ${texts.waiting}`]);
  expect(await f.saved(questioned.id)).toEqual([]);
  expect((await f.ticket(questioned.id)).latestReply).toMatchObject({ role: "staff", awaitingCustomer: true });

  const no = await asked("Till offline");
  await f.tap(no.taps[texts.openNo]);
  expect(f.last().words).toEqual([`POS-0003 ${texts.working}`]);
  expect(await f.saved(no.id)).toEqual([]);
});

test("two people tapping yes open it once and save the words once", async () => {
  const f = await setup(), id = await f.create("Printer offline");
  await f.close(id);
  await f.arrive();
  await f.quote(f.ids.at(-1)!, "It stopped again");
  const { taps } = f.last();
  await f.tap(taps[texts.openYes], "Usom");
  await f.tap(taps[texts.openYes], "Unok");
  expect(f.answers().slice(-2)).toEqual([`POS-0001 ${texts.keepGoing}`, `POS-0001 ${texts.closed}`]);
  expect(await f.saved(id)).toEqual(["It stopped again"]);
  const events = await f.t.run(({ db }) => db.query("ticketEvents").withIndex("by_ticket", q => q.eq("ticketId", id)).collect());
  expect(events.filter(event => event.before?.status === "done" && event.after?.status === "in_progress")).toHaveLength(1);
});

test("a day later a tap opens nothing, also before the words are erased", async () => {
  const f = await setup(), id = await f.create("Printer offline");
  await f.close(id);
  await f.arrive();
  await f.quote(f.ids.at(-1)!, "Broken at night");
  const { taps } = f.last();
  vi.setSystemTime(Date.now() + DAY);
  expect((await f.t.run(({ db }) => db.query("lineReopens").collect())).map(row => row.words)).toEqual(["Broken at night"]);
  await f.tap(taps[texts.openYes]);
  expect(f.last().words).toEqual([`POS-0001 ${texts.closed}`]);
  expect(await f.ticket(id)).toMatchObject({ status: "done" });
  expect(await f.saved(id)).toEqual([]);
});

test("a week starts on Monday at midnight in Bangkok, also over the new year", async () => {
  const f = await setup(), sunday = await f.create("Sunday night"), monday = await f.create("Monday midnight");
  const closeAt = async (at: number, id: Id<"tickets">) => {
    vi.setSystemTime(at);
    await f.close(id);
  };
  const told = async (request: string) => {
    await f.say(request);
    return f.last().words[0];
  };
  const fixed = (heading: string, ...issues: string[]) => `${heading}\n\n${[texts.done, ...issues].join("\n")}`;
  // Sunday 23:59 and Monday 00:00 in Bangkok.
  await closeAt(Date.UTC(2026, 10, 22, 16, 59), sunday);
  await closeAt(Date.UTC(2026, 10, 22, 17), monday);
  expect(await told("this week")).toBe(fixed("This week, 23–29 Nov", "POS-0002 Monday midnight"));
  expect(await told("last week")).toBe(fixed("Last week, 16–22 Nov", "POS-0001 Sunday night"));

  const before = await f.create("Before the week"), first = await f.create("First minute"), final = await f.create("Last minute");
  await closeAt(Date.UTC(2026, 11, 27, 16, 59), before);
  await closeAt(Date.UTC(2026, 11, 27, 17), first);
  await closeAt(Date.UTC(2027, 0, 3, 16, 59), final);
  const newYear = ["POS-0005 Last minute", "POS-0004 First minute"];
  expect(await told("this week")).toBe(fixed("This week, 28 Dec – 3 Jan", ...newYear));
  vi.setSystemTime(Date.UTC(2027, 0, 3, 17));
  expect(await told("last week")).toBe(fixed("Last week, 28 Dec – 3 Jan", ...newYear));
});

test("a week shows no word of a priced page and nothing of a restricted issue", async () => {
  const f = await setup(), id = await f.create("Pay by QR"), hidden = await f.create("Wages are wrong");
  await f.price(id, await f.yesNo(id, "OK to start for 8,000 baht?"));
  await f.close(hidden, { problem: "Salaries were short.", changed: "The salary table is right now." });
  await f.restrict(hidden);
  await f.say("this week");
  const [week, question] = f.replied().at(-1)!;
  expect(week.words[0]).toContain(`${texts.waiting}\nPOS-0001 Pay by QR`);
  expect(question.words).toEqual(["POS-0001 Pay by QR", texts.priceReady, texts.open]);
  expect(JSON.stringify((line.replyMessages as Mock).mock.calls.map(([, messages]) => messages))).not.toMatch(/8,000|baht|Wages|salar|POS-0002/i);
});

test("a reply about a restricted or archived issue is read by nobody, the assistant neither", async () => {
  const f = await setup(), restricted = await f.create("Wages are wrong"), archived = await f.create("Old printer"), read = await f.assistant();
  const numbers = [await f.news(restricted), await f.news(archived)];
  await f.restrict(restricted);
  await f.t.mutation(api.tickets.archiveTicket, { token: TOKEN.owner, id: archived, expectedVersion: (await f.ticket(archived)).version });
  for (const quoted of numbers) {
    await f.quote(quoted, "Still broken");
    await f.quote(quoted, "Still broken", { tag: true });
  }
  expect(await read()).toEqual([]);
  // The assistant is on, and reads what is not the bot’s.
  await f.quote("a-persons-message", "the till is broken too", { tag: true });
  expect(await read()).toEqual(["the till is broken too"]);
});

test("a reply between two people is settled before the bot, its Project and its lifecycle are read", async () => {
  const f = await setup(), read: string[] = [];
  await f.t.run(async ctx => {
    // Notes the table of every query, and every other use of the database.
    const db = new Proxy(ctx.db, { get: (target, key) => (...args: unknown[]) => {
      read.push(key === "query" ? String(args[0]) : String(key));
      return (Reflect.get(target, key) as (...args: unknown[]) => unknown).apply(target, args);
    } });
    const taken = await acceptLineTalk({ ...ctx, db } as unknown as MutationCtx, f.botId, [
      { webhookEventId: "between", lineChatId: "Cgroup", timestamp: Date.now(), messageId: "m", quoted: "a-persons-message", words: "thanks", ifOurs: true },
    ]);
    expect(taken.size).toBe(0);
  });
  expect(read).toEqual(["lineTalkEvents", "lineChats", "lineSent"]);
});
