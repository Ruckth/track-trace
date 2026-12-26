// A problem that came back, and what was agreed: the bot asks, and only a tap changes anything.
import { expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { lineTexts } from "../../shared/line-messages";
import { fixtures } from "./identity-harness";
import { lineActSetup, passedOn, type Fixture } from "./line-act-fixture";
import { HOUR, MINUTE } from "./line-talk-fixture";
import { TOKEN } from "./ticket-routing-fixture";

const line = vi.hoisted(() => ({ pushMessages: vi.fn(), replyMessages: vi.fn(), member: vi.fn(), quota: vi.fn() }));
vi.mock("../../convex/adapters/line", async original => ({
  ...await original<typeof import("../../convex/adapters/line")>(), createLine: () => line,
}));

const setup = lineActSetup(line);
const texts = lineTexts.en;
const DAY = 24 * HOUR;
const LINES = { problem: "Nothing printed.", changed: "A new cable.", todo: "Restart the printer." };
const WORDS = "The printer stopped again, nothing comes out";

/** The last message the bot replied with. */
const last = (f: Fixture) => f.replied().at(-1)![0];
const said = (f: Fixture) => last(f).words.join("\n");
const staffView = (f: Fixture, id: Id<"tickets">) => f.t.query(api.tickets.getTicket, { token: TOKEN.owner, id });
const messagesOf = (f: Fixture, id: Id<"tickets">) => f.t.run(async ({ db }) =>
  (await db.query("ticketMessages").withIndex("by_ticket", q => q.eq("ticketId", id)).collect()).map(row => row.body));
const held = (f: Fixture) => f.t.run(({ db }) => db.query("lineReopens").collect());
const change = async (f: Fixture, id: Id<"tickets">, status: "done" | "in_progress", closing?: typeof LINES) => await f.t.mutation(api.tickets.updateTicketStatus, {
  token: TOKEN.owner, id, status, expectedVersion: (await f.ticket(id)).version, ...(closing ? { closing } : {}),
});

/** An issue of the group, fixed with its three lines, and the bot asked whether it is the same. */
async function asked(options: Parameters<typeof setup>[0] = {}, words = WORDS, title: string | null = null) {
  const f = await setup(options), id = await f.create("Receipt printer stopped");
  await change(f, id, "done", LINES);
  await f.wait(3 * MINUTE);
  await f.wait();
  f.says({ intent: "again", ref: "POS-0001", title });
  await f.write(words);
  const { taps } = last(f), said = lineTexts[f.locale];
  return { ...f, id, yes: taps[said.sameYes], no: taps[said.sameNo] };
}

test.each(["en", "th"] as const)("a fixed issue that seems to be back is asked about first, in %s", async locale => {
  const f = await asked({ locale }), words = lineTexts[locale];
  expect(last(f).words).toEqual([
    words.sameAs("POS-0001 Receipt printer stopped", locale === "th" ? "20 พ.ย." : "20 Nov"), `${words.changed}: A new cable.`, words.sameYes, words.sameNo,
  ]);
  // Nothing has happened yet, and the message is erased where it was read.
  expect((await f.ticket(f.id)).status).toBe("done");
  expect((await f.all()).tickets).toHaveLength(1);
  expect(await messagesOf(f, f.id)).toEqual([]);
  expect((await f.all()).intakes.at(-1)).toMatchObject({ state: "acted", text: "", outcome: { intent: "again", did: "asked" } });
  expect(await held(f)).toMatchObject([{ words: WORDS, again: true }]);
});

test("Yes opens it again as Not yet does, marked as come back, with last time's lines", async () => {
  const f = await asked({}, WORDS, "Kitchen printer");
  await f.tap(f.yes);
  expect(said(f)).toBe(`POS-0001 ${texts.openWithLast}`);
  expect(await f.ticket(f.id)).toMatchObject({ status: "in_progress", cameBack: 1 });
  expect(await messagesOf(f, f.id)).toEqual([WORDS]);
  expect(await staffView(f, f.id)).toMatchObject({ cameBack: 1 });
  expect((await f.t.query(api.tickets.getTicket, { token: TOKEN.customer, id: f.id }))).not.toHaveProperty("cameBack");
  expect(await f.t.query(api.closings.lastTime, { token: TOKEN.owner, ticketId: f.id })).toEqual(LINES);
  const [read] = await f.t.query(api.agent.read, { token: TOKEN.owner, refs: ["POS-0001"] });
  expect(read).toMatchObject({ again: 1, lastTime: LINES });
  await expectErased(f);
  // Fixed once more, it is not come back a second time until it is opened again.
  await change(f, f.id, "done", LINES);
  expect(await f.ticket(f.id)).toMatchObject({ cameBack: 1 });
  expect(await f.t.query(api.closings.lastTime, { token: TOKEN.owner, ticketId: f.id })).toBeNull();
  const [fixed] = await f.t.query(api.agent.read, { token: TOKEN.owner, refs: ["POS-0001"] });
  expect(fixed).toMatchObject({ again: 1 });
  expect(fixed).not.toHaveProperty("lastTime");
  await change(f, f.id, "in_progress");
  expect(await f.ticket(f.id)).toMatchObject({ cameBack: 2 });
});

test("taking back the opening takes back the mark, and a close that was taken back is not last time", async () => {
  const f = await asked();
  const { eventId } = await change(f, f.id, "in_progress") as { eventId: Id<"ticketEvents"> };
  expect((await f.ticket(f.id)).cameBack).toBe(1);
  await f.t.mutation(api.tickets.undoTicketStatus, { token: TOKEN.owner, eventId, expectedVersion: (await f.ticket(f.id)).version });
  expect(await f.ticket(f.id)).not.toHaveProperty("cameBack");
  // Resolved anew with other lines, and that taken back: the lines before it are what was done.
  await change(f, f.id, "in_progress");
  const closed = await change(f, f.id, "done", { problem: "Other.", changed: "Nothing.", todo: "" }) as { eventId: Id<"ticketEvents"> };
  await f.t.mutation(api.tickets.undoTicketStatus, { token: TOKEN.owner, eventId: closed.eventId, expectedVersion: (await f.ticket(f.id)).version });
  expect(await f.t.query(api.closings.lastTime, { token: TOKEN.owner, ticketId: f.id })).toEqual(LINES);
});

test("No files the same words as a new issue, so nobody types twice", async () => {
  const f = await asked();
  await f.tap(f.no);
  await expectErased(f);
  const tickets = (await f.all()).tickets;
  expect(tickets).toHaveLength(2);
  expect(tickets[1]).toMatchObject({ title: WORDS, description: WORDS, status: "new", createdVia: "line", origin: "customer" });
  // The answer to a new issue also asks whether work can go on (line_new_issue_joined.test.ts).
  expect(said(f)).toBe([`POS-0002 ${WORDS}`, texts.sentToTeam, texts.canWork, texts.workYes, texts.workNo].join("\n"));
  expect((await f.ticket(f.id))).toMatchObject({ status: "done" });
  expect((await f.ticket(f.id))).not.toHaveProperty("cameBack");
  expect((await f.t.run(({ db }) => db.get(f.chatId)))!.itselfOpened).toMatchObject({ count: 1 });
});

test("the title of No is the AI's when it gave one, else the first words", async () => {
  const f = await setup(), id = await f.create("Receipt printer stopped");
  await change(f, id, "done");
  f.says({ intent: "again", ref: "POS-0001", title: "Kitchen printer" });
  await f.write(WORDS);
  await f.tap(last(f).taps[texts.sameNo]);
  expect((await f.all()).tickets[1]).toMatchObject({ title: "Kitchen printer", description: WORDS });
  const long = `${"word ".repeat(40)}end`;
  f.says({ intent: "again", ref: "POS-0001" });
  await f.write(long);
  await f.tap(last(f).taps[texts.sameNo]);
  const { title, description } = (await f.all()).tickets[2];
  expect(title.length).toBeLessThanOrEqual(100);
  expect(title).toMatch(/^word word .*word…$/);
  expect(description).toBe(long);
});

test.each<[string, object, "LINE_AI_ACT_DAILY_ISSUES" | "LINE_AI_ACT_CREATE_OFF"]>([
  ["ten issues were opened today", { itselfOpened: { day: Date.UTC(2026, 10, 19, 17), count: 10 } }, "LINE_AI_ACT_DAILY_ISSUES"],
  ["new issues are off for the chat", { allowCreate: false }, "LINE_AI_ACT_CREATE_OFF"],
])("No when %s goes to the team with the words", async (_name, patch, warning) => {
  const f = await asked();
  await f.t.run(({ db }) => db.patch(f.chatId, patch));
  await f.tap(f.no);
  expect((await f.all()).tickets).toHaveLength(1);
  await passedOn(f, WORDS, warning);
  expect((await f.all()).drafts.at(-1)!.suggestion).toMatchObject({ intent: "create", title: WORDS });
  const page = await f.t.query(api.line_ai_reviews.list, { token: TOKEN.owner, projectId: f.projectId, paginationOpts: { numItems: 10, cursor: null } });
  expect(page.page).toMatchObject([{ state: "review", text: WORDS, warning }]);
});

test.each<[string, string, string | null]>([
  // 100 characters as a person counts them, 101 as a Ticket does.
  ["a long Thai message with one emoji", `${"ก".repeat(99)}🙂`, null],
  ["a title of emojis from the AI", WORDS, "🙂".repeat(60)],
])("No opens an issue for %s, with a title a Ticket takes", async (_name, words, title) => {
  const f = await asked({}, words, title);
  await f.tap(f.no);
  const made = (await f.all()).tickets[1];
  expect(made.description).toBe(words);
  expect(made.title.length).toBeLessThanOrEqual(100);
  expect(made.title).toMatch(title === null ? /^ก+…$/ : /^(🙂)+…$/u);
  expect(said(f)).toContain(texts.sentToTeam);
});

test("a new problem with a long title of emojis is opened too", async () => {
  const f = await setup();
  f.says({ intent: "report", title: "🙂".repeat(60) });
  await f.write("The printer is broken");
  const [made] = (await f.all()).tickets;
  expect(made.title).toMatch(/^(🙂)+…$/u);
  expect(made.title.length).toBeLessThanOrEqual(100);
});

const updateChat = async (f: Fixture, settings: { ownerCustomerId?: Id<"customers">; allowCreate: boolean }) => {
  await f.t.mutation(api.line.updateChat, { token: TOKEN.owner, chatId: f.chatId, joinedAt: f.joinedAt, approve: false, notify: "own", ...settings });
};
const connectAgain = async (f: Fixture) => {
  for (const enabled of [false, true]) await f.t.mutation(api.line.updateBot, { token: TOKEN.owner, botId: f.botId, enabled });
};

test.each<[string, (f: Fixture) => Promise<unknown>, boolean]>([
  ["the Ticket owner is taken off the chat", f => updateChat(f, { allowCreate: true }), true],
  ["new issues are switched off for the chat", f => updateChat(f, { ownerCustomerId: f.customerId, allowCreate: false }), true],
  ["the assistant is switched off", f => f.turn(false), false],
  ["the bot is connected again", connectAgain, false],
  ["the bot is connected again and the assistant turned on", async f => { await connectAgain(f); await f.turn(true, true); await f.wait(); }, true],
  ["a new issue is not allowed and the assistant was turned off and on", async f => {
    await updateChat(f, { ownerCustomerId: f.customerId, allowCreate: false });
    await f.turn(false);
    await f.turn(true, true);
    await f.wait();
  }, true],
])("No after %s says passed only when staff can see the words", async (_name, make, visible) => {
  const f = await asked();
  await make(f);
  // With an owner and leave to create, a new issue is simply opened.
  if (_name.includes("assistant") || _name.includes("connected")) await f.t.run(({ db }) => db.patch(f.chatId, { allowCreate: false }));
  await f.tap(f.no);
  expect((await f.all()).tickets).toHaveLength(1);
  expect(said(f)).toBe(visible ? texts.passed : texts.notPassed);
  expect((await f.review()).map(row => row.state === "review" && row.text)).toEqual(visible ? [WORDS] : []);
  await expectErased(f);
});

test("words handed to staff late in the day wait the whole time from then", async () => {
  const f = await asked();
  await f.wait(23 * HOUR);
  await f.wait();
  await updateChat(f, { ownerCustomerId: f.customerId, allowCreate: false });
  await f.tap(f.no);
  const { drafts, intakes } = await f.all();
  expect(drafts.at(-1)!.expiresAt - Date.now()).toBeGreaterThan(6 * DAY);
  expect(intakes.at(-1)!.expiresAt).toBe(drafts.at(-1)!.expiresAt);
  await f.wait(2 * DAY);
  await f.wait();
  expect(await f.review()).toMatchObject([{ state: "review", text: WORDS }]);
});

test("only the chat that was asked can answer, with Yes and with No", async () => {
  const f = await asked();
  await f.t.run(async ({ db }) => {
    const other = (await db.query("lineChats").withIndex("by_bot_chat", q => q.eq("botId", f.botId).eq("lineChatId", "Cother")).unique())!;
    await db.patch(other._id, { ownerCustomerId: f.customerId });
  });
  const count = f.replied().length;
  await f.tap(f.no, "Usom", "Cother");
  await f.tap(f.yes, "Usom", "Cother");
  expect(f.replied()).toHaveLength(count);
  expect((await f.all()).tickets).toHaveLength(1);
  expect(await held(f)).toMatchObject([{ words: WORDS }]);
});

test("closing and taking that back is not coming back", async () => {
  const f = await setup(), id = await f.create("Receipt printer stopped");
  const { eventId } = await change(f, id, "done") as { eventId: Id<"ticketEvents"> };
  await f.t.mutation(api.tickets.undoTicketStatus, { token: TOKEN.owner, eventId, expectedVersion: (await f.ticket(id)).version });
  expect((await f.ticket(id)).status).not.toBe("done");
  expect(await f.ticket(id)).not.toHaveProperty("cameBack");
});

/** Ten things said in ten minutes: no more is said or asked. */
async function saidAll(f: Fixture) {
  f.says({ intent: "status" });
  for (let count = 0; count < 10; count++) await f.write(`Question ${count}`);
  expect(f.answers()).toHaveLength(10);
}

test.each<[string, Parameters<Fixture["says"]>[0]]>([
  ["whether it is the same", { intent: "again", ref: "POS-0001" }],
  ["what was agreed", { intent: "agreed", ref: "POS-0001" }],
])("past the answer limit %s goes to staff instead", async (_name, part) => {
  const f = await setup(), id = await f.create("Receipt printer stopped");
  if ("intent" in part && part.intent === "again") await change(f, id, "done");
  await saidAll(f);
  f.says(part);
  await f.write(WORDS);
  expect(f.answers()).toHaveLength(10);
  expect((await f.all()).intakes.at(-1)).toMatchObject({ state: "draft", text: WORDS });
  expect(await held(f)).toEqual([]);
});

test("two people tapping gives one result", async () => {
  const f = await asked();
  await f.tap(f.yes);
  await f.tap(f.yes, "Unok");
  expect(said(f)).toBe(`POS-0001 ${texts.closed}`);
  await f.tap(f.no, "Unok");
  expect(said(f)).toBe(texts.closed);
  expect((await f.all()).tickets).toHaveLength(1);
  expect(await messagesOf(f, f.id)).toEqual([WORDS]);

  // And two taps on No open one issue.
  await change(f, f.id, "done");
  f.says({ intent: "again", ref: "POS-0001" });
  await f.write("Back once more");
  const { taps } = last(f);
  await f.tap(taps[texts.sameNo]);
  await f.tap(taps[texts.sameNo], "Unok");
  expect((await f.all()).tickets).toHaveLength(2);
});

/** Nothing of the message is left: not its words, and not the title the AI read from them. */
const expectErased = async (f: Fixture) => {
  const row = (await held(f)).at(-1)!;
  for (const field of ["words", "title", "points"]) expect(row).not.toHaveProperty(field);
};

test("a tap after a day says the question is closed", async () => {
  const f = await asked({}, WORDS, "Kitchen printer");
  expect((await held(f))[0]).toMatchObject({ words: WORDS, title: "Kitchen printer" });
  await f.wait(DAY);
  await f.wait();
  await expectErased(f);
  await f.tap(f.yes);
  expect(said(f)).toBe(`POS-0001 ${texts.closed}`);
  await f.tap(f.no);
  expect(said(f)).toBe(texts.closed);
  expect((await f.all()).tickets).toHaveLength(1);
  expect((await f.ticket(f.id)).status).toBe("done");
});

test("opened meanwhile, Yes only adds the words; fixed again meanwhile, an old Yes is closed", async () => {
  const f = await asked();
  await change(f, f.id, "in_progress");
  await f.tap(f.yes);
  expect(said(f)).toBe(`POS-0001 ${texts.added}`);
  expect(await messagesOf(f, f.id)).toEqual([WORDS]);
  expect((await f.ticket(f.id)).cameBack).toBe(1);

  await change(f, f.id, "done");
  f.says({ intent: "again", ref: "POS-0001" });
  await f.write("Back once more");
  const { taps } = last(f);
  await change(f, f.id, "in_progress");
  await change(f, f.id, "done");
  await f.tap(taps[texts.sameYes]);
  // The old button changes nothing, and the words are not lost.
  await handedOver(f, "Back once more");
  expect((await f.ticket(f.id)).status).toBe("done");
  expect(await messagesOf(f, f.id)).toEqual([WORDS]);
});

test("Yes after the team asked something hands the words to staff, not to the question", async () => {
  const f = await asked({}, WORDS, "Kitchen printer");
  await change(f, f.id, "in_progress");
  await f.reply(f.id, "Which printer is it?", { requestReply: true, expectedVersion: (await f.ticket(f.id)).version });
  await f.wait(MINUTE);
  await f.wait();
  await f.tap(f.yes);
  await handedOver(f, WORDS);
  expect(await messagesOf(f, f.id)).not.toContain(WORDS);
  await expectErased(f);
});

/** The chat reads that it was passed on, and staff find the words with what they were about. */
async function handedOver(f: Fixture, words: string) {
  expect(said(f)).toBe(`POS-0001 ${texts.passed}`);
  expect(await f.review()).toMatchObject([{ state: "review", text: words, understood: { intent: "again", ref: "POS-0001" } }]);
}

test.each<[string, (f: Fixture, id: Id<"tickets">) => Promise<unknown>]>([
  ["restricted", (f, id) => f.restrict(id)],
  ["archived", async (f, id) => f.t.mutation(api.tickets.archiveTicket, { token: TOKEN.owner, id, expectedVersion: (await f.ticket(id)).version })],
  ["deleted", (f, id) => f.t.run(async ({ db }) => {
    for (const row of await db.query("lineReopens").collect()) await db.delete(row._id);
    await db.delete(id);
  })],
])("an issue %s since the question is not named, and nothing of it is changed", async (name, make) => {
  const f = await asked();
  await make(f, f.id);
  const before = await f.t.run(({ db }) => db.get(f.id));
  await f.tap(f.yes);
  expect(said(f)).toBe(texts.closed);
  expect(await f.t.run(({ db }) => db.get(f.id))).toEqual(before);
  expect(await messagesOf(f, f.id)).toEqual([]);
  // What is new is new, whatever became of the old one.
  await f.tap(f.no);
  if (name === "deleted") expect(said(f)).toBe(texts.closed);
  else expect(said(f)).toContain(texts.sentToTeam);
});

test("an unsent message leaves no question that works", async () => {
  const f = await asked({}, WORDS, "Kitchen printer");
  const [{ messageId }] = await held(f);
  await f.receive({ type: "unsend", unsend: { messageId } });
  await expectErased(f);
  await f.tap(f.yes);
  expect(said(f)).toBe(`POS-0001 ${texts.closed}`);
  await f.tap(f.no);
  expect(said(f)).toBe(texts.closed);
  expect((await f.all()).tickets).toHaveLength(1);
  expect(await messagesOf(f, f.id)).toEqual([]);
});

test.each<[string, (f: Fixture, id: Id<"tickets">) => Promise<unknown>]>([
  ["another chat's issue", (f, id) => f.t.run(async ({ db }) => {
    const other = (await db.query("lineChats").withIndex("by_bot_chat", q => q.eq("botId", f.botId).eq("lineChatId", "Cother")).unique())!;
    const link = (await db.query("lineAiTicketLinks").withIndex("by_ticket", q => q.eq("ticketId", id)).unique())!;
    await db.patch(link._id, { chatId: other._id });
  })],
  ["a Restricted issue", (f, id) => f.restrict(id)],
  ["one fixed more than 90 days ago", async f => { await f.wait(91 * DAY); await f.wait(); }],
  ["somebody else's issue", (f, id) => f.t.run(async ({ db }) => db.patch(id, { ownerCustomerId: undefined }))],
])("%s is never asked about", async (_name, make) => {
  const f = await setup(), id = await f.create("Receipt printer stopped");
  await change(f, id, "done");
  await make(f, id);
  f.says({ intent: "again", ref: "POS-0001" });
  await f.write(WORDS);
  await passedOn(f, WORDS);
  expect(f.replied().flatMap(sent => Object.keys(sent[0].taps))).toEqual([]);
  expect(await held(f)).toEqual([]);
});

test("without a Ticket owner, or with the switch off, nothing is asked and nothing is opened", async () => {
  const f = await asked();
  await f.t.run(({ db }) => db.patch(f.chatId, { ownerCustomerId: undefined }));
  // Without an owner the chat hears about no issue, so none is named.
  await f.tap(f.yes);
  expect(said(f)).toBe(texts.closed);
  await f.tap(f.no);
  await passedOn(f, WORDS, "LINE_AI_ACT_NO_OWNER");
  expect((await f.all()).tickets).toHaveLength(1);
  vi.stubEnv("LINE_TALK_ENABLED", "false");
  const count = f.replied().length;
  await f.tap(f.yes);
  expect(f.replied()).toHaveLength(count);
  expect((await f.ticket(f.id)).status).toBe("done");
});

test("a reply about a closed issue has one question, also when the AI reads it as come back", async () => {
  const f = await setup(), id = await f.create("Receipt printer stopped"), about = await f.news(id);
  await change(f, id, "done");
  f.says({ intent: "again", ref: "POS-0001" });
  const count = f.replied().length;
  await f.quote(about, "it stopped again");
  expect(f.replied()).toHaveLength(count + 1);
  expect(last(f).words).toContain(texts.openAgain);
  expect(await held(f)).toHaveLength(1);
  expect((await held(f))[0]).not.toHaveProperty("again");
});

/** One open issue, and the AI reads a message as something to write down. */
async function toAgree(points: string[], options: Parameters<typeof setup>[0] = {}) {
  const f = await setup(options), id = await f.create("Logo on receipts");
  f.says({ intent: "agree", points });
  await f.write("Please note this");
  const { taps } = last(f), words = lineTexts[f.locale];
  return { ...f, id, right: taps[words.right], wrong: taps[words.notRight] };
}
const agreements = (f: Fixture) => f.t.run(({ db }) => db.query("ticketAgreements").collect());
const shown = (f: Fixture, id: Id<"tickets">, token = TOKEN.owner) => f.t.query(api.agreements.forTicket, { token, ticketId: id });
const agreedAbout = async (f: Fixture, ref: string | null = null) => {
  f.says({ intent: "agreed", ref });
  await f.write("What did we agree?");
  return said(f);
};

test.each(["en", "th"] as const)("points are shown and confirmed before they count, in %s", async locale => {
  const points = locale === "th" ? ["โลโก้สีน้ำเงิน", "ค่าทำ 500 บาท"] : ["Logo in blue", "It costs 500 baht"];
  const f = await toAgree(points, { locale }), words = lineTexts[locale];
  expect(last(f).words).toEqual(["POS-0001 Logo on receipts", words.rightQuestion, `• ${points[0]}`, `• ${points[1]}`, words.wish, words.right, words.notRight]);
  expect(await agreements(f)).toEqual([]);
  expect((await f.ticket(f.id))).not.toHaveProperty("agreed");
  expect(await agreedAbout(f)).toBe(`POS-0001 Logo on receipts\n${words.nothingAgreed}`);

  line.member.mockResolvedValue({ displayName: "Nok" });
  await f.tap(f.right, "Unok");
  expect(said(f)).toBe(`POS-0001 ${words.writtenDown}`);
  expect(await agreements(f)).toMatchObject([{ points, ticketId: f.id }]);
  const day = locale === "th" ? "20 พ.ย." : "20 Nov";
  expect(await agreedAbout(f)).toBe(`POS-0001 Logo on receipts\n${words.agreedBy(day, "Nok")}\n• ${points[0]}\n• ${points[1]} (${words.wish})`);
  // Nothing else is read from the points: no day, no price, no change of the issue.
  expect(await f.ticket(f.id)).toMatchObject({ status: "new", agreed: true });
  expect(await f.ticket(f.id)).not.toHaveProperty("plannedFor");
  const view = { by: "Nok", points: [{ text: points[0], wish: false }, { text: points[1], wish: true }], replaced: false };
  expect((await shown(f, f.id))!.rows).toMatchObject([view]);
  expect((await shown(f, f.id, TOKEN.customer))!.rows).toMatchObject([view]);
  const [read] = await f.t.query(api.agent.read, { token: TOKEN.owner, refs: ["POS-0001"] });
  expect(read).toMatchObject({ agreement: { by: "Nok", points: view.points } });
});

test("Not right erases the points, and a second tap changes nothing", async () => {
  const f = await toAgree(["Logo in blue"]);
  await f.tap(f.wrong);
  expect(said(f)).toBe(`POS-0001 ${texts.writeAgain}`);
  expect((await held(f))[0]).not.toHaveProperty("points");
  await f.tap(f.right, "Unok");
  expect(said(f)).toBe(`POS-0001 ${texts.closed}`);
  expect(await agreements(f)).toEqual([]);
});

test("two people tapping Right writes it down once", async () => {
  const f = await toAgree(["Logo in blue"]);
  await f.tap(f.right);
  await f.tap(f.right, "Unok");
  expect(said(f)).toBe(`POS-0001 ${texts.closed}`);
  expect(await agreements(f)).toHaveLength(1);
});

test.each<[string, (f: Fixture, id: Id<"tickets">) => Promise<unknown>, string]>([
  ["restricted", (f, id) => f.restrict(id), texts.closed],
  ["archived", async (f, id) => f.t.mutation(api.tickets.archiveTicket, { token: TOKEN.owner, id, expectedVersion: (await f.ticket(id)).version }), texts.closed],
  ["a day old", async f => { await f.wait(DAY); await f.wait(); }, `POS-0001 ${texts.closed}`],
  ["unsent", async f => f.receive({ type: "unsend", unsend: { messageId: (await held(f))[0].messageId } }), `POS-0001 ${texts.closed}`],
])("a question about points that is %s by the tap writes nothing down", async (_name, make, answer) => {
  const f = await toAgree(["Logo in blue"]);
  await make(f, f.id);
  await f.tap(f.right);
  expect(said(f)).toBe(answer);
  expect(await agreements(f)).toEqual([]);
});

test("points belong to one issue: with two open and none named, the team looks", async () => {
  const f = await setup();
  await f.create("Printer offline");
  const logo = await f.create("Logo on receipts");
  for (const part of [{ intent: "agree" as const, points: ["Friday"] }, { intent: "agreed" as const }]) {
    f.says(part);
    await f.write("What about it");
    await passedOn(f, "What about it");
  }
  expect(await held(f)).toEqual([]);
  f.says({ intent: "agree", ref: "POS-0002", points: ["Blue"] });
  await f.write("Note it on the logo one");
  await f.tap(last(f).taps[texts.right]);
  expect(await agreements(f)).toMatchObject([{ ticketId: logo }]);
  // No open issue at all is as unclear.
  await change(f, logo, "done");
  await change(f, (await f.all()).tickets[0]._id, "done");
  f.says({ intent: "agree", points: ["Blue"] });
  await f.write("And this");
  await passedOn(f, "And this");
});

test("a newer agreement replaces the older one, which stays in history, and an old question cannot undo that", async () => {
  const f = await toAgree(["Logo in blue"]);
  await f.tap(f.right);
  f.says({ intent: "agree", points: ["Logo in green"] });
  await f.write("Green after all");
  const green = last(f).taps[texts.right];
  await f.wait(MINUTE);
  f.says({ intent: "agree", points: ["Logo in red"] });
  await f.write("Red after all");
  await f.tap(last(f).taps[texts.right]);
  await f.tap(green);
  expect(said(f)).toBe(`POS-0001 ${texts.closed}`);
  expect((await shown(f, f.id))!.rows).toMatchObject([
    { points: [{ text: "Logo in red" }], replaced: false }, { points: [{ text: "Logo in blue" }], replaced: true },
  ]);
  expect((await shown(f, f.id, TOKEN.customer))!.rows).toMatchObject([{ points: [{ text: "Logo in red" }] }]);
  expect(await agreedAbout(f, "POS-0001")).toContain("• Logo in red");
  expect(said(f)).not.toContain("blue");
});

test("an old question cannot bring back what was taken back", async () => {
  const f = await toAgree(["Logo in blue"]);
  await f.wait(MINUTE);
  f.says({ intent: "agree", points: ["Logo in red"] });
  await f.write("Red after all");
  await f.tap(last(f).taps[texts.right]);
  const [red] = await agreements(f);
  await f.t.mutation(api.agreements.takeBack, { token: TOKEN.owner, agreementId: red._id });
  await f.tap(f.right);
  expect(said(f)).toBe(`POS-0001 ${texts.closed}`);
  expect(await agreements(f)).toHaveLength(1);
  expect((await shown(f, f.id))!.current).toBeNull();
});

test("points are asked and written only for an issue of the chat's Ticket owner", async () => {
  const f = await toAgree(["Logo in blue"]);
  await f.patch(f.id, { ownerCustomerId: undefined });
  await f.tap(f.right);
  expect(said(f)).toBe(`POS-0001 ${texts.closed}`);
  expect(await agreements(f)).toEqual([]);
  const count = (await held(f)).length;
  f.says({ intent: "agree", ref: "POS-0001", points: ["Logo in green"] });
  await f.write("Green after all");
  await passedOn(f, "Green after all");
  expect(await held(f)).toHaveLength(count);
});

test("a reply about one issue writes the points on that one", async () => {
  const f = await setup();
  await f.create("Printer offline");
  const logo = await f.create("Logo on receipts"), about = await f.news(logo);
  f.says({ intent: "agree", points: ["Blue"] });
  await f.quote(about, "Note this");
  await f.tap(last(f).taps[texts.right]);
  expect(await agreements(f)).toMatchObject([{ ticketId: logo }]);
});

/** Confirmed, and whatever it took to say so has gone. */
async function agreed() {
  const f = await toAgree(["Logo in blue"]);
  await f.tap(f.right);
  const [{ _id }] = await agreements(f);
  line.pushMessages.mockClear();
  return { ...f, agreementId: _id };
}
const takeBack = (f: Fixture, agreementId: Id<"ticketAgreements">) => f.t.mutation(api.agreements.takeBack, { token: TOKEN.owner, agreementId });
const putBack = (f: Fixture, agreementId: Id<"ticketAgreements">) => f.t.mutation(api.agreements.putBack, { token: TOKEN.owner, agreementId });
const goes = async (f: Fixture, ms = 3 * MINUTE) => { await f.wait(ms); await f.wait(); };

test("staff take one back, and the group is told once in one line", async () => {
  const f = await agreed();
  expect(await takeBack(f, f.agreementId)).toBe(true);
  expect(await takeBack(f, f.agreementId)).toBe(false);
  await goes(f);
  expect(f.pushed()).toEqual([[{ words: [`POS-0001 Logo on receipts\n${texts.takenBack("20 Nov")}`], taps: {}, links: [] }]]);
  expect(await agreedAbout(f)).toContain(texts.nothingAgreed);
  expect((await shown(f, f.id, TOKEN.customer))!.rows).toEqual([]);
  expect((await shown(f, f.id))!.current).toBeNull();
  expect((await shown(f, f.id))!.rows).toMatchObject([{ takenBackAt: expect.any(Number) }]);
});

test("Undo within the waiting time sends nothing", async () => {
  const f = await agreed();
  await takeBack(f, f.agreementId);
  await f.wait(MINUTE);
  expect(await putBack(f, f.agreementId)).toBe(true);
  await goes(f);
  expect(f.pushed()).toEqual([]);
  expect((await shown(f, f.id))!.current).toBe(f.agreementId);
});

test("taken back a second time, the group hears it only after the whole time for Undo", async () => {
  const f = await agreed();
  await takeBack(f, f.agreementId);
  await f.wait(MINUTE);
  await putBack(f, f.agreementId);
  await f.wait(55_000);
  await takeBack(f, f.agreementId);
  await goes(f, MINUTE);
  expect(f.pushed()).toEqual([]);
  await goes(f, 2 * MINUTE);
  expect(f.pushed()).toHaveLength(1);
});

test("nothing is said about one taken back once a newer one is confirmed", async () => {
  const f = await agreed();
  await takeBack(f, f.agreementId);
  f.says({ intent: "agree", points: ["Logo in green"] });
  await f.write("Green after all");
  await f.tap(last(f).taps[texts.right]);
  await goes(f);
  expect(f.pushed()).toEqual([]);
});

test("taken back at night, the group hears it at 8:00, and not from another chat's switch", async () => {
  const f = await agreed();
  // 23:00 in Bangkok.
  await f.wait(13 * HOUR);
  await takeBack(f, f.agreementId);
  await goes(f, HOUR);
  expect(f.pushed()).toEqual([]);
  await goes(f, 8 * HOUR + MINUTE);
  expect(f.pushed()).toHaveLength(1);
  await putBack(f, f.agreementId);
  await f.t.run(({ db }) => db.patch(f.chatId, { notify: "off" }));
  await takeBack(f, f.agreementId);
  await goes(f);
  expect(f.pushed()).toHaveLength(1);
});

test("only staff of the Project take back, only the newest, and a purged issue takes its agreements", async () => {
  const f = await agreed();
  await expect(f.t.mutation(api.agreements.takeBack, { token: TOKEN.customer, agreementId: f.agreementId })).rejects.toThrow();
  const stranger = await f.t.mutation(fixtures.customer, { username: "someoneelse", projectIds: [f.projectId] });
  expect(await f.t.query(api.agreements.forTicket, { token: stranger.session, ticketId: f.id })).toBeNull();
  f.says({ intent: "agree", points: ["Logo in green"] });
  await f.write("Green after all");
  await f.tap(last(f).taps[texts.right]);
  expect(await takeBack(f, f.agreementId)).toBe(false);

  await f.t.mutation(api.tickets.archiveTicket, { token: TOKEN.owner, id: f.id, expectedVersion: (await f.ticket(f.id)).version });
  expect(await takeBack(f, (await agreements(f))[1]._id)).toBe(false);
  vi.stubEnv("MEDIA_CLEANUP_ENABLED", "true");
  await f.wait(31 * DAY);
  await f.t.mutation(internal.retention.claimPurges, {});
  for (let step = 0; step < 6; step++) await f.wait(MINUTE);
  expect(await f.t.run(({ db }) => db.get(f.id))).toBeNull();
  expect(await agreements(f)).toEqual([]);
  expect(await held(f)).toEqual([]);
});

test("past ten answers in ten minutes nothing is asked: it goes to the team", async () => {
  const f = await setup();
  await f.create("Logo on receipts");
  f.says({ intent: "status" });
  for (let count = 0; count < 10; count++) await f.write(`Question ${count}`);
  f.says({ intent: "agree", points: ["Blue"] });
  await f.write("Note it");
  expect(f.answers()).toHaveLength(10);
  expect((await f.all()).drafts).toHaveLength(1);
  expect(await held(f)).toEqual([]);
});
