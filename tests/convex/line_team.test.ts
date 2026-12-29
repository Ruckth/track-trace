// A colleague in a customer's LINE group, marked as Team once: their words are the team's, and every button stays the customer's.
import { expect, test, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { lineTexts } from "../../shared/line-messages";
import { bangkokDay } from "../../shared/planned-day";
import { ticketsText } from "../../shared/ticket-text";
import { lineActSetup, type Fixture } from "./line-act-fixture";
import { HOUR, MINUTE } from "./line-talk-fixture";
import { TOKEN } from "./ticket-routing-fixture";

const line = vi.hoisted(() => ({ pushMessages: vi.fn(), replyMessages: vi.fn(), member: vi.fn(), quota: vi.fn() }));
vi.mock("../../convex/adapters/line", async original => ({
  ...await original<typeof import("../../convex/adapters/line")>(), createLine: () => line,
}));

const setup = lineActSetup(line);
const texts = lineTexts.en;
const BOY = "Uboy";

/** `ai`: the bot answers by itself. Without it no AI reads anything. */
async function colleague({ ai = false } = {}) {
  const f = await setup({ itself: ai });
  if (!ai) { await f.turn(false); await f.wait(); }
  line.member.mockImplementation(async (_kind: string, _chat: string, userId: string) => ({ displayName: userId === BOY ? "Boy" : "Som" }));
  let said = 0;
  const group = (userId: string, groupId: string) => ({ source: { type: "group", groupId, userId } });
  /** Somebody replies to a message of the bot. */
  const reply = async (userId: string, quoted: string, text: string, { groupId = "Cgroup", event, message }: { groupId?: string; event?: string; message?: string } = {}) => {
    const n = ++said;
    await f.receive({ type: "message", ...group(userId, groupId), message: { id: message ?? `said-${n}`, type: "text", quotedMessageId: quoted, text } }, event ?? `said-event-${n}`, groupId);
    if (ai) await f.read();
  };
  /** Somebody tags the bot. */
  const tag = async (userId: string, words: string, groupId = "Cgroup") => {
    const n = ++said, name = "@POS Help";
    await f.receive({ type: "message", ...group(userId, groupId), message: {
      id: `tagged-${n}`, type: "text", text: `${name} ${words}`, mention: { mentionees: [{ type: "user", index: 0, length: name.length, userId: "Ubot", isSelf: true }] },
    } }, `tagged-event-${n}`, groupId);
    if (ai) await f.read();
  };
  const tap = async (userId: string, data: string) => { await f.tap(data, userId); await f.wait(); };
  const people = (chatId = f.chatId) => f.t.query(api.line.listPeople, { token: TOKEN.owner, chatId });
  const mark = async (name: string, team = true) => {
    const person = (await people()).find(row => row.name === name)!;
    await f.t.mutation(api.line.setTeam, { token: TOKEN.owner, personId: person.personId, team });
  };
  const thread = async (id: Id<"tickets">, token = TOKEN.owner) =>
    (await f.t.query(api.conversations.page, { token, id, paginationOpts: { numItems: 30, cursor: null } })).page.reverse();
  const rows = () => f.t.run(({ db }) => db.query("ticketMessages").collect());
  /** Everything the bot has sent to LINE, as one text. */
  const sent = () => JSON.stringify([...line.pushMessages.mock.calls, ...line.replyMessages.mock.calls]);
  /** The words of each answer by free reply. */
  const answers = () => f.answers();
  return { ...f, reply, tag, tap, people, mark, thread, rows, sent, said: answers };
}
type Team = Awaited<ReturnType<typeof colleague>>;

/** An issue of the group with one message of the bot about it, and Boy marked after writing once. */
async function marked(options?: { ai?: boolean }) {
  const f = await colleague(options);
  const id = await f.create("Printer offline"), about = await f.news(id);
  await f.tag(BOY, "status");
  await f.mark("Boy");
  return { ...f, id, about };
}
const inbox = (f: Team, kind = "reply") => f.t.run(async ({ db }) => (await db.query("customerInbox").collect()).filter(item => item.kind === kind));

test("before the mark the words are the customer's; after it they are the team's, and older ones only change their label", async () => {
  const f = await colleague(), id = await f.create("Printer offline"), about = await f.news(id);
  await f.reply(BOY, about, "I will check the cable");
  expect(await f.thread(id)).toMatchObject([{ role: "staff" }, { role: "customer", lineName: "Boy", linePerson: expect.any(String) }]);
  await f.mark("Boy");
  line.pushMessages.mockClear();
  await f.reply(BOY, about, "Cable was loose, fixed it here");
  const [, before, after] = await f.thread(id);
  expect(before).toMatchObject({ role: "customer", lineName: "Boy", lineTeam: true });
  expect(before).not.toHaveProperty("linePerson");
  expect(after).toMatchObject({ role: "staff", body: "Cable was loose, fixed it here", lineName: "Boy", lineTeam: true, requestReply: false });
  const [, , row] = await f.rows();
  expect(row.staffId).toBeUndefined();
  expect(row.customerId).toBeUndefined();
  expect(f.said().at(-1)).toBe(`POS-0001 ${texts.added}`);
  // The customer reads it as the team's reply, with the usual alert, and no LINE name.
  const [, , seen] = await f.thread(id, TOKEN.customer);
  expect(seen).toMatchObject({ role: "staff", body: "Cable was loose, fixed it here" });
  expect(seen).not.toHaveProperty("lineName");
  expect(await inbox(f)).toHaveLength(1);
  // The chat has read the words already.
  await f.wait(HOUR);
  await f.wait();
  expect(f.sent()).not.toContain("Cable was loose");
  expect((await f.ticket(id)).latestReply).toMatchObject({ role: "staff", awaitingCustomer: false });
  // Taken back, nothing saved moves to the other side.
  await f.mark("Boy", false);
  expect((await f.thread(id)).map(message => [message.role, message.lineTeam])).toEqual([["staff", undefined], ["customer", undefined], ["staff", undefined]]);
  await f.reply(BOY, about, "Customer again");
  expect((await f.thread(id)).at(-1)).toMatchObject({ role: "customer", body: "Customer again" });
});

test("a team reply answers no question, keeps the Ticket waiting and counts as the team writing", async () => {
  const f = await marked();
  await f.t.mutation(api.conversations.send, {
    token: TOKEN.owner, id: f.id, body: "Which shop is it?", requestReply: true, requestId: "asks", expectedVersion: (await f.ticket(f.id)).version,
  });
  await f.wait(MINUTE);
  await f.wait();
  await f.reply(BOY, f.about, "The one by the station");
  expect(await f.ticket(f.id)).toMatchObject({ status: "waiting", latestReply: { role: "staff", awaitingCustomer: true } });
  const heard = async () => (await f.t.run(({ db }) => db.query("lineAiTicketLinks").collect()))[0].heardAt!;
  const before = await heard();
  await f.wait(HOUR);
  await f.reply(BOY, f.about, "Still on it");
  expect(await heard()).toBeGreaterThan(before);
});

test("Customer wrote in Today ends when a colleague marked as Team answers in the group", async () => {
  const f = await marked();
  const lane = async () => (await f.ticket(f.id)).todayLane;
  const about = await f.news(f.id);
  await f.reply("Usom", about, "Still offline");
  expect(await lane()).toMatch(/^wrote/);
  await f.reply(BOY, about, "Looking now");
  expect(await lane()).not.toMatch(/^wrote/);
});

test("the same delivery twice writes once, and words withdrawn before the bot acts are not used", async () => {
  const f = await marked();
  await f.reply(BOY, f.about, "Once only", { event: "again", message: "once" });
  await f.reply(BOY, f.about, "Once only", { event: "again", message: "once" });
  expect((await f.rows()).filter(row => row.body === "Once only")).toHaveLength(1);
  await f.receive({ type: "unsend", unsend: { messageId: "gone" } });
  await f.reply(BOY, f.about, "Never mind", { message: "gone" });
  expect((await f.rows()).map(row => row.body)).not.toContain("Never mind");
});

test.each([false, true])("on a fixed issue nothing is saved or asked, and the status is said (AI: %s)", async ai => {
  const f = await marked({ ai });
  await f.close(f.id);
  await f.wait(3 * MINUTE);
  await f.wait();
  const version = (await f.ticket(f.id)).version, messages = await f.rows();
  for (const intent of ["add", "works", "again"] as const) {
    f.says({ intent, ref: "POS-0001" });
    await f.reply(BOY, f.about, "It does it again");
    expect(f.said().at(-1)).toBe(`POS-0001 ${texts.done}`);
  }
  expect((await f.ticket(f.id))).toMatchObject({ status: "done", version });
  expect((await f.ticket(f.id)).customerCheck).toBe("asked");
  expect(await f.rows()).toEqual(messages);
  expect(await f.t.run(({ db }) => db.query("lineReopens").collect())).toEqual([]);
});

test.each(["add", "works"] as const)("where the AI picks %s on an open issue, the words are the team's and nothing is confirmed", async intent => {
  const f = await marked({ ai: true });
  await f.close(f.id);
  await f.t.mutation(api.tickets.updateTicketStatus, { token: TOKEN.owner, id: f.id, status: "in_progress", expectedVersion: (await f.ticket(f.id)).version });
  f.says({ intent, ref: "POS-0001" });
  await f.tag(BOY, "tested it, works for me");
  expect((await f.rows()).at(-1)).toMatchObject({ role: "staff", body: "tested it, works for me" });
  expect(f.said().at(-1)).toBe(`POS-0001 ${texts.added}`);
  expect((await f.ticket(f.id)).status).toBe("in_progress");
  await f.wait(HOUR);
  expect(f.sent()).not.toContain("tested it");
});

test("what holds when the bot acts counts, not what held when the message came", async () => {
  const f = await marked({ ai: true });
  f.during({ intent: "add", ref: "POS-0001" }, () => f.mark("Boy", false));
  await f.tag(BOY, "first");
  expect((await f.rows()).at(-1)).toMatchObject({ role: "customer", body: "first" });
  f.during({ intent: "add", ref: "POS-0001" }, () => f.mark("Boy"));
  await f.tag(BOY, "second");
  expect((await f.rows()).at(-1)).toMatchObject({ role: "staff", body: "second" });
});

test("a team tap changes nothing, says the button is the customer's and leaves it for them", async () => {
  const f = await marked();
  const askId = await f.yesNo(f.id, "Does it print now?");
  await f.wait(21_000);
  await f.wait();
  const [question] = f.pushed().at(-1)!;
  const ask = () => f.t.query(api.asks.get, { token: TOKEN.owner, id: askId });
  await f.tap(BOY, question.taps.Yes);
  expect(await ask()).toMatchObject({ state: "open" });
  expect(f.said().at(-1)).toBe(texts.forCustomer);
  await f.tap("Usom", question.taps.Yes);
  expect(await ask()).toMatchObject({ state: "answered", lineName: "Som" });
  expect((await ask())).not.toHaveProperty("lineTeam");

  // Fixed or not yet.
  await f.close(f.id);
  await f.wait(3 * MINUTE);
  await f.wait();
  const [fix] = f.pushed().at(-1)!;
  await f.tap(BOY, fix.taps[texts.fixedNo]);
  await f.tap(BOY, fix.taps[texts.fixedYes]);
  expect(await f.ticket(f.id)).toMatchObject({ status: "done", customerCheck: "asked" });
  await f.tap("Usom", fix.taps[texts.fixedYes]);
  expect((await f.ticket(f.id)).customerCheck).toBe("confirmed");

  // Each colleague is told once in ten minutes, so tapping on does not use up what the bot may answer.
  const told = () => f.said().filter(text => text === texts.forCustomer).length;
  const before = told();
  for (let n = 0; n < 15; n++) await f.tap(BOY, fix.taps[texts.fixedNo]);
  expect(told()).toBe(before);
  const answered = f.said().length;
  await f.tag("Usom", "status");
  expect(f.said()).toHaveLength(answered + 1);
  await f.wait(10 * MINUTE);
  await f.tap(BOY, fix.taps[texts.fixedNo]);
  expect(told()).toBe(before + 1);
});

test("everybody the bot reads has a name in the list, also when it does nothing with their words", async () => {
  const f = await colleague({ ai: true });
  f.says({ intent: "skip" });
  await f.tag(BOY, "how is it going over there");
  await f.tag("Usom", "thanks all");
  expect(await f.people()).toMatchObject([{ name: "Som" }, { name: "Boy" }]);
  expect(line.member).toHaveBeenCalledTimes(2);
  // Known for a day.
  await f.tag(BOY, "still here");
  expect(line.member).toHaveBeenCalledTimes(2);
  expect((await f.all()).intakes.every(row => row.senderCipher === undefined)).toBe(true);
});

test("a colleague who only taps is in the list of that chat, so the mark can be taken back there", async () => {
  const f = await marked();
  const askId = await f.yesNo(f.id, "Does it print now?");
  await f.wait(21_000);
  await f.wait();
  const [question] = f.pushed().at(-1)!;
  // Nobody has written since the bot joined again.
  await f.t.run(async ({ db }) => { for (const row of await db.query("linePeople").collect()) await db.patch(row._id, { joinedAt: 1 }); });
  expect(await f.people()).toEqual([]);
  await f.tap(BOY, question.taps.Yes);
  expect(await f.people()).toMatchObject([{ name: "Boy", team: true }]);
  await f.mark("Boy", false);
  await f.tap(BOY, question.taps.Yes);
  expect(await f.t.query(api.asks.get, { token: TOKEN.owner, id: askId })).toMatchObject({ state: "answered" });
});

test("a team member's new problem opens a Ticket for the owner, who may answer what only they can", async () => {
  const f = await marked({ ai: true });
  f.says({ intent: "report", title: "Scanner is dead" });
  await f.tag(BOY, "the scanner is dead");
  const made = (await f.all()).tickets.at(-1)!;
  expect(made.ownerCustomerId).toBe(f.customerId);
  const history = await f.t.query(api.tickets.pageTicketActivity, { token: TOKEN.owner, id: made._id, paginationOpts: { numItems: 10, cursor: null } });
  expect(history.page.at(-1)).toMatchObject({ action: "created", lineName: "Boy", lineTeam: true });
  const [opened] = f.replied().at(-1)!;
  await f.tap(BOY, opened.taps[texts.workNo]);
  expect((await f.ticket(made._id)).urgencyScore).toBeUndefined();
  await f.tap("Usom", opened.taps[texts.workNo]);
  expect((await f.ticket(made._id)).urgencyScore).toBe(90);
});

test("a team member asking when reminds nobody, and the answer promises nothing", async () => {
  const f = await marked();
  await f.tag(BOY, "when");
  await f.reply(BOY, f.about, "when");
  expect((await f.ticket(f.id)).nudged?.asked).toBeUndefined();
  expect(f.said().at(-1)).toContain(texts.noDay);
  expect(f.said().at(-1)).not.toContain(texts.toldTeam);
  await f.tag("Usom", "when");
  expect((await f.ticket(f.id)).nudged?.asked).toBe(bangkokDay(Date.now()));
});

test("what was agreed is asked as before, and only somebody who is not the team makes it count", async () => {
  const f = await marked({ ai: true });
  f.says({ intent: "agree", points: ["The logo stays blue"] });
  await f.tag(BOY, "so we keep the logo blue");
  const [question] = f.replied().at(-1)!;
  const agreed = () => f.t.run(({ db }) => db.query("ticketAgreements").collect());
  await f.tap(BOY, question.taps[texts.right]);
  await f.tap(BOY, question.taps[texts.notRight]);
  expect(await agreed()).toEqual([]);
  await f.tap("Usom", question.taps[texts.right]);
  expect(await agreed()).toHaveLength(1);
});

test("open it again stays the customer's, and words they say yes to go by who wrote them", async () => {
  const f = await marked(), words = "The paper jams";
  await f.close(f.id);
  await f.wait(3 * MINUTE);
  await f.wait();
  // The customer's words wait for a yes.
  await f.reply("Usom", f.about, words);
  const [question] = f.replied().at(-1)!;
  await f.tap(BOY, question.taps[texts.openYes]);
  expect((await f.ticket(f.id)).status).toBe("done");
  await f.tap("Usom", question.taps[texts.openYes]);
  expect((await f.ticket(f.id)).status).not.toBe("done");
  expect((await f.rows()).at(-1)).toMatchObject({ role: "customer", body: words });
});

test("a colleague's words that waited for a yes go on, also when the team has asked something since", async () => {
  const f = await colleague(), id = await f.create("Printer offline"), about = await f.news(id), words = "It needs a new roller";
  await f.close(id);
  await f.wait(3 * MINUTE);
  await f.wait();
  await f.reply(BOY, about, words);
  const [question] = f.replied().at(-1)!;
  await f.mark("Boy");
  await f.status(id, "acknowledged");
  await f.t.mutation(api.conversations.send, { token: TOKEN.owner, id, body: "Which printer is it?", requestReply: true, requestId: "which", expectedVersion: (await f.ticket(id)).version });
  await f.tap("Usom", question.taps[texts.openYes]);
  expect((await f.rows()).at(-1)).toMatchObject({ role: "staff", body: words });
  // It answers nothing: the question still waits for the customer.
  expect(await f.ticket(id)).toMatchObject({ status: "waiting", latestReply: { awaitingCustomer: true } });
});

test("marked once, the same person is Team in every group of the bot, and not for another bot", async () => {
  const f = await marked();
  const other = await f.t.run(async ({ db }) => (await db.query("lineChats").collect()).find(chat => chat.lineChatId === "Cother")!);
  await f.t.run(({ db }) => db.patch(other._id, { ownerCustomerId: f.customerId }));
  await f.tag(BOY, "status", "Cother");
  expect(await f.people(other._id)).toMatchObject([{ name: "Boy", team: true }]);
  // Another bot knows them by another digest.
  const [person, mark] = await f.t.run(async ({ db }) => [(await db.query("linePeople").collect()).at(-1)!, (await db.query("lineTeam").collect())[0]] as const);
  expect(mark).toMatchObject({ botId: f.botId, team: true, changedBy: expect.any(String), changedAt: expect.any(Number) });
  const secondBot = await f.t.run(async ({ db }) => {
    const { _id, _creationTime, ...bot } = (await db.get(f.botId))!;
    const botId = await db.insert("lineBots", { ...bot, lineUserId: "Ubot2", webhookSlug: "second" });
    const chatId = await db.insert("lineChats", { botId, projectId: bot.projectId, kind: "group", lineChatId: "Cgroup", name: "Shop group", state: "active", notify: "own", allowCreate: true, joinedAt: 1, lastEventAt: 1 });
    await db.insert("linePeople", { chatId, joinedAt: 1, digest: "there", botDigest: person.botDigest, name: "Boy", wroteAt: 2, updatedAt: 2 });
    return chatId;
  });
  expect(await f.people(secondBot)).toMatchObject([{ name: "Boy", team: false }]);
});

test("alone with the bot, a team member's reply is the team's too", async () => {
  const f = await marked();
  const chatId = await f.t.run(async ({ db }) => {
    const { _id, _creationTime, ...chat } = (await db.get(f.chatId))!;
    const id = await db.insert("lineChats", { ...chat, kind: "user", lineChatId: BOY, name: "Boy" });
    const link = (await db.query("lineAiTicketLinks").collect())[0];
    await db.patch(link._id, { chatId: id });
    return id;
  });
  await f.receive({ type: "message", source: { type: "user", userId: BOY }, message: { id: "alone", type: "text", text: "status" } });
  expect(await f.people(chatId)).toMatchObject([{ name: "Boy", team: true }]);
});

test("a restricted Ticket takes nothing, and without a Ticket owner nothing is saved", async () => {
  const f = await marked(), count = (await f.rows()).length;
  await f.restrict(f.id);
  const before = f.said().length;
  await f.reply(BOY, f.about, "Secret");
  expect(await f.rows()).toHaveLength(count);
  expect(f.said()).toHaveLength(before);
  await f.t.run(({ db }) => db.patch(f.id, { routingClassification: undefined }));
  await f.t.run(({ db }) => db.patch(f.chatId, { ownerCustomerId: undefined }));
  await f.reply(BOY, f.about, "No owner");
  expect(await f.rows()).toHaveLength(count);
});

test("a mark is set only by staff, on somebody who has written since it could be", async () => {
  const f = await marked(), [person] = await f.people();
  // Two of the staff at once: only the one who changed something may undo it.
  const again = (team: boolean) => f.t.mutation(api.line.setTeam, { token: TOKEN.owner, personId: person.personId, team });
  expect([await again(true), await again(false), await again(false), await again(true)]).toEqual([false, true, false, true]);
  await expect(f.t.mutation(api.line.setTeam, { token: TOKEN.customer, personId: person.personId, team: false })).rejects.toThrow();
  await expect(f.t.query(api.line.listPeople, { token: TOKEN.customer, chatId: f.chatId })).rejects.toThrow();
  // A row from before has no second digest and no time: it is not offered anywhere.
  const old = await f.t.run(({ db }) => db.insert("linePeople", { chatId: f.chatId, joinedAt: f.joinedAt, digest: "old", name: "Old", updatedAt: 1 }));
  expect((await f.people()).map(row => row.name)).toEqual(["Boy"]);
  await expect(f.t.mutation(api.line.setTeam, { token: TOKEN.owner, personId: old, team: true })).rejects.toThrow("LINE_PERSON_UNKNOWN");
});

test("the list is newest first and bounded, and a name LINE never gave is empty", async () => {
  const f = await colleague();
  await f.t.run(async ({ db }) => {
    for (let n = 1; n <= 40; n++) await db.insert("linePeople", { chatId: f.chatId, joinedAt: f.joinedAt, digest: `${n}`, botDigest: `b${n}`, wroteAt: n, updatedAt: n });
  });
  const people = await f.people();
  expect(people).toHaveLength(30);
  expect(people[0]).toMatchObject({ name: "", team: false });
});

test("an agent reads a team reply as from the team, with the LINE name", async () => {
  const f = await marked();
  await f.reply(BOY, f.about, "Checked on site");
  const [ticket] = await f.t.query(api.agent.read, { token: TOKEN.owner, refs: ["POS-0001"] }) as unknown as Parameters<typeof ticketsText>[0];
  expect(ticket.messages.at(-1)).toMatchObject({ role: "staff", body: "Checked on site", lineName: "Boy", lineTeam: true });
  expect(ticketsText([ticket])).toContain("staff, LINE · Boy · Team]");
});
