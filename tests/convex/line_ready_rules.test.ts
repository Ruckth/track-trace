// Ready answers: the rules that keep a tap from sending, saying or losing the wrong thing.
import { describe, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { ARCHIVE_RETENTION_MS } from "../../convex/domain/media_jobs";
import { lineTexts } from "../../shared/line-messages";
import { DAY, lineReadySetup, PAPER, QUESTION, texts } from "./line-ready-fixture";
import { HOUR, MINUTE, MORNING } from "./line-talk-fixture";
import { STAFF, TOKEN } from "./ticket-routing-fixture";

const line = vi.hoisted(() => ({ pushMessages: vi.fn(), replyMessages: vi.fn(), member: vi.fn(), quota: vi.fn(), getContent: vi.fn() }));
vi.mock("../../convex/adapters/line", async original => ({
  ...await original<typeof import("../../convex/adapters/line")>(), createLine: () => line,
}));

const setup = lineReadySetup(line);
type F = Awaited<ReturnType<typeof setup>>;

const TH = { question: "เปลี่ยนกระดาษยังไง", answer: "เปิดฝาแล้วใส่ม้วนใหม่", steps: [] };

/** One question that waits, with the ready answer that was found for it. */
async function waiting(ref: string | null = null, extra: { pageId?: Id<"ticketPages"> } = {}) {
  const f = await setup();
  const ticketId = ref ? await f.create("Printer offline") : undefined;
  const { id: answerId } = await f.save(PAPER, extra);
  f.how(undefined, ref);
  await f.write(QUESTION);
  /** Send, the way the dialog asks for it, without waiting for the delivery. */
  const press = async () => {
    const ready = (await f.answers()).find(answer => answer._id === answerId)!;
    return f.t.mutation(api.line_ready.send, { token: TOKEN.owner, id: (await f.question())._id, answerId, seen: ready.updatedAt });
  };
  const patch = async (fields: object) => { const { _id } = await f.question(); await f.t.run(({ db }) => db.patch(_id, fields)); };
  return { ...f, ticketId, answerId, press, patch };
}

/** The same, answered. */
async function sent(ref: string | null = null) {
  const f = await waiting(ref);
  await f.send();
  return { ...f, message: f.lastPush() };
}

const otherProject = (f: F) => f.t.run(async ({ db }) => {
  const { _id, _creationTime, ...project } = (await db.get(f.projectId))!;
  return db.insert("projects", { ...project, key: "APP", name: "Other" });
});
const otherCustomer = (f: F) => f.t.run(async ({ db }) => {
  const { _id, _creationTime, ...customer } = (await db.get(f.customerId))!;
  const id = await db.insert("customers", { ...customer, username: "other-customer" });
  await db.insert("projectMembers", { projectId: f.projectId, customerId: id, createdAt: MORNING });
  return id;
});
const restrict = (f: F, id: Id<"tickets">) => f.t.run(({ db }) => db.patch(id, { routingClassification: { restricted: true, reviewed: true } }));
const archive = async (f: F, id: Id<"tickets">) =>
  f.t.mutation(api.tickets.archiveTicket, { token: TOKEN.owner, id, expectedVersion: (await f.ticket(id)).version });

describe("Send", () => {
  test("a second tap while the first is on its way sends nothing more", async () => {
    const f = await waiting();
    expect(await f.press()).toBe("sent");
    expect(await f.question()).toMatchObject({ state: "sending" });
    expect(await f.press()).toBe("already");
    await f.wait();
    await f.wait();
    expect(f.pushed()).toHaveLength(1);
    expect((await f.answers())[0].sent).toBe(1);
  });

  test("after a day it is refused, also before the question was closed", async () => {
    const f = await waiting();
    await f.patch({ expiresAt: MORNING - 1 });
    await expect(f.press()).rejects.toThrow("LINE_QUESTION_GONE");
    await f.wait();
    expect(f.pushed()).toHaveLength(0);
  });

  test("only the answer that was found, and only one of this Project", async () => {
    const f = await waiting();
    const other = await f.save({ ...PAPER, question: "How do I restart the till?" });
    const seen = (await f.answers()).find(answer => answer._id === other.id)!.updatedAt;
    const id = (await f.question())._id;
    await expect(f.t.mutation(api.line_ready.send, { token: TOKEN.owner, id, answerId: other.id, seen })).rejects.toThrow("LINE_ANSWER_GONE");
    const projectId = await otherProject(f);
    await f.t.run(({ db }) => db.patch(f.answerId, { projectId }));
    await expect(f.press()).rejects.toThrow("LINE_ANSWER_GONE");
    await f.wait(MINUTE);
    expect(f.pushed()).toHaveLength(0);
  });

  test.each([
    ["restricted", restrict],
    ["archived", archive],
  ])("about an issue that was %s it is refused", async (_name, hide) => {
    const f = await waiting("POS-0001");
    await hide(f, f.ticketId!);
    expect(await f.view()).toMatchObject({ held: "hidden", issue: { reference: "POS-0001" } });
    await expect(f.press()).rejects.toThrow("LINE_QUESTION_HIDDEN");
    await f.wait(MINUTE);
    expect(f.said()).toEqual([texts.askedTeam]);
  });

  test("a delivery that fails after the question's day comes back for another day", async () => {
    const f = await waiting();
    line.pushMessages.mockResolvedValue("rejected");
    await f.press();
    await f.patch({ expiresAt: MORNING - 1 });
    await f.wait();
    await f.wait();
    expect(await f.question()).toMatchObject({ state: "waiting", failed: true });
    expect((await f.question()).expiresAt).toBeGreaterThan(MORNING + 23 * HOUR);
    expect(await f.view()).toMatchObject({ state: "waiting" });
    expect(await f.nudges()).toHaveLength(1);
  });
});

describe("the same question within ten minutes", () => {
  test("is a new one once the chat was joined again, or the first was taken back", async () => {
    const f = await waiting();
    await f.patch({ joinedAt: MORNING - 2 * HOUR });
    await f.wait(MINUTE);
    await f.write(QUESTION);
    expect(await f.questions()).toHaveLength(2);
    await f.patch({ state: "withdrawn" });
    await f.wait(MINUTE);
    await f.write(QUESTION);
    expect(await f.questions()).toHaveLength(3);
  });

  test("about another issue is another question", async () => {
    const f = await setup();
    await f.create("Printer offline");
    await f.create("Till frozen");
    for (const ref of ["POS-0001", "POS-0002"]) {
      f.how(() => null, ref);
      await f.write(QUESTION);
      await f.wait(MINUTE);
    }
    const rows = await f.questions();
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map(row => row.ticketId)).size).toBe(2);
    await f.write(QUESTION);
    expect(await f.questions()).toHaveLength(2);
  });
});

test("an answer switched off while the AI reads is not offered", async () => {
  const f = await setup();
  const { id } = await f.save();
  f.how(async input => {
    await f.t.mutation(api.line_ready.setOn, { token: TOKEN.owner, id, on: false });
    return input.answers[0].id;
  });
  await f.write(QUESTION);
  expect(await f.question()).toMatchObject({ state: "waiting" });
  expect((await f.question()).answerId).toBeUndefined();
});

test("the AI reads the questions in the message's language, and the chat reads the answer in its own", async () => {
  const f = await setup();
  await f.t.run(({ db }) => db.patch(f.botId, { locale: "th" }));
  const { id } = await f.t.mutation(api.line_ready.save, { token: TOKEN.owner, projectId: f.projectId, th: TH, en: PAPER });
  f.how();
  await f.write(QUESTION);
  expect(f.asked.at(-1)!.input.answers).toEqual([{ id: "a1", question: PAPER.question }]);
  expect(await f.view()).toMatchObject({ locale: "th", answer: { answer: TH.answer } });
  await f.send();
  expect(f.lastPush().words).toEqual([TH.answer, lineTexts.th.thatHelped, lineTexts.th.stillStuck]);
  f.how(() => id && "a1");
  await f.write("เปิดลิ้นชักเก็บเงินยังไง");
  expect(f.asked.at(-1)!.input.answers).toEqual([{ id: "a1", question: TH.question }]);
});

describe("the two buttons", () => {
  test("do nothing once the chat was joined again", async () => {
    const f = await sent();
    await f.patch({ joinedAt: MORNING - 2 * HOUR });
    const count = f.said().length;
    await f.tapOn(texts.thatHelped, f.message);
    await f.tapOn(texts.stillStuck, f.message);
    expect(f.said()).toHaveLength(count);
    expect(await f.tickets()).toEqual([]);
    expect((await f.answers())[0].helped).toBe(0);
  });

  test("with another owner of the chat, open and write nothing", async () => {
    const f = await sent();
    await f.chat({ ownerCustomerId: await otherCustomer(f) });
    await f.tapOn(texts.stillStuck, f.message);
    expect(await f.tickets()).toEqual([]);
    expect(await f.messages()).toEqual([]);
  });

  test("on an issue without this owner, write nothing on it and leave the words to staff", async () => {
    const f = await sent("POS-0001");
    await f.t.run(({ db }) => db.patch(f.ticketId!, { ownerCustomerId: undefined }));
    await f.tapOn(texts.stillStuck, f.message);
    expect(await f.messages()).toEqual([]);
    expect(await f.drafts()).toMatchObject([{ state: "review" }]);
  });

  test("on another customer's issue, say nothing of it", async () => {
    const f = await sent("POS-0001");
    const ownerCustomerId = await otherCustomer(f);
    await f.t.run(({ db }) => db.patch(f.ticketId!, { ownerCustomerId }));
    const count = f.said().length;
    await f.tapOn(texts.thatHelped, f.message);
    expect(f.said()).toHaveLength(count);
    await f.tapOn(texts.stillStuck, f.message);
    expect(await f.messages()).toEqual([]);
    // Passed on, in words that name nothing.
    expect(f.said().slice(count)).toEqual([texts.stuckTold]);
  });

  test("That helped counts and stays silent about a hidden issue", async () => {
    const f = await sent("POS-0001");
    await restrict(f, f.ticketId!);
    const count = f.said().length;
    await f.tapOn(texts.thatHelped, f.message);
    expect(f.said()).toHaveLength(count);
    expect((await f.answers())[0].helped).toBe(1);
  });

  test("Still stuck on a fixed issue asks, and brings the question back in case nobody taps", async () => {
    const f = await sent("POS-0001");
    await f.status(f.ticketId!, "done");
    await f.wait(MINUTE);
    await f.tapOn(texts.stillStuck, f.message);
    expect(Object.keys(f.replied().at(-1)![0].taps)).toHaveLength(2);
    expect(await f.question()).toMatchObject({ state: "waiting", again: true, text: QUESTION, ticketId: f.ticketId });
    expect((await f.question()).answerId).toBeUndefined();
    expect(await f.nudges()).toHaveLength(1);
  });

  test.each([
    ["an open issue", "POS-0001", false],
    ["a fixed issue", "POS-0001", true],
    ["no issue", null, false],
  ] as const)("another person's tap keeps the words the asker's and takes no name, about %s", async (_name, ref, fixed) => {
    const f = await sent(ref);
    if (fixed) await f.status(f.ticketId!, "done");
    // Long enough that a name would be asked for again.
    await f.wait(25 * HOUR);
    line.member.mockResolvedValue({ displayName: "Boss" });
    await f.tap(f.message.taps[texts.stillStuck], "Uboss");
    expect((await f.t.run(({ db }) => db.query("linePeople").collect())).map(person => person.name)).toEqual(["Som"]);
  });

  test("what a person marked as Team asked is saved as the words of the customer who taps", async () => {
    const f = await sent("POS-0001");
    const [person] = await f.t.query(api.line.listPeople, { token: TOKEN.owner, chatId: f.chatId });
    await f.t.mutation(api.line.setTeam, { token: TOKEN.owner, personId: person.personId, team: true });
    await f.tap(f.message.taps[texts.stillStuck], "Usom");
    expect(await f.messages()).toEqual([]);
    expect(f.replied().at(-1)![0].words).toEqual([texts.forCustomer]);
    line.member.mockResolvedValue({ displayName: "Boss" });
    await f.tap(f.message.taps[texts.stillStuck], "Uboss");
    const [row] = await f.t.run(({ db }) => db.query("ticketMessages").collect());
    expect(row).toMatchObject({ role: "customer", body: texts.stuckAfter(QUESTION) });
    const people = await f.t.query(api.line.listPeople, { token: TOKEN.owner, chatId: f.chatId });
    expect(people.map(item => [item.name, item.team])).toEqual([["Boss", false], ["Som", true]]);
  });

  test("a long question is cut to fit, never inside a character", async () => {
    const f = await sent("POS-0001");
    await f.patch({ text: `how ${"ก".repeat(1900)}${"👍".repeat(60)}` });
    await f.tapOn(texts.stillStuck, f.message);
    const [body] = await f.messages();
    expect(body.length).toBeLessThanOrEqual(2000);
    expect(body.length).toBeGreaterThan(1990);
    // Half of a pair would be a lone surrogate.
    expect(body).not.toMatch(/\p{Surrogate}/u);
  });
});

describe("the list", () => {
  const fill = (f: F, count: number, on: boolean) => f.t.run(async ({ db }) => {
    for (let number = 1; number <= count; number++) {
      await db.insert("lineAnswers", {
        projectId: f.projectId, number: number + 100, en: { ...PAPER, question: `Question ${number}` }, on, sent: 0, helped: 0, createdAt: MORNING, updatedAt: MORNING,
      });
    }
  });

  test("holds 100, also after Undo", async () => {
    const f = await setup();
    const { id } = await f.save();
    await f.t.mutation(api.line_ready.remove, { token: TOKEN.owner, id });
    await fill(f, 100, false);
    await expect(f.save()).rejects.toThrow("LINE_ANSWER_LIST_FULL");
    await expect(f.t.mutation(api.line_ready.restore, { token: TOKEN.owner, id })).rejects.toThrow("LINE_ANSWER_LIST_FULL");
  });

  test("has 40 on, also after Undo", async () => {
    const f = await setup();
    await fill(f, 39, true);
    const { id } = await f.save();
    await f.t.mutation(api.line_ready.remove, { token: TOKEN.owner, id });
    expect(await f.save()).toMatchObject({ on: true });
    await f.t.mutation(api.line_ready.restore, { token: TOKEN.owner, id });
    expect((await f.answers()).filter(answer => answer.on && answer.removedAt === undefined)).toHaveLength(40);
  });

  test.each([
    ["a long question", { question: "q".repeat(201) }],
    ["a long answer", { answer: "a".repeat(601) }],
    ["a long step", { steps: ["s".repeat(201)] }],
    ["six steps", { steps: ["1", "2", "3", "4", "5", "6"] }],
  ])("refuses %s", async (_name, words) => {
    const f = await setup();
    await expect(f.save({ ...PAPER, ...words })).rejects.toThrow("INVALID_INPUT");
    expect(await f.answers()).toEqual([]);
  });

  test("another Project's answer cannot be saved over, nor its question kept", async () => {
    const f = await waiting();
    const projectId = await otherProject(f);
    await expect(f.t.mutation(api.line_ready.save, { token: TOKEN.owner, projectId, id: f.answerId, en: { ...PAPER, answer: "Taken over." } }))
      .rejects.toThrow("LINE_ANSWER_GONE");
    expect((await f.answers())[0].en!.answer).toBe(PAPER.answer);
    await f.patch({ answerId: undefined });
    await f.send({ words: { answer: "Open the lid.", steps: [] } });
    await f.t.mutation(api.line_ready.save, { token: TOKEN.owner, projectId, en: PAPER, from: (await f.question())._id });
    expect((await f.question()).answerId).toBeUndefined();
    expect((await f.answers()).at(-1)).toMatchObject({ projectId, sent: 0 });
  });

  test("a page of another Project, or of a restricted or archived issue, cannot be linked", async () => {
    const f = await setup();
    const hidden = await f.create("Restricted"), filed = await f.create("Archived"), open = await f.create("Printer offline");
    const pages = [await f.page(hidden), await f.page(filed), await f.page(open, { projectId: await otherProject(f) })];
    await restrict(f, hidden);
    await archive(f, filed);
    for (const pageId of pages) await expect(f.save(PAPER, { pageId })).rejects.toThrow("LINE_ANSWER_PAGE");
    expect(await f.t.query(api.line_ready.pages, { token: TOKEN.owner, projectId: f.projectId })).toEqual([]);
  });

  test("offers 100 pages that can be linked, however many newer ones cannot", async () => {
    const f = await setup();
    const ticketId = await f.create("Printer offline");
    const oldest = await f.page(ticketId);
    for (let index = 0; index < 100; index++) await f.page(ticketId, { priced: true, title: `Priced ${index}` });
    expect(await f.t.query(api.line_ready.pages, { token: TOKEN.owner, projectId: f.projectId })).toMatchObject([{ id: oldest }]);
  });

  test("a customer's page goes to that customer's chat only", async () => {
    const f = await setup();
    const ticketId = await f.create("Printer offline");
    const pageId = await f.page(ticketId);
    await f.save(PAPER, { pageId });
    f.how();
    await f.write(QUESTION);
    const ownerCustomerId = await otherCustomer(f);
    await f.t.run(({ db }) => db.patch(ticketId, { ownerCustomerId }));
    expect((await f.view()).answer).toMatchObject({ page: { why: "closed" } });
    await f.send();
    expect(f.lastPush().links).toEqual([]);
  });
});

describe("what is kept", () => {
  test("a question goes with its Ticket", async () => {
    const f = await waiting("POS-0001");
    await archive(f, f.ticketId!);
    await f.t.run(({ db }) => db.patch(f.ticketId!, { archivedAt: Date.now() - ARCHIVE_RETENTION_MS - 1 }));
    vi.stubEnv("MEDIA_CLEANUP_ENABLED", "true");
    expect(await f.t.mutation(internal.retention.claimPurges, {})).toBe(1);
    const jobId = (await f.t.run(ctx => ctx.db.query("mediaJobs").withIndex("by_scope", q => q.eq("resourceScope", `ticket:${f.ticketId}`)).unique()))!._id;
    const fence = await f.t.mutation(internal.retention.claim, { jobId });
    for (let index = 0; index < 8; index++) {
      if (!await f.t.mutation(internal.retention.advance, { jobId, attempt: fence!.attempt, leaseId: fence!.leaseId! })) break;
    }
    expect(await f.t.run(ctx => ctx.db.get(f.ticketId!))).toBeNull();
    expect(await f.questions()).toEqual([]);
  });

  test("a question goes after 30 days", async () => {
    const f = await waiting();
    await f.wait(29 * DAY);
    await f.t.mutation(internal.line_news.expire, {});
    expect(await f.questions()).toHaveLength(1);
    await f.wait(2 * DAY);
    await f.t.mutation(internal.line_news.expire, {});
    expect(await f.questions()).toEqual([]);
  });

  test("the words are erased only by the job of the answer that went last", async () => {
    const f = await sent();
    const id = (await f.question())._id, sentAt = (await f.question()).sentAt!;
    await f.t.mutation(internal.line_ready.erase, { id, sentAt: sentAt - 1 });
    expect((await f.question()).text).toBe(QUESTION);
    await f.t.mutation(internal.line_ready.erase, { id, sentAt });
    expect((await f.question()).text).toBeUndefined();
  });
});

test("Change is refused when the answer changed since it was seen", async () => {
  const f = await waiting();
  const seen = (await f.answers())[0].updatedAt, id = (await f.question())._id;
  await f.t.mutation(api.line_ready.save, { token: TOKEN.owner, projectId: f.projectId, id: f.answerId, en: { ...PAPER, answer: "Something else." } });
  const words = { answer: "My own words.", steps: [] };
  await expect(f.t.mutation(api.line_ready.send, { token: TOKEN.owner, id, answerId: f.answerId, seen, words })).rejects.toThrow("LINE_ANSWER_CHANGED");
  await f.wait(MINUTE);
  expect(f.pushed()).toHaveLength(0);
});

describe("the inbox", () => {
  const lines = async (f: F, token: string) => (await f.t.query(api.staff_inbox.page, { token, projectId: f.projectId, paginationOpts: { numItems: 50, cursor: null } }))
    .page.filter(item => item.kind === "line_question");

  test("the line of a waiting question goes with its Ticket to another person, also on Undo", async () => {
    const f = await waiting("POS-0001");
    const assign = async (assignee: string) => f.t.mutation(api.ticket_routing.assign, {
      token: TOKEN.owner, ticketId: f.ticketId!, assignee, held: false, expectedVersion: (await f.ticket(f.ticketId!)).version,
    });
    const who = async () => [(await lines(f, TOKEN.primary)).length, (await lines(f, TOKEN.backup)).length];
    // Both of the intake team have it, until somebody has the Ticket.
    expect(await who()).toEqual([1, 1]);
    const first = await assign(STAFF.backup);
    expect(await who()).toEqual([0, 1]);
    await f.t.mutation(api.ticket_routing.undoAssign, { token: TOKEN.owner, eventId: first.eventId! });
    expect(await who()).toEqual([1, 1]);
  });

  test("questions that ran out leave one line that counts them, without their words", async () => {
    const f = await waiting();
    await f.write("how do I open the cash drawer?");
    await f.wait(25 * HOUR);
    const [item, ...more] = await f.nudges();
    expect(more).toEqual([]);
    expect(item).toMatchObject({ line: "unanswered", ended: 2, title: "" });
    expect(JSON.stringify(item)).not.toContain("paper");
  });
});
