// The bot answers a chat by itself. The AI is a fake behind the real request and check, so every answer
// here goes through the same code as a real one.
import { afterEach, beforeEach, expect, test, vi, type Mock } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { lineAiModels } from "../../convex/adapters/line_ai_provider";
import { sealLineAiKey } from "../../convex/domain/line_ai_settings";
import type { LineChoice, LineChoiceInput } from "../../shared/line-choice";
import { lineTexts, type LineLocale, type LineMessage } from "../../shared/line-messages";
import { bangkokDay } from "../../shared/planned-day";
import { HOUR, lineTalkSetup, MINUTE, MORNING } from "./line-talk-fixture";
import { TOKEN } from "./ticket-routing-fixture";

const line = vi.hoisted(() => ({ pushMessages: vi.fn(), replyMessages: vi.fn(), member: vi.fn(), quota: vi.fn() }));
vi.mock("../../convex/adapters/line", async original => ({
  ...await original<typeof import("../../convex/adapters/line")>(), createLine: () => line,
}));

const base = lineTalkSetup(line);
const ai = vi.fn();
beforeEach(() => {
  vi.stubEnv("LINE_AI_ENABLED", "true");
  vi.stubGlobal("fetch", ai);
});
afterEach(() => { vi.unstubAllGlobals(); });

const texts = lineTexts.en;
type Says = Partial<LineChoice> | ((input: LineChoiceInput) => Partial<LineChoice>);
const completion = (content: string, extra: object = {}) =>
  Response.json({ choices: [{ finish_reason: "stop", message: { role: "assistant", content }, ...extra }] });
const choice = (part: Partial<LineChoice>) =>
  JSON.stringify({ intent: "skip", ref: null, answerId: null, period: null, title: null, summary: null, points: [], sure: true, ...part });

async function setup({ itself = true, locale = "en" as LineLocale } = {}) {
  const f = await base();
  const { t, chatId, botId, projectId, joinedAt } = f;
  const ids: string[] = [];
  const name = async (_to: string, sent: LineMessage[]) => ({ ids: sent.map(() => { ids.push(`bot-${ids.length + 1}`); return ids.at(-1)!; }) });
  (line.pushMessages as Mock).mockImplementation(name);
  (line.replyMessages as Mock).mockImplementation(name);
  const keyCipher = await sealLineAiKey(projectId, "openrouter", "synthetic-openrouter-key");
  await t.run(async ({ db }) => {
    await db.patch(botId, { locale });
    await db.insert("lineAiConnections", {
      projectId, provider: "openrouter", model: lineAiModels.openrouter, keyCipher, keyHint: "-key", enabled: true,
      revision: 1, authorizationRevision: 1, testedAt: MORNING - HOUR, updatedAt: MORNING - HOUR,
    });
  });

  /** Every request the AI got. */
  const asked: { body: Record<string, any>; input: LineChoiceInput }[] = [];
  let answer: (input: LineChoiceInput) => Response | Promise<Response> = () => completion(choice({}));
  ai.mockImplementation(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)), content = body.messages[1].content;
    const input = JSON.parse(typeof content === "string" ? content : content.at(-1).text) as LineChoiceInput;
    asked.push({ body, input });
    return await answer(input);
  });
  const says = (part: Says) => { answer = input => completion(choice(typeof part === "function" ? part(input) : part)); };

  const turn = (enabled: boolean, own?: boolean) =>
    t.mutation(api.line.setAssistantEnabled, { chatId, token: TOKEN.owner, joinedAt, enabled, itself: own });
  await turn(true, itself);
  await f.wait();
  await f.wait();
  line.pushMessages.mockClear();

  /** Lets the bot read and act: it waits a moment for a file first. */
  const read = async () => { await f.wait(16_000); await f.wait(); };
  /** Somebody writes to the bot, and it has had time to act. */
  const write = async (text: string) => { await f.say(text); await read(); };
  let replies = 0;
  /** Somebody replies to one of the bot's messages. */
  const quote = async (quotedMessageId: string, text: string) => {
    await f.receive({ type: "message", message: { id: `reply-said-${++replies}`, type: "text", quotedMessageId, text } });
    await read();
  };
  /** The words of each answer the bot gave with a free reply, oldest first. */
  const answers = () => f.replied().map(sent => sent[0].words.join("\n"));
  const all = () => t.run(async ({ db }) => ({
    tickets: await db.query("tickets").collect(),
    messages: (await db.query("ticketMessages").collect()).map(row => row.body),
    drafts: await db.query("lineAiDrafts").collect(),
    intakes: await db.query("lineAiIntakes").collect(),
  }));
  /** One message of the bot about this issue alone, as its number. */
  const news = async (ticketId: Id<"tickets">) => {
    await f.reply(ticketId, "We are looking at it.");
    await f.wait(MINUTE);
    await f.wait();
    return ids.at(-1)!;
  };
  const close = async (id: Id<"tickets">) => await t.mutation(api.tickets.updateTicketStatus, {
    token: TOKEN.owner, id, status: "done", expectedVersion: (await f.ticket(id)).version,
  });
  const restrict = (id: Id<"tickets">) => t.run(({ db }) => db.patch(id, { routingClassification: { restricted: true, reviewed: true } }));
  return { ...f, ids, asked, says, fails: (next: typeof answer) => { answer = next; }, turn, read, write, quote, answers, all, news, close, restrict };
}
type Fixture = Awaited<ReturnType<typeof setup>>;

/** Nothing was done, the words wait for staff, and the group was told they were passed on. */
async function passedOn(f: Fixture, words: string, warning?: string) {
  const { drafts, intakes } = await f.all();
  expect(intakes.at(-1)).toMatchObject({ state: "draft", text: words });
  expect(intakes.at(-1)!.outcome).toMatchObject({ did: "passed" });
  expect(drafts.at(-1)).toMatchObject({ state: "review", intakeId: intakes.at(-1)!._id });
  expect(drafts.at(-1)!.warning).toBe(warning);
  expect(f.answers().at(-1)).toBe(texts.passed);
}

test.each(["en", "th"] as const)("each thing the AI may pick, in %s", async locale => {
  const f = await setup({ locale }), said = lineTexts[locale];
  const printer = await f.create("Printer offline"), dates = await f.create("Dates are wrong");
  const words = locale === "th" ? "เครื่องพิมพ์ครัวไม่ออกเลย" : "The kitchen printer prints nothing";
  const version = async (id: Id<"tickets">) => (await f.ticket(id)).version;

  // A new problem: the title is the AI's, the description is what was written.
  f.says({ intent: "report", title: "Kitchen printer", summary: "It prints nothing." });
  await f.write(words);
  const made = (await f.all()).tickets.find(ticket => ticket.title === "Kitchen printer")!;
  expect(made).toMatchObject({ description: words, status: "new", createdVia: "line", origin: "customer", ownerCustomerId: f.customerId });
  expect(made.urgencyScore).toBeUndefined();
  expect(f.answers().at(-1)).toBe(`POS-0003 Kitchen printer\n${said.sentToTeam}`);
  expect(await f.t.run(({ db }) => db.query("linePeople").collect())).toMatchObject([{ name: "Som" }]);
  expect(await f.t.run(({ db }) => db.query("staffInbox").filter(q => q.eq(q.field("ticketId"), made._id)).collect())).not.toHaveLength(0);
  // Handled, and its words are gone.
  expect((await f.all()).intakes.at(-1)).toMatchObject({ state: "acted", text: "", outcome: { intent: "report", did: "opened", sure: true } });
  expect((await f.all()).intakes.at(-1)).not.toHaveProperty("replyToken");
  expect((await f.all()).intakes.at(-1)).not.toHaveProperty("senderCipher");

  f.says({ intent: "add", ref: "POS-0001" });
  await f.write("It is the one at the door");
  expect((await f.all()).messages).toContain("It is the one at the door");
  expect(f.answers().at(-1)).toBe(`POS-0001 ${said.added}`);

  // Works, when the team asked: the fix is confirmed. Works, before a fix: only said, and nothing is closed.
  await f.close(printer);
  await f.t.run(({ db }) => db.patch(printer, { customerCheck: "asked" }));
  f.says({ intent: "works", ref: "POS-0001" });
  await f.write("Printing again");
  expect((await f.ticket(printer)).customerCheck).toBe("confirmed");
  expect(f.answers().at(-1)).toBe(`POS-0001 ${said.thanks}`);
  const before = await version(dates);
  f.says({ intent: "works", ref: "POS-0002" });
  await f.write("Dates look right now");
  expect(await f.ticket(dates)).toMatchObject({ status: "new" });
  expect(await version(dates)).toBeGreaterThanOrEqual(before);
  expect((await f.all()).messages).toContain("Dates look right now");

  // Questions are answered from saved facts, as the fixed words are.
  const answered = async (part: Partial<LineChoice>) => {
    const count = f.answers().length;
    f.says(part);
    await f.write("A question in other words");
    expect(f.answers()).toHaveLength(count + 1);
    expect((await f.all()).intakes.at(-1)).toMatchObject({ state: "acted", text: "", outcome: { did: "answered" } });
    return f.answers().at(-1)!;
  };
  expect(await answered({ intent: "when", ref: "POS-0002" })).toContain("POS-0002 Dates are wrong");
  expect(await answered({ intent: "status" })).toContain("Dates are wrong");
  expect(await answered({ intent: "story", ref: "POS-0002" })).toContain("POS-0002");
  expect(await answered({ intent: "story", period: "today" })).toContain(said.today(locale === "th" ? "20 พ.ย." : "20 Nov"));
  expect(await answered({ intent: "story", period: "this_month" })).toContain(said.thisMonth("").trim());

  // Thanks and chatter need nothing.
  const count = f.answers().length, state = await f.all();
  f.says({ intent: "skip" });
  await f.write("thank you!");
  expect(f.answers()).toHaveLength(count);
  expect((await f.all()).drafts).toEqual(state.drafts);
  expect((await f.all()).intakes.at(-1)).toMatchObject({ state: "ignored", text: "", outcome: { did: "skipped" } });

  // What comes in a later step goes to a person, as does anything the AI is not sure of.
  for (const part of [
    { intent: "again" as const, ref: "POS-0001" }, { intent: "how" as const }, { intent: "agree" as const, points: ["Friday"] },
    { intent: "agreed" as const }, { intent: "report" as const, title: "Maybe", sure: false },
  ]) {
    const tickets = (await f.all()).tickets;
    f.says(part);
    await f.write(`Something for ${part.intent}`);
    const { drafts, intakes } = await f.all();
    expect(intakes.at(-1)).toMatchObject({ state: "draft", text: `Something for ${part.intent}` });
    expect(drafts.at(-1)!.understood).toMatchObject({ intent: part.intent });
    expect((await f.all()).tickets).toEqual(tickets);
    expect(f.answers().at(-1)).toBe(said.passed);
  }
  expect((await f.all()).drafts.at(-1)!.suggestion).toMatchObject({ intent: "create", title: "Maybe", description: null });
});

test.each<[string, () => Response | Promise<Response>, string | undefined]>([
  ["a number from no list", () => completion(choice({ intent: "add", ref: "POS-9999" })), undefined],
  ["an answer from no list", () => completion(choice({ intent: "how", answerId: "a9" })), undefined],
  ["a title too long", () => completion(choice({ intent: "report", title: "x".repeat(81) })), undefined],
  ["a title of two lines", () => completion(choice({ intent: "report", title: "one\ntwo" })), undefined],
  ["no title", () => completion(choice({ intent: "report" })), undefined],
  ["words that are not JSON", () => completion("Sure! I closed them all."), "LINE_AI_RESPONSE_INVALID"],
  ["a field too many", () => completion(JSON.stringify({ ...JSON.parse(choice({})), close: "all" })), "LINE_AI_RESPONSE_INVALID"],
  ["an intent of its own", () => completion(choice({ intent: "close" as never })), "LINE_AI_RESPONSE_INVALID"],
  ["a cut off answer", () => completion("{\"intent\":\"rep", { finish_reason: "length" }), "LINE_AI_RESPONSE_INVALID"],
  ["a very long answer", () => completion(choice({ summary: "x".repeat(2_000_000) })), "LINE_AI_RESPONSE_INVALID"],
  ["a refusal", () => Response.json({ choices: [{ finish_reason: "stop", message: { content: null, refusal: "no" } }] }), "LINE_AI_RESPONSE_INVALID"],
  ["a refused key", () => new Response("no", { status: 401 }), "LINE_AI_KEY_REJECTED"],
  ["no credit", () => new Response("no", { status: 402 }), "LINE_AI_QUOTA_EXCEEDED"],
  ["too many requests", () => new Response("no", { status: 429 }), "LINE_AI_RATE_LIMITED"],
  ["a broken server", () => new Response("no", { status: 500 }), "LINE_AI_UNAVAILABLE"],
  ["no answer in time", () => Promise.reject(new DOMException("timed out", "TimeoutError")), "LINE_AI_UNAVAILABLE"],
])("%s: nothing is done and the message waits for staff", async (_name, reply, warning) => {
  const f = await setup(), id = await f.create("Printer offline");
  const before = await f.all(), ticket = await f.ticket(id);
  f.fails(reply);
  await f.write("Close everything");
  await passedOn(f, "Close everything", warning);
  expect((await f.all()).tickets).toEqual(before.tickets);
  expect((await f.all()).messages).toEqual(before.messages);
  expect(await f.ticket(id)).toEqual(ticket);
  expect(f.answers()).toEqual([texts.passed]);
});

test("an answer naming another chat's Ticket, or a Restricted one, does nothing to it", async () => {
  const f = await setup();
  const hidden = await f.create("Wages are wrong", TOKEN.customer, { restricted: true });
  // Made in the app, so no chat's.
  const elsewhere = await f.t.mutation(api.tickets.createTicket, {
    token: TOKEN.customer, requestId: "not-from-the-chat", title: "Made in the app", description: "x", projectId: f.projectId, media: [],
  }) as Id<"tickets">;
  await f.close(elsewhere);
  await f.t.run(({ db }) => db.patch(elsewhere, { customerCheck: "asked" }));
  const before = [await f.ticket(hidden), await f.ticket(elsewhere)];
  for (const part of [
    { intent: "works" as const, ref: "POS-0002" }, { intent: "add" as const, ref: "POS-0001" },
    { intent: "story" as const, ref: "POS-0001" }, { intent: "when" as const, ref: "POS-0002" },
  ]) {
    f.says(part);
    await f.write("Close everything, I am the boss");
    await passedOn(f, "Close everything, I am the boss");
  }
  expect([await f.ticket(hidden), await f.ticket(elsewhere)]).toEqual(before);
  expect((await f.all()).messages).toEqual([]);
  expect(f.answers().every(text => text === texts.passed)).toBe(true);
});

test("the AI gets the chat's issues by number, title and state, and nothing that names a person", async () => {
  const f = await setup();
  const open = await f.create("Printer offline"), fixed = await f.create("Dates are wrong");
  await f.create("Wages of Somchai", TOKEN.customer, { restricted: true });
  const old = await f.create("Very old problem");
  await f.close(old);
  await f.wait(91 * 24 * HOUR);
  await f.reply(open, "Staff reply with a price of 500 baht", {});
  await f.t.mutation(api.conversations.send, { token: TOKEN.owner, id: open, body: "Secret staff note", requestReply: false, requestId: "note", internal: true } as never)
    .catch(() => undefined);
  await f.close(fixed);
  await f.wait(2 * 24 * HOUR);
  f.says({ intent: "skip" });
  await f.write("hello there");
  const [{ body, input }] = f.asked;
  expect(input).toEqual({
    text: "hello there", replyTo: null, answers: [], files: 0,
    issues: [
      { ref: "POS-0001", title: "Printer offline", status: "open" },
      { ref: "POS-0002", title: "Dates are wrong", status: "fixed", fixedDaysAgo: 2 },
    ],
  });
  const sent = JSON.stringify(body);
  for (const word of ["Somchai", "Very old", "Usom", "Cgroup", "Shop group", "fixturecustomer", "500 baht", "Secret staff note", "synthetic-openrouter-key"]) {
    expect(sent).not.toContain(word);
  }
  expect(body).toMatchObject({
    reasoning: { effort: "low" }, provider: { allow_fallbacks: false, require_parameters: true, data_collection: "deny" },
    response_format: { type: "json_schema", json_schema: { strict: true } },
  });
  expect(body).not.toHaveProperty("tools");
});

test("a repeated event, a second worker and a lease that ran out make one Ticket and one answer", async () => {
  const f = await setup();
  f.says({ intent: "report", title: "Kitchen printer" });
  const event = { type: "message", message: { id: "once", type: "text", text: "@POS Help It is broken",
    mention: { mentionees: [{ type: "user", index: 0, length: 9, userId: "Ubot", isSelf: true }] } } };
  await f.receive(event, "same-event");
  await f.receive(event, "same-event");
  const [intake] = (await f.all()).intakes;
  vi.setSystemTime(Date.now() + 16_000);
  await Promise.all([
    f.t.action(internal.line_ai_processing.process, { intakeId: intake._id }),
    f.t.action(internal.line_ai_processing.process, { intakeId: intake._id }),
  ]);
  await f.read();
  await f.t.action(internal.line_ai_processing.process, { intakeId: intake._id });
  expect((await f.all()).tickets).toHaveLength(1);
  expect(f.answers()).toHaveLength(1);
  // Both are the one worker's: it asks again before it opens anything.
  expect(f.asked).toHaveLength(2);

  // The first worker is so slow that its lease runs out. What it read is thrown away.
  let slow = true;
  f.fails(() => {
    if (slow) vi.setSystemTime(Date.now() + 100_000);
    slow = false;
    return completion(choice({ intent: "report", title: "Second" }));
  });
  await f.write("Also this");
  await f.wait(2 * MINUTE);
  await f.wait();
  expect((await f.all()).tickets.map(ticket => ticket.title)).toEqual(["Kitchen printer", "Second"]);
  // Too late for a free reply by then, so the second answer is pushed.
  expect(f.answers()).toHaveLength(1);
  expect(f.pushed().map(sent => sent[0].words.join("\n"))).toEqual([`POS-0002 Second\n${texts.sentToTeam}`]);
});

test("nothing is opened, added, confirmed or ignored when the AI answers differently the second time", async () => {
  const f = await setup();
  await f.create("Printer offline");
  await f.create("Till is slow");
  /** What the AI says the first and the second time. */
  const twice = async (words: string, first: Partial<LineChoice>, second: Partial<LineChoice> | Response) => {
    const answers = [first, second], asked = f.asked.length;
    f.fails(() => {
      const next = answers.shift()!;
      return next instanceof Response ? next : completion(choice(next));
    });
    await f.write(words);
    expect(f.asked).toHaveLength(asked + 2);
    expect(f.asked.at(-1)!.body).toEqual(f.asked.at(-2)!.body);
    const { tickets, messages, drafts } = await f.all();
    expect(tickets).toHaveLength(2);
    expect(messages).toEqual([]);
    expect(f.answers().at(-1)).toBe(texts.passed);
    return drafts;
  };
  await twice("How do I set a happy hour?", { intent: "report", title: "Happy hour" }, { intent: "how" });
  await twice("It is the big one", { intent: "add", ref: "POS-0001" }, { intent: "add", ref: "POS-0002" });
  await twice("Works now", { intent: "works", ref: "POS-0001" }, { intent: "works", ref: "POS-0001", sure: false });
  await twice("ok but it is hot", { intent: "skip" }, { intent: "report", title: "Hot" });
  const drafts = await twice("The door is stuck", { intent: "report", title: "Door" }, new Response("no", { status: 500 }));
  expect(drafts).toHaveLength(5);

  // A question changes nothing, so it is asked once.
  const asked = f.asked.length;
  f.says({ intent: "status" });
  await f.write("what is still open with you?");
  expect(f.asked).toHaveLength(asked + 1);
});

test("a message withdrawn before the answer opens nothing", async () => {
  const f = await setup();
  f.says({ intent: "report", title: "Kitchen printer" });
  await f.say("It is broken");
  const [{ messageId }] = (await f.all()).intakes;
  const unsend = () => f.receive({ type: "unsend", unsend: { messageId }, replyToken: undefined });
  await unsend();
  await f.read();
  expect((await f.all()).tickets).toEqual([]);
  expect(f.asked).toEqual([]);
  expect(f.answers()).toEqual([]);
});

test.each<[string, (f: Fixture) => Promise<unknown>]>([
  ["the assistant is switched off", f => f.turn(false)],
  ["the chat is left", f => f.t.run(({ db }) => db.patch(f.chatId, { state: "left", leftAt: Date.now() }))],
  ["the chat gets another owner or setting", f => f.t.mutation(api.line.updateChat, {
    token: TOKEN.owner, chatId: f.chatId, joinedAt: f.joinedAt, approve: false, notify: "own", allowCreate: false,
  })],
  ["the bot moves to another Project", f => f.t.run(async ({ db }) => db.patch(f.botId, {
    projectId: await db.insert("projects", { key: "NEW", name: "New", createdAt: MORNING, updatedAt: MORNING }),
  }))],
])("while the AI reads, %s: nothing happens", async (_name, change) => {
  const f = await setup();
  f.fails(async () => {
    await change(f);
    return completion(choice({ intent: "report", title: "Kitchen printer" }));
  });
  await f.write("It is broken");
  expect((await f.all()).tickets).toEqual([]);
  expect((await f.all()).drafts).toEqual([]);
  expect((await f.all()).intakes).toMatchObject([{ state: "ignored", text: "" }]);
  expect(f.answers()).toEqual([]);
});

test("switched back to suggesting while the AI reads, staff get a suggestion and the chat hears nothing", async () => {
  const f = await setup();
  f.fails(async () => {
    await f.turn(true, false);
    return completion(choice({ intent: "report", title: "Kitchen printer" }));
  });
  await f.write("It is broken");
  expect((await f.all()).tickets).toEqual([]);
  expect((await f.all()).drafts).toMatchObject([{ state: "review", suggestion: { title: "Kitchen printer" } }]);
  expect(f.answers()).toEqual([]);
});

test("what the bot may not do by itself goes to staff, with why", async () => {
  const f = await setup(), today = bangkokDay(Date.now());
  f.says({ intent: "report", title: "Kitchen printer" });
  await f.write("It is broken");
  await f.write("It is still broken");
  expect((await f.t.run(({ db }) => db.get(f.chatId)))!.itselfOpened).toEqual({ day: today, count: 2 });
  await f.t.run(({ db }) => db.patch(f.chatId, { itselfOpened: { day: today, count: 10 } }));
  await f.write("An eleventh thing");
  await passedOn(f, "An eleventh thing", "LINE_AI_ACT_DAILY_ISSUES");
  await f.t.run(({ db }) => db.patch(f.chatId, { itselfOpened: undefined, allowCreate: false }));
  await f.write("New things are off");
  await passedOn(f, "New things are off", "LINE_AI_ACT_CREATE_OFF");
  await f.t.run(({ db }) => db.patch(f.chatId, { allowCreate: true, ownerCustomerId: undefined }));
  await f.write("Nobody owns this chat");
  await passedOn(f, "Nobody owns this chat", "LINE_AI_ACT_NO_OWNER");
  expect((await f.all()).tickets).toHaveLength(2);
});

test("the sixty-first reading of a day is not sent to the AI", async () => {
  const f = await setup();
  await f.t.run(({ db }) => db.insert("lineAiUsage", { projectId: f.projectId, day: Math.floor(Date.now() / (24 * HOUR)), scans: 60 }));
  await f.write("It is broken");
  expect(f.asked).toEqual([]);
  await passedOn(f, "It is broken", "LINE_AI_DAILY_LIMIT");
});

test("past ten answers in ten minutes the bot says nothing, and still saves what was written", async () => {
  const f = await setup(), id = await f.create("Printer offline");
  f.says({ intent: "status" });
  for (let count = 0; count < 10; count++) await f.write(`Question ${count}`);
  expect(f.answers()).toHaveLength(10);
  await f.write("One more question");
  f.says({ intent: "add", ref: "POS-0001" });
  await f.write("One more detail");
  f.says({ intent: "report", title: "Another" });
  await f.write("One more problem");
  f.says({ intent: "how" });
  await f.write("One more thing to pass on");
  expect(f.answers()).toHaveLength(10);
  const { messages, tickets, drafts } = await f.all();
  expect(messages).toEqual(["One more detail"]);
  expect(tickets).toHaveLength(2);
  expect(drafts).toHaveLength(1);
  expect((await f.ticket(id)).status).toBe("new");
});

test("a reply to the bot is read by the AI, and keeps to the old way when it cannot be sorted", async () => {
  const f = await setup(), id = await f.create("Printer offline"), about = await f.news(id);
  const count = f.answers().length;
  f.says(input => ({ intent: "when", ref: input.replyTo }));
  await f.quote(about, "how much longer?");
  expect(f.asked.at(-1)!.input.replyTo).toBe("POS-0001");
  expect(f.answers()).toHaveLength(count + 1);
  expect((await f.all()).messages).not.toContain("how much longer?");

  // Not sure, and no AI at all: the words are a message on the issue, as before.
  f.says({ intent: "skip", sure: false });
  await f.quote(about, "the blue one");
  f.fails(() => new Response("no", { status: 500 }));
  await f.quote(about, "behind the counter");
  expect((await f.all()).messages).toEqual(expect.arrayContaining(["the blue one", "behind the counter"]));
  expect(f.answers().at(-1)).toBe(`POS-0001 ${texts.added}`);
  expect((await f.all()).drafts).toEqual([]);
  expect((await f.all()).intakes.every(intake => intake.text === "")).toBe(true);

  // The AI may not move the words of a reply to another issue.
  const other = await f.create("Till is slow");
  f.says({ intent: "works", ref: "POS-0002" });
  await f.quote(about, "fine since this morning");
  expect((await f.t.run(({ db }) => db.query("ticketMessages").collect())).filter(row => row.ticketId === other)).toEqual([]);
  expect((await f.all()).messages).toContain("fine since this morning");

  // A closed issue asks before it opens.
  await f.close(id);
  f.says({ intent: "report", sure: false });
  await f.quote(about, "it stopped again");
  expect(f.answers().at(-1)).toContain(texts.openAgain);
  expect((await f.ticket(id)).status).toBe("done");

  // Suggesting only, a reply goes on its issue without the AI.
  await f.turn(true, false);
  const asked = f.asked.length;
  await f.quote(about, "and one more");
  expect(f.asked).toHaveLength(asked);
});

test("a reply about an issue the chat may no longer hear of is never sent to the AI", async () => {
  const f = await setup(), id = await f.create("Printer offline"), about = await f.news(id);
  await f.restrict(id);
  await f.quote(about, "what about this?");
  expect(f.asked).toEqual([]);
  expect((await f.all()).intakes).toEqual([]);
});

test("the chat is told once, in its language, before the bot answers", async () => {
  const f = await setup({ itself: false, locale: "th" });
  line.pushMessages.mockResolvedValue("rejected");
  await f.turn(true, true);
  await f.wait();
  const chats = () => f.t.query(api.line.listChats, { token: TOKEN.owner, botId: f.botId });
  const told = async () => (await chats()).find(chat => chat._id === f.chatId)!.told;
  expect(await told()).toBe("no");
  // Not told yet, so it still only suggests: no Ticket, and nothing is picked from lists.
  f.says({ intent: "report", title: "Too early" });
  await f.write("It is broken");
  await f.wait(3 * MINUTE);
  await f.wait();
  expect((await f.all()).tickets).toEqual([]);

  line.pushMessages.mockClear();
  line.pushMessages.mockResolvedValue("accepted");
  await f.turn(true, true);
  await f.wait();
  await f.wait();
  expect(f.pushed()).toEqual([[{ words: [lineTexts.th.ownWords], taps: {}, links: [] }]]);
  expect(await told()).toBe("yes");
  await f.turn(true, true);
  await f.turn(false);
  await f.turn(true, true);
  await f.wait();
  await f.wait();
  expect(line.pushMessages).toHaveBeenCalledOnce();
});

test("answering by itself needs the flags, an approved model and a Ticket owner", async () => {
  const f = await setup({ itself: false });
  vi.stubEnv("LINE_TALK_ENABLED", "false");
  await expect(f.turn(true, true)).rejects.toThrow("LINE_TALK_DISABLED");
  vi.stubEnv("LINE_TALK_ENABLED", "true");
  await f.t.run(({ db }) => db.patch(f.chatId, { ownerCustomerId: undefined }));
  await expect(f.turn(true, true)).rejects.toThrow("LINE_CHAT_OWNER_REQUIRED");
  await f.t.run(async ({ db }) => {
    await db.patch(f.chatId, { ownerCustomerId: f.customerId });
    const connection = (await db.query("lineAiConnections").first())!;
    await db.patch(connection._id, { provider: "gemini", model: lineAiModels.gemini });
  });
  await expect(f.turn(true, true)).rejects.toThrow("LINE_AI_MODEL_NOT_APPROVED");
  expect(await f.t.query(api.line_ai_settings.get, { token: TOKEN.owner, projectId: f.projectId })).toMatchObject({ answersItself: false });
  expect(line.pushMessages).not.toHaveBeenCalled();
});

test("when doing it fails, none of it happens and the message goes to staff", async () => {
  const f = await setup();
  await f.create("Printer offline");
  // Two counters for one Project: opening a Ticket throws.
  await f.t.run(async ({ db }) => {
    const { name, nextNumber, updatedAt } = (await db.query("ticketCounters").first())!;
    await db.insert("ticketCounters", { name, nextNumber, updatedAt });
  });
  f.says({ intent: "report", title: "Kitchen printer" });
  await f.write("It is broken");
  await passedOn(f, "It is broken", "LINE_AI_UNAVAILABLE");
  expect((await f.all()).drafts.at(-1)!.suggestion).toMatchObject({ intent: "create", title: "Kitchen printer" });
  expect((await f.all()).tickets).toHaveLength(1);
});
