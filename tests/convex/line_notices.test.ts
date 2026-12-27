import { beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { sealLineSecret } from "../../convex/line_crypto";
import { lineTexts, type LineMessage } from "../../shared/line-messages";
import { routingFixture, setupRoutingTestClock, STAFF, TOKEN } from "./ticket-routing-fixture";

const line = vi.hoisted(() => ({ pushMessages: vi.fn(), replyMessages: vi.fn(), count: vi.fn(), quota: vi.fn() }));
vi.mock("../../convex/adapters/line", async original => ({
  ...await original<typeof import("../../convex/adapters/line")>(), createLine: () => line,
}));

setupRoutingTestClock();
/** Ten in the morning in Bangkok. */
const MORNING = Date.UTC(2026, 10, 20, 3);
const SECOND = 1_000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const thai = "จ่ายด้วยบัตรช้าทุกร้าน ทีมกำลังแก้ไข", english = "Card payments are slow in all shops. We’re on it.";

/** How many people each LINE group holds. */
const people: Record<string, number> = { Cthai: 8, Cenglish: 12 };

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("LINE_SECRETS_KEY", Buffer.alloc(32, 1).toString("base64"));
  vi.stubEnv("LINE_TALK_ENABLED", "true");
  line.pushMessages.mockResolvedValue("accepted");
  line.count.mockImplementation(async (_kind: string, id: string) => ({ count: people[id] ?? 3 }));
  line.quota.mockResolvedValue({ limit: 300, used: 21 });
});

async function setup() {
  const f = await routingFixture(), { t, projectId } = f;
  const [secretCipher, tokenCipher] = await Promise.all([sealLineSecret("synthetic-line-channel-secret"), sealLineSecret("synthetic-line-access-token")]);
  const joinedAt = MORNING - HOUR;
  const { thaiChat, englishChat } = await t.run(async ({ db }) => {
    const bot = async (name: string, locale: "th" | "en", extra: { state?: "disabled"; project?: Id<"projects"> } = {}) => await db.insert("lineBots", {
      projectId: extra.project ?? projectId, name, lineUserId: `U${name}`, basicId: `@${name}`, displayName: name, locale, state: extra.state ?? "active",
      webhookSlug: name, signatureFailures: 0, secretCipher, tokenCipher, secretHint: "cret", tokenHint: "oken", allowDirectChats: false,
      createdAt: joinedAt, updatedAt: joinedAt,
    });
    const chat = async (botId: Id<"lineBots">, lineChatId: string, extra: { state?: "pending" | "muted" | "left"; notify?: "off"; project?: Id<"projects"> } = {}) =>
      await db.insert("lineChats", {
        projectId: extra.project ?? projectId, botId, lineChatId, displayNameOverride: lineChatId, kind: "group", state: extra.state ?? "active",
        notify: extra.notify ?? "own", allowCreate: true, joinedAt, lastEventAt: joinedAt,
      });
    const th = await bot("thai", "th"), en = await bot("english", "en");
    const chats = { thaiChat: await chat(th, "Cthai"), englishChat: await chat(en, "Cenglish") };
    // None of these may be in the list.
    await chat(th, "Cwaiting", { state: "pending" });
    await chat(th, "Cmuted", { state: "muted" });
    await chat(th, "Cgone", { state: "left" });
    await chat(th, "Cquiet", { notify: "off" });
    await chat(await bot("off", "th", { state: "disabled" }), "Coff");
    const other = await db.insert("projects", { key: "APP", name: "APP", createdAt: joinedAt, updatedAt: joinedAt });
    await chat(await bot("other", "th", { project: other }), "Cother", { project: other });
    return chats;
  });
  vi.setSystemTime(MORNING);
  const wait = async (ms = 5) => {
    await vi.advanceTimersByTimeAsync(ms);
    await t.finishInProgressScheduledFunctions();
  };
  /** The time to take it back passes, and what was queued then goes. */
  const goes = async () => {
    await wait(10 * SECOND + 10);
    await wait();
    await wait();
  };
  const ticked = [{ chatId: thaiChat, joinedAt }, { chatId: englishChat, joinedAt }];
  let sequence = 0;
  const send = (extra: Partial<Parameters<typeof t.action<typeof api.line_notices.send>>[1]> = {}) => t.action(api.line_notices.send, {
    token: TOKEN.owner, projectId, kind: "problem", textTh: thai, textEn: english, chats: ticked, morning: false, requestId: `notice-${++sequence}`, ...extra,
  } as never);
  const list = async () => (await t.query(api.line_notices.list, { token: TOKEN.owner, projectId })).notices;
  const states = async (index = 0) => Object.fromEntries((await list())[index].chats.map(chat => [chat.name, chat.endState ?? chat.state]));
  const row = async (name: string, index = 0) => (await list())[index].chats.find(chat => chat.name === name)!;
  const pushed = () => line.pushMessages.mock.calls.map(([to, messages]) => [to, (messages as LineMessage[]).map(message => message.type === "text" ? message.text : "")]);
  return { ...f, thaiChat, englishChat, joinedAt, ticked, wait, goes, send, list, states, row, pushed };
}

test("the sheet counts only the Project's groups that news may reach, as LINE says they are now", async () => {
  const f = await setup();
  const counted = await f.t.action(api.line_notices.count, { token: TOKEN.owner, projectId: f.projectId });
  expect(counted.chats.map(chat => [chat.name, chat.locale, chat.people])).toEqual([["Cthai", "th", 8], ["Cenglish", "en", 12]]);
  expect(counted.bots.map(bot => bot.left)).toEqual([279, 279]);
  const [chat, bot] = await f.t.run(async ({ db }) => [await db.get(f.thaiChat), (await db.query("lineBots").collect())[0]]);
  expect(chat!.memberCount).toBe(8);
  expect(bot!.quota).toMatchObject({ limit: 300, used: 21 });
  // A group LINE cannot read has no number, and the others still count.
  line.count.mockImplementation(async (_kind: string, id: string) => {
    if (id === "Cthai") throw new Error("LINE_API_REQUEST_FAILED");
    return { count: 12 };
  });
  const partly = await f.t.action(api.line_notices.count, { token: TOKEN.owner, projectId: f.projectId });
  expect(partly.chats.map(item => item.people)).toEqual([undefined, 12]);
  await expect(f.send()).rejects.toThrow("LINE_NOTICE_GROUP_UNREADABLE");
  line.quota.mockRejectedValue(new Error("LINE_API_REQUEST_FAILED"));
  await expect(f.t.action(api.line_notices.count, { token: TOKEN.owner, projectId: f.projectId })).rejects.toThrow("LINE_API_REQUEST_FAILED");
});

test("after ten seconds every group reads its own language, with the time of the next news", async () => {
  const f = await setup();
  // 14:30 in Bangkok, the same day.
  await f.send({ nextAt: MORNING + 4.5 * HOUR });
  await f.wait(9 * SECOND);
  expect(line.pushMessages).not.toHaveBeenCalled();
  expect((await f.list())[0].sendAt).toBeDefined();
  await f.goes();
  expect(f.pushed().sort()).toEqual([
    ["Cenglish", [`${english}\nNext news at 14:30.`]],
    ["Cthai", [`${thai}\nจะแจ้งอีกครั้ง 14:30 น.`]],
  ]);
  const keys = line.pushMessages.mock.calls.map(call => call[2]);
  expect(new Set(keys).size).toBe(2);
  expect(await f.states()).toEqual({ Cthai: "sent", Cenglish: "sent" });
  const deliveries = await f.t.run(({ db }) => db.query("lineDeliveries").collect());
  expect(deliveries.map(item => [item.ticketIds, item.state, item.messages])).toEqual([[[], "accepted", undefined], [[], "accepted", undefined]]);
  expect((await f.list())[0]).toMatchObject({ canEnd: true, followed: false });
  expect((await f.list())[0].sendAt).toBeUndefined();
});

test("undo sends nothing and leaves nothing, and is too late once it went", async () => {
  const f = await setup();
  const noticeId = await f.send();
  await f.wait(5 * SECOND);
  await f.t.mutation(api.line_notices.undo, { token: TOKEN.owner, noticeId });
  await f.goes();
  expect(line.pushMessages).not.toHaveBeenCalled();
  expect(await f.t.run(async ({ db }) => [await db.query("lineNotices").collect(), await db.query("lineNoticeChats").collect()])).toEqual([[], []]);
  const second = await f.send();
  await f.goes();
  await expect(f.t.mutation(api.line_notices.undo, { token: TOKEN.owner, noticeId: second })).rejects.toThrow("LINE_NOTICE_SENT");
});

test("a language that a ticked group needs blocks sending, a second press sends once, and only staff may", async () => {
  const f = await setup();
  await expect(f.send({ textTh: " " })).rejects.toThrow("LINE_NOTICE_NEEDS_THAI");
  await expect(f.send({ textEn: undefined })).rejects.toThrow("LINE_NOTICE_NEEDS_ENGLISH");
  await expect(f.send({ textEn: "x".repeat(1_001) })).rejects.toThrow("LINE_NOTICE_TOO_LONG");
  await expect(f.send({ nextAt: MORNING })).rejects.toThrow("LINE_NOTICE_NEXT_TOO_SOON");
  await expect(f.send({ chats: [] })).rejects.toThrow("LINE_NOTICE_NO_GROUPS");
  await expect(f.send({ token: TOKEN.customer } as never)).rejects.toThrow("STAFF_ONLY");
  await expect(f.t.query(api.line_notices.list, { token: TOKEN.customer, projectId: f.projectId })).rejects.toThrow("STAFF_ONLY");
  expect(await f.list()).toEqual([]);
  // Only the English group: Thai is not needed. Planned work has no next news.
  const only = { chats: [f.ticked[1]], textTh: undefined, kind: "planned" as const, nextAt: MORNING + HOUR, requestId: "pressed-twice" };
  expect(await f.send(only)).toBe(await f.send(only));
  await f.goes();
  expect(f.pushed()).toEqual([["Cenglish", [english]]]);
  expect((await f.list())[0].canEnd).toBe(false);
  expect((await f.list())[0].nextAt).toBeUndefined();
});

test("a chat that may not hear news is refused, and one that stopped meanwhile is left out", async () => {
  const f = await setup();
  const quiet = await f.t.run(async ({ db }) => (await db.query("lineChats").collect()).find(chat => chat.lineChatId === "Cquiet")!);
  await expect(f.send({ chats: [{ chatId: quiet._id, joinedAt: quiet.joinedAt }] })).rejects.toThrow("LINE_CHAT_STATE_CHANGED");
  await f.send();
  await f.t.run(({ db }) => db.patch(f.thaiChat, { notify: "off" }));
  await f.goes();
  expect(f.pushed()).toEqual([["Cenglish", [english]]]);
  expect(await f.states()).toEqual({ Cthai: "failed", Cenglish: "sent" });
});

test("news switched off while its message waits for another try does not reach the group", async () => {
  const f = await setup();
  line.pushMessages.mockResolvedValue("limited");
  await f.send({ chats: [f.ticked[1]] });
  await f.goes();
  expect(await f.states()).toEqual({ Cenglish: "waiting" });
  await f.t.run(({ db }) => db.patch(f.englishChat, { notify: "off" }));
  await f.wait(30 * SECOND + 10);
  await f.wait();
  expect(line.pushMessages).toHaveBeenCalledTimes(1);
  expect(await f.states()).toEqual({ Cenglish: "failed" });
});

test("when the month's messages are not enough for everybody, nothing starts", async () => {
  const f = await setup();
  line.quota.mockResolvedValue({ limit: 300, used: 289 });
  await expect(f.send()).rejects.toThrow("LINE_NOTICE_LIMIT");
  expect(await f.list()).toEqual([]);
  line.quota.mockResolvedValue({ limit: 300, used: 21 });
  await f.send();
  // Somebody else used the month up before it went.
  line.quota.mockResolvedValue({ limit: 300, used: 295 });
  await f.goes();
  expect(line.pushMessages).not.toHaveBeenCalled();
  expect(await f.states()).toEqual({ Cthai: "limit", Cenglish: "limit" });
  const rowId = (await f.row("Cthai")).rowId;
  await expect(f.t.action(api.line_notices.retry, { token: TOKEN.owner, projectId: f.projectId, rowId })).rejects.toThrow("LINE_NOTICE_LIMIT");
  line.quota.mockResolvedValue({ limit: 300, used: 21 });
  await f.t.action(api.line_notices.retry, { token: TOKEN.owner, projectId: f.projectId, rowId });
  await f.wait();
  expect(f.pushed()).toEqual([["Cthai", [thai]]]);
  expect(await f.states()).toEqual({ Cthai: "sent", Cenglish: "limit" });
});

test("messages still on their way count against the month", async () => {
  const f = await setup();
  line.quota.mockResolvedValue({ limit: 40, used: 20 });
  line.pushMessages.mockResolvedValue("unknown");
  await f.send({ chats: [f.ticked[1]] });
  await f.goes();
  await expect(f.send({ chats: [f.ticked[1]] })).rejects.toThrow("LINE_NOTICE_LIMIT");
});

test("one group that fails does not stop the others, and only it can be tried again", async () => {
  const f = await setup();
  line.pushMessages.mockImplementation(async (to: string) => to === "Cthai" ? "rejected" : "accepted");
  await f.send();
  await f.goes();
  expect(await f.states()).toEqual({ Cthai: "failed", Cenglish: "sent" });
  expect([(await f.row("Cthai")).retry, (await f.row("Cenglish")).retry]).toEqual([true, false]);
  line.pushMessages.mockReset().mockResolvedValue("accepted");
  const retry = { token: TOKEN.owner, projectId: f.projectId, rowId: (await f.row("Cthai")).rowId };
  await f.t.action(api.line_notices.retry, retry);
  await expect(f.t.action(api.line_notices.retry, retry)).rejects.toThrow("LINE_NOTICE_NO_RETRY");
  await f.wait();
  expect(f.pushed()).toEqual([["Cthai", [thai]]]);
  expect(await f.states()).toEqual({ Cthai: "sent", Cenglish: "sent" });
});

test("a message that may have arrived is not offered again", async () => {
  const f = await setup();
  line.pushMessages.mockResolvedValue("unknown");
  await f.send({ chats: [f.ticked[0]] });
  await f.goes();
  await f.wait(30 * SECOND);
  await f.wait(5 * MINUTE);
  await f.wait();
  expect(line.pushMessages).toHaveBeenCalledTimes(3);
  expect(new Set(line.pushMessages.mock.calls.map(call => call[2])).size).toBe(1);
  expect(await f.row("Cthai")).toMatchObject({ state: "unknown", retry: false });
});

test("at night it goes now or at 8:00, as staff choose, and can be taken back until then", async () => {
  const f = await setup();
  const night = MORNING + 12 * HOUR;
  vi.setSystemTime(night);
  await f.send({ morning: true, chats: [f.ticked[1]] });
  expect((await f.list())[0]).toMatchObject({ morning: true, sendAt: MORNING + 22 * HOUR });
  await f.goes();
  expect(line.pushMessages).not.toHaveBeenCalled();
  await f.send({ chats: [f.ticked[0]] });
  await f.goes();
  expect(f.pushed()).toEqual([["Cthai", [thai]]]);
  line.pushMessages.mockClear();
  await f.wait(MORNING + 22 * HOUR - Date.now() + 10);
  await f.wait();
  await f.wait();
  expect(f.pushed()).toEqual([["Cenglish", [english]]]);
});

test("a round that a restart left waiting is picked up, and old news is not sent", async () => {
  const f = await setup();
  const hold = () => f.t.run(async ({ db }) => {
    const notice = (await db.query("lineNotices").order("desc").first())!;
    await db.patch(notice._id, { sendAt: Date.now() - ago });
  });
  let ago = 2 * MINUTE;
  await f.send({ chats: [f.ticked[1]] });
  await hold();
  await f.goes();
  expect(line.pushMessages).not.toHaveBeenCalled();
  // Reading many groups may take this long, so no second job starts yet.
  await f.t.mutation(internal.line_news.recover, {});
  await f.wait();
  await f.wait();
  expect(line.pushMessages).not.toHaveBeenCalled();
  ago = 6 * MINUTE;
  await hold();
  await f.t.mutation(internal.line_news.recover, {});
  await f.wait();
  await f.wait();
  expect(f.pushed()).toEqual([["Cenglish", [english]]]);
  await f.send({ chats: [f.ticked[1]] });
  await f.t.run(async ({ db }) => db.patch((await db.query("lineNotices").order("desc").first())!._id, { sendAt: Date.now() - 7 * HOUR }));
  await f.t.mutation(internal.line_news.recover, {});
  await f.wait();
  await f.wait();
  expect(line.pushMessages).toHaveBeenCalledTimes(1);
  expect(await f.states()).toEqual({ Cenglish: "failed" });
});

test("LINE not saying how much is left holds the notice, asks twice more, then sends nothing", async () => {
  const f = await setup();
  await f.send({ chats: [f.ticked[1]] });
  line.quota.mockRejectedValue(new Error("LINE_API_REQUEST_FAILED"));
  await f.goes();
  expect((await f.list())[0].sendAt).toBeDefined();
  await f.wait(30 * SECOND);
  await f.wait(5 * MINUTE);
  await f.wait();
  expect(line.pushMessages).not.toHaveBeenCalled();
  expect((await f.list())[0].sendAt).toBeUndefined();
  expect(await f.states()).toEqual({ Cenglish: "failed" });
});

test("It works again goes once to the groups that had the news, in the words staff chose", async () => {
  const f = await setup();
  line.pushMessages.mockImplementation(async (to: string) => to === "Cthai" ? "rejected" : "accepted");
  const noticeId = await f.send({ nextAt: MORNING + HOUR });
  await f.goes();
  line.pushMessages.mockReset().mockResolvedValue("accepted");
  const counted = await f.t.action(api.line_notices.count, { token: TOKEN.owner, projectId: f.projectId, noticeId });
  expect(counted.chats.map(chat => chat.name)).toEqual(["Cenglish"]);
  const end = { token: TOKEN.owner, projectId: f.projectId, noticeId, textEn: lineTexts.en.worksAgain, chats: [f.ticked[1]], morning: false };
  await expect(f.t.action(api.line_notices.end, { ...end, chats: f.ticked, textTh: lineTexts.th.worksAgain })).rejects.toThrow("LINE_CHAT_STATE_CHANGED");
  await f.t.action(api.line_notices.end, end);
  await expect(f.t.action(api.line_notices.end, end)).rejects.toThrow("LINE_NOTICE_ENDED");
  // Taken back: the notice is as it was.
  await f.t.mutation(api.line_notices.undo, { token: TOKEN.owner, noticeId });
  await f.goes();
  expect(line.pushMessages).not.toHaveBeenCalled();
  expect((await f.list())[0].canEnd).toBe(true);
  expect((await f.list())[0].endedAt).toBeUndefined();
  await f.t.action(api.line_notices.end, end);
  await f.goes();
  expect(f.pushed()).toEqual([["Cenglish", [lineTexts.en.worksAgain]]]);
  expect((await f.list())[0]).toMatchObject({ canEnd: false, endedAt: expect.any(Number) });
  expect(await f.states()).toEqual({ Cthai: "failed", Cenglish: "sent" });
  // The news is not tried again after its end.
  expect((await f.row("Cthai")).retry).toBe(false);
  await expect(f.t.action(api.line_notices.end, end)).rejects.toThrow("LINE_NOTICE_ENDED");
});

test("an ending stops the news that never arrived, so it cannot come after it", async () => {
  const f = await setup();
  line.pushMessages.mockImplementation(async (to: string) => to === "Cthai" ? "limited" : "accepted");
  const noticeId = await f.send();
  await f.goes();
  expect(await f.states()).toEqual({ Cthai: "waiting", Cenglish: "sent" });
  await f.t.action(api.line_notices.end, {
    token: TOKEN.owner, projectId: f.projectId, noticeId, textTh: lineTexts.th.worksAgain, textEn: lineTexts.en.worksAgain, chats: f.ticked, morning: false,
  });
  line.pushMessages.mockClear();
  await f.goes();
  await f.wait(30 * SECOND);
  expect(f.pushed()).toEqual([["Cenglish", [lineTexts.en.worksAgain]]]);
});

/** 21:00 in Bangkok. */
const NINE = MORNING + 11 * HOUR;
const EIGHT = MORNING + 22 * HOUR;

test("notices that wait for 8:00 count against the month, and the first of them still goes", async () => {
  const f = await setup();
  vi.setSystemTime(NINE + HOUR);
  // Each bot has 15 left: enough for its group once, not twice.
  line.quota.mockResolvedValue({ limit: 300, used: 285 });
  await f.send({ morning: true });
  await expect(f.send({ morning: true })).rejects.toThrow("LINE_NOTICE_LIMIT");
  line.quota.mockResolvedValue({ limit: 300, used: 0 });
  await f.send({ morning: true });
  // The month shrank meanwhile: there is room for one of the two.
  line.quota.mockResolvedValue({ limit: 300, used: 285 });
  await f.wait(EIGHT - Date.now() + 10);
  await f.wait();
  await f.wait();
  expect(line.pushMessages).toHaveBeenCalledTimes(2);
  expect([await f.states(1), await f.states(0)]).toEqual([{ Cthai: "sent", Cenglish: "sent" }, { Cthai: "limit", Cenglish: "limit" }]);
});

test("Ticket news on its way counts against the month, and a free answer does not", async () => {
  const f = await setup();
  const deliveryId = await f.t.run(async ({ db }) => {
    // Another group of the Thai bot.
    const chat = (await db.query("lineChats").collect()).find(item => item.lineChatId === "Cmuted")!, later = Date.now() + HOUR;
    await db.patch(chat._id, { memberCount: 5 });
    return await db.insert("lineDeliveries", {
      chatId: chat._id, joinedAt: chat.joinedAt, botId: chat.botId, projectId: chat.projectId, ticketIds: [], messages: "[]",
      retryKey: "ticket-news", state: "pending", attempt: 0, nextAt: later, createdAt: Date.now(), updatedAt: Date.now(), expiresAt: later + DAY,
    });
  });
  // 8 for the group, 5 for the news that waits.
  line.quota.mockResolvedValue({ limit: 300, used: 288 });
  await expect(f.send({ chats: [f.ticked[0]] })).rejects.toThrow("LINE_NOTICE_LIMIT");
  await f.t.run(({ db }) => db.patch(deliveryId, { replyToken: "fresh", replyUntil: Date.now() + MINUTE }));
  await f.send({ chats: [f.ticked[0]] });
});

test("when LINE does not say what is left for one bot, no bot's groups get the notice", async () => {
  const f = await setup();
  await f.send();
  let asked = 0;
  line.quota.mockImplementation(async () => {
    if (asked++ % 2 === 0) throw new Error("LINE_API_REQUEST_FAILED");
    return { limit: 300, used: 21 };
  });
  await f.goes();
  expect(line.pushMessages).not.toHaveBeenCalled();
  expect((await f.list())[0].sendAt).toBeDefined();
  await f.wait(30 * SECOND);
  await f.wait(5 * MINUTE);
  await f.wait();
  expect(line.pushMessages).not.toHaveBeenCalled();
  expect(await f.states()).toEqual({ Cthai: "failed", Cenglish: "failed" });
});

test("a chat of another Project is dropped before LINE is asked, and each chat is asked once", async () => {
  const f = await setup();
  const other = await f.t.run(async ({ db }) => (await db.query("lineChats").collect()).find(chat => chat.lineChatId === "Cother")!);
  await expect(f.send({ chats: [{ chatId: other._id, joinedAt: other.joinedAt }] })).rejects.toThrow("LINE_CHAT_STATE_CHANGED");
  expect(line.count).not.toHaveBeenCalled();
  expect(line.quota).not.toHaveBeenCalled();
  await f.send({ chats: [f.ticked[0], f.ticked[0]] });
  expect(line.count).toHaveBeenCalledTimes(1);
});

test("an ending waits for the news that is being sent this moment, and keeps its two tries", async () => {
  const f = await setup();
  line.pushMessages.mockResolvedValue("limited");
  const noticeId = await f.send({ chats: [f.ticked[0]] });
  await f.goes();
  line.pushMessages.mockReset().mockResolvedValue("accepted");
  await f.t.action(api.line_notices.end, {
    token: TOKEN.owner, projectId: f.projectId, noticeId, textTh: lineTexts.th.worksAgain, chats: [f.ticked[0]], morning: false,
  });
  const leaseEnd = Date.now() + 45 * SECOND;
  await f.t.run(async ({ db }) => db.patch((await db.query("lineDeliveries").first())!._id, { leaseId: "being-sent", leaseExpiresAt: leaseEnd }));
  await f.goes();
  expect(line.pushMessages).not.toHaveBeenCalled();
  expect(await f.t.run(({ db }) => db.get(noticeId))).toMatchObject({ sendAt: leaseEnd + SECOND, attempt: 0, ending: true });
  await f.wait(leaseEnd + SECOND - Date.now() + 10);
  await f.wait();
  await f.wait();
  expect(f.pushed()).toEqual([["Cthai", [lineTexts.th.worksAgain]]]);
});

test("an ending that the month cannot take leaves the news that waits for another try", async () => {
  const f = await setup();
  line.pushMessages.mockImplementation(async (to: string) => to === "Cthai" ? "limited" : "accepted");
  const noticeId = await f.send();
  await f.goes();
  line.pushMessages.mockReset().mockResolvedValue("accepted");
  // Exactly the 20 of the ending are left: the news it cancels is not counted as well.
  line.quota.mockResolvedValue({ limit: 300, used: 280 });
  await f.t.action(api.line_notices.end, {
    token: TOKEN.owner, projectId: f.projectId, noticeId, textTh: lineTexts.th.worksAgain, textEn: lineTexts.en.worksAgain, chats: f.ticked, morning: false,
  });
  line.quota.mockResolvedValue({ limit: 300, used: 299 });
  await f.goes();
  await f.wait(30 * SECOND);
  await f.wait();
  expect(f.pushed()).toEqual([["Cthai", [thai]]]);
  expect((await f.list())[0].endedAt).toBeUndefined();
  // The Thai group never had the news, so it gets the news and hears of no ending.
  expect(await f.states()).toEqual({ Cthai: "sent", Cenglish: "limit" });
});

test("news that still waits is not sent after the others were told it works again", async () => {
  const f = await setup();
  line.pushMessages.mockImplementation(async (to: string) => to === "Cthai" ? "limited" : "accepted");
  const noticeId = await f.send();
  await f.goes();
  line.pushMessages.mockReset().mockResolvedValue("accepted");
  await f.t.action(api.line_notices.end, {
    token: TOKEN.owner, projectId: f.projectId, noticeId, textEn: lineTexts.en.worksAgain, chats: [f.ticked[1]], morning: false,
  });
  await f.goes();
  await f.wait(30 * SECOND);
  await f.wait();
  expect(f.pushed()).toEqual([["Cenglish", [lineTexts.en.worksAgain]]]);
});

test("a Send pressed in the last minute before nine can still wait for 8:00", async () => {
  const f = await setup();
  const press = async (at: number, morning: boolean) => {
    vi.setSystemTime(at);
    await f.send({ morning, chats: [f.ticked[1]] });
    return (await f.list())[0].sendAt;
  };
  expect(await press(NINE - 30 * SECOND, true)).toBe(EIGHT);
  expect(await press(NINE - 5 * SECOND, true)).toBe(EIGHT);
  // "Send now" still means now: ten seconds later, just after nine.
  expect(await press(NINE - 5 * SECOND, false)).toBeLessThan(NINE + 6 * SECOND);
});

test("a plan without a limit takes every notice", async () => {
  const f = await setup();
  line.quota.mockResolvedValue({ used: 100_000 });
  const counted = await f.t.action(api.line_notices.count, { token: TOKEN.owner, projectId: f.projectId });
  expect(counted.bots.map(bot => bot.left)).toEqual([undefined, undefined]);
  await f.send();
  await f.goes();
  expect(await f.states()).toEqual({ Cthai: "sent", Cenglish: "sent" });
});

test("Try again ends a day after the news went, also when an ending was started and taken back", async () => {
  const f = await setup();
  line.pushMessages.mockResolvedValue("rejected");
  const noticeId = await f.send({ chats: [f.ticked[0]] });
  await f.goes();
  line.pushMessages.mockResolvedValue("accepted");
  await f.send({ chats: [f.ticked[1]] });
  await f.goes();
  vi.setSystemTime(MORNING + 23 * HOUR);
  expect((await f.row("Cthai", 1)).retry).toBe(true);
  // An ending needs a group that had the news.
  await f.t.run(async ({ db }) => db.patch((await db.query("lineNoticeChats").first())!._id, { state: "sent" }));
  await f.t.action(api.line_notices.end, {
    token: TOKEN.owner, projectId: f.projectId, noticeId, textTh: lineTexts.th.worksAgain, chats: [f.ticked[0]], morning: false,
  });
  await f.t.mutation(api.line_notices.undo, { token: TOKEN.owner, noticeId });
  await f.t.run(async ({ db }) => db.patch((await db.query("lineNoticeChats").first())!._id, { state: "failed" }));
  vi.setSystemTime(MORNING + 25 * HOUR);
  const row = await f.row("Cthai", 1);
  expect(row.retry).toBe(false);
  await expect(f.t.action(api.line_notices.retry, { token: TOKEN.owner, projectId: f.projectId, rowId: row.rowId }))
    .rejects.toThrow("LINE_NOTICE_NO_RETRY");
});

test("a promised time that a later notice about the same group covers is not overdue twice", async () => {
  const f = await setup();
  await f.send({ nextAt: MORNING + HOUR });
  await f.goes();
  await f.send({ kind: "planned" });
  await f.goes();
  expect((await f.list()).map(notice => notice.followed)).toEqual([false, false]);
  await f.send({ chats: [f.ticked[0]] });
  await f.goes();
  // Newest first. Planned work promised nothing, so the mark says nothing there.
  expect((await f.list()).map(notice => notice.followed)).toEqual([false, true, true]);
});

test("with the switch off nothing is counted or sent", async () => {
  const f = await setup();
  await f.send();
  vi.stubEnv("LINE_TALK_ENABLED", "false");
  await f.goes();
  expect(line.pushMessages).not.toHaveBeenCalled();
  await expect(f.send()).rejects.toThrow("LINE_NOTICE_OFF");
  await expect(f.t.action(api.line_notices.count, { token: TOKEN.owner, projectId: f.projectId })).rejects.toThrow("LINE_NOTICE_OFF");
  expect((await f.t.query(api.line_notices.list, { token: TOKEN.owner, projectId: f.projectId })).on).toBe(false);
});

test("the words go after 30 days and the counts after a year", async () => {
  const f = await setup();
  const noticeId = await f.send();
  await f.goes();
  const notice = () => f.t.run(({ db }) => db.get(noticeId));
  const expire = () => f.t.mutation(internal.line_news.expire, {});
  vi.setSystemTime(MORNING + 29 * DAY);
  await expire();
  expect((await notice())!.textTh).toBe(thai);
  vi.setSystemTime(MORNING + 31 * DAY);
  await expire();
  expect(await notice()).not.toHaveProperty("textTh");
  expect(await notice()).not.toHaveProperty("textEn");
  // The counts stay, and say what happened after the deliveries are gone.
  expect(await f.t.run(({ db }) => db.query("lineDeliveries").collect())).toEqual([]);
  expect(await f.states()).toEqual({ Cthai: "sent", Cenglish: "sent" });
  vi.setSystemTime(MORNING + 366 * DAY);
  await expire();
  expect(await f.t.run(async ({ db }) => [await db.query("lineNotices").collect(), await db.query("lineNoticeChats").collect()])).toEqual([[], []]);
});

/** The time of the next news in the tests of the reminder. */
const NEXT = MORNING + HOUR;

async function reminders() {
  const f = await setup();
  const inbox = async (token = TOKEN.owner, numItems = 50, cursor: string | null = null) =>
    await f.t.query(api.staff_inbox.page, { token, projectId: f.projectId, paginationOpts: { numItems, cursor } });
  const late = async (token = TOKEN.owner) => (await inbox(token)).page.filter(item => item.kind === "news_late");
  const unread = (token = TOKEN.owner) => f.t.query(api.staff_inbox.unreadCount, { token, projectId: f.projectId });
  /** Time passes until `when`, and what was due has run. */
  const until = async (when: number) => {
    await f.wait(Math.max(0, when - Date.now()) + 10);
    await f.wait();
  };
  const promise = async (extra: Parameters<typeof f.send>[0] = {}) => {
    const noticeId = await f.send({ nextAt: NEXT, ...extra });
    await f.goes();
    return noticeId;
  };
  return { ...f, inbox, late, unread, until, promise };
}

test("when the time of the next news passes, whoever sent the notice is reminded once", async () => {
  const f = await reminders();
  const noticeId = await f.promise();
  await f.until(NEXT - MINUTE);
  expect(await f.late()).toEqual([]);
  await f.until(NEXT);
  expect(await f.late()).toEqual([{
    id: expect.any(String), noticeId, title: thai, nextAt: NEXT, category: "nudge", kind: "news_late", read: false, date: expect.any(Number),
  }]);
  expect([await f.unread(), await f.unread(TOKEN.primary), await f.late(TOKEN.primary)]).toEqual([1, 0, []]);
  await f.until(NEXT + HOUR);
  await f.t.mutation(internal.line_news.recover, {});
  await f.until(NEXT + 2 * HOUR);
  expect(await f.late()).toHaveLength(1);
});

test("at night too, and a restart that lost the job loses no reminder", async () => {
  const f = await reminders();
  // 22:00, promising 23:00.
  vi.setSystemTime(MORNING + 12 * HOUR);
  const night = MORNING + 13 * HOUR;
  const noticeId = await f.promise({ nextAt: night });
  await f.t.run(({ db }) => db.patch(noticeId, { dueAt: night + 1 }));
  await f.until(night + MINUTE);
  expect(await f.late()).toEqual([]);
  await f.until(night + 6 * MINUTE);
  await f.t.mutation(internal.line_news.recover, {});
  await f.wait();
  expect(await f.late()).toHaveLength(1);
});

test("no reminder when the notice ended, or a later problem notice went to one of its groups", async () => {
  const f = await reminders();
  const ended = await f.promise({ chats: [f.ticked[0]] });
  await f.t.action(api.line_notices.end, {
    token: TOKEN.owner, projectId: f.projectId, noticeId: ended, textTh: lineTexts.th.worksAgain, chats: [f.ticked[0]], morning: false,
  });
  await f.goes();
  await f.promise({ chats: [f.ticked[1]] });
  // Planned work is not the news that was promised.
  await f.send({ kind: "planned", chats: [f.ticked[1]] });
  await f.goes();
  await f.until(NEXT);
  expect(await f.late()).toHaveLength(1);
  // It goes away by itself, by the rule the LINE page marks by.
  await f.send({ chats: [f.ticked[1]] });
  await f.goes();
  expect([await f.late(), await f.unread()]).toEqual([[], 0]);
  await f.promise({ nextAt: NEXT + HOUR });
  await f.send();
  await f.goes();
  await f.until(NEXT + HOUR);
  expect(await f.late()).toEqual([]);
});

test("no reminder while nothing went out; one once it does, or none after a day", async () => {
  const f = await reminders();
  line.pushMessages.mockResolvedValue("rejected");
  const noticeId = await f.promise({ chats: [f.ticked[0]] });
  await f.until(NEXT);
  expect(await f.late()).toEqual([]);
  line.pushMessages.mockResolvedValue("accepted");
  await f.t.action(api.line_notices.retry, { token: TOKEN.owner, projectId: f.projectId, rowId: (await f.row("Cthai")).rowId });
  // It reaches LINE well before the promise is looked at again.
  await f.goes();
  await f.until(NEXT + 6 * MINUTE);
  expect(await f.late()).toEqual([expect.objectContaining({ noticeId })]);

  line.pushMessages.mockResolvedValue("rejected");
  const second = Date.now() + HOUR;
  const nobody = await f.promise({ chats: [f.ticked[1]], nextAt: second });
  const look = async (when: number) => {
    vi.setSystemTime(when);
    await f.t.run(({ db }) => db.patch(nobody, { dueAt: when - 6 * MINUTE }));
    await f.t.mutation(internal.line_news.recover, {});
    await f.wait();
    return (await f.t.run(({ db }) => db.get(nobody)))!.dueAt;
  };
  expect(await look(second + 23 * HOUR)).toBeDefined();
  expect(await look(second + 25 * HOUR)).toBeUndefined();
  expect((await f.late()).map(item => item.noticeId)).toEqual([noticeId]);
});

test("an ending that waits for 8:00 holds the reminder back", async () => {
  const f = await reminders();
  vi.setSystemTime(MORNING + 12 * HOUR);
  const noticeId = await f.promise({ nextAt: MORNING + 13 * HOUR, chats: [f.ticked[0]] });
  await f.t.action(api.line_notices.end, {
    token: TOKEN.owner, projectId: f.projectId, noticeId, textTh: lineTexts.th.worksAgain, chats: [f.ticked[0]], morning: true,
  });
  await f.until(MORNING + 13 * HOUR);
  expect(await f.late()).toEqual([]);
  await f.until(MORNING + 22 * HOUR + MINUTE);
  await f.wait(6 * MINUTE);
  await f.wait();
  expect(await f.late()).toEqual([]);
  expect((await f.t.run(({ db }) => db.get(noticeId)))!.dueAt).toBeUndefined();
});

test("intake hears of it when the sender no longer works here, and the switch turns it off", async () => {
  const f = await reminders();
  await f.promise({ token: TOKEN.primary } as never);
  await f.t.run(({ db }) => db.patch(STAFF.primary as Id<"staff">, { status: "disabled" }));
  await f.until(NEXT);
  expect((await f.late(TOKEN.backup)).length).toBe(1);
  expect(await f.late()).toEqual([]);

  await f.t.mutation(api.staff_inbox.setPreference, { token: TOKEN.owner, projectId: f.projectId, category: "nudge", enabled: false });
  await f.promise({ nextAt: NEXT + HOUR });
  await f.until(NEXT + HOUR);
  expect((await f.t.run(({ db }) => db.query("staffInbox").collect())).filter(item => item.kind === "news_late")).toHaveLength(1);
});

test("the inbox counts, pages and reads both kinds of row, and only in a Project the reader may use", async () => {
  const f = await reminders();
  // The intake alert of a new Ticket, and a late notice, both for the same person.
  await f.create("Printer offline", TOKEN.owner);
  await f.promise({ token: TOKEN.primary } as never);
  await f.until(NEXT);
  expect(await f.unread(TOKEN.primary)).toBe(2);
  const first = await f.inbox(TOKEN.primary, 1), second = await f.inbox(TOKEN.primary, 1, first.continueCursor);
  expect([...first.page, ...second.page].map(item => [item.category, !!item.ticketId, !!item.noticeId])).toEqual([["nudge", false, true], ["intake", true, false]]);
  expect(await f.t.mutation(api.staff_inbox.markRead, { token: TOKEN.owner, id: first.page[0].id })).toBe(false);
  expect(await f.t.mutation(api.staff_inbox.markRead, { token: TOKEN.primary, id: first.page[0].id })).toBe(true);
  expect(await f.unread(TOKEN.primary)).toBe(1);
  await f.t.run(({ db }) => db.patch(f.projectId, { archivedAt: Date.now() }));
  expect([(await f.inbox(TOKEN.primary)).page, await f.unread(TOKEN.primary)]).toEqual([[], 0]);
  expect(await f.t.mutation(api.staff_inbox.markRead, { token: TOKEN.primary, id: second.page[0].id })).toBe(false);
});
