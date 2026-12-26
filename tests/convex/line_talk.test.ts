import { expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { lineTexts } from "../../shared/line-messages";
import { fixtures } from "./identity-harness";
import { HOUR, lineTalkSetup, MINUTE, MORNING } from "./line-talk-fixture";
import { TOKEN } from "./ticket-routing-fixture";

const line = vi.hoisted(() => ({ pushMessages: vi.fn(), replyMessages: vi.fn(), member: vi.fn(), quota: vi.fn() }));
vi.mock("../../convex/adapters/line", async original => ({
  ...await original<typeof import("../../convex/adapters/line")>(), createLine: () => line,
}));

const setup = lineTalkSetup(line);
const texts = lineTexts.en;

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
