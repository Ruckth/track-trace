// News for customers: the app, LINE groups or both (docs/news-and-versions.md).
// The sending to groups itself is tested in line_notices.test.ts.
import sharp from "sharp";
import { beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { sealLineSecret } from "../../convex/line_crypto";
import type { LineMessage } from "../../shared/line-messages";
import { fixtures } from "./identity-harness";
import { MEDIA_ENV } from "./media-fixture";
import { routingFixture, setupRoutingTestClock, TOKEN } from "./ticket-routing-fixture";

const line = vi.hoisted(() => ({ pushMessages: vi.fn(), replyMessages: vi.fn(), count: vi.fn(), quota: vi.fn() }));
vi.mock("../../convex/adapters/line", async original => ({
  ...await original<typeof import("../../convex/adapters/line")>(), createLine: () => line,
}));

setupRoutingTestClock();
/** Ten in the morning in Bangkok. */
const MORNING = Date.UTC(2026, 10, 20, 3);
/** Monday 23 November 2026. */
const MONDAY = Date.parse("2026-11-23T00:00:00+07:00");
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const words = { titleTh: "ปิดปรับปรุงระบบ", titleEn: "Planned work", textTh: "ระบบจะหยุดสิบนาที", textEn: "The system stops for ten minutes." };

/** What the file store was asked to keep. */
const files = new Set<string>();

beforeEach(() => {
  vi.resetAllMocks();
  files.clear();
  for (const [name, value] of Object.entries(MEDIA_ENV)) vi.stubEnv(name, value);
  vi.stubEnv("LINE_SECRETS_KEY", Buffer.alloc(32, 1).toString("base64"));
  vi.stubEnv("LINE_TALK_ENABLED", "true");
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (init.method === "PUT") files.add(new URL(url).pathname);
    return new Response(null, { status: 204 });
  });
  line.pushMessages.mockResolvedValue("accepted");
  line.count.mockResolvedValue({ count: 4 });
  line.quota.mockResolvedValue({ limit: 300, used: 0 });
});

async function setup() {
  const f = await routingFixture(), { t, projectId } = f;
  vi.setSystemTime(MORNING);
  const wait = async (ms = 5) => {
    await vi.advanceTimersByTimeAsync(ms);
    await t.finishInProgressScheduledFunctions();
  };
  /** The time to take it back passes, and what was queued then goes. */
  const goes = async () => {
    await wait(10_010);
    await wait();
    await wait();
  };
  let sequence = 0;
  const send = (extra: object = {}) => t.action(api.line_notices.send, {
    token: TOKEN.owner, projectId, kind: "planned", ...words, app: true, chats: [], morning: false, requestId: `news-${++sequence}`, ...extra,
  } as never);
  const mine = (token = TOKEN.customer) => t.query(api.news.mine, { token, projectId });
  const join = (username: string) => t.mutation(fixtures.customer, { username, projectIds: [projectId] });
  const group = async () => {
    const [secretCipher, tokenCipher] = await Promise.all([sealLineSecret("synthetic-line-channel-secret"), sealLineSecret("synthetic-line-access-token")]);
    const joinedAt = MORNING - HOUR;
    const chatId = await t.run(async ({ db }) => {
      const botId = await db.insert("lineBots", {
        projectId, name: "Help", lineUserId: "Ubot", basicId: "@help", displayName: "Help", locale: "en", state: "active", webhookSlug: "news",
        signatureFailures: 0, secretCipher, tokenCipher, secretHint: "cret", tokenHint: "oken", allowDirectChats: false, createdAt: joinedAt, updatedAt: joinedAt,
      });
      return await db.insert("lineChats", { projectId, botId, lineChatId: "Cgroup", name: "Baan Suan", kind: "group", state: "active", notify: "own",
        allowCreate: true, joinedAt, lastEventAt: joinedAt });
    });
    return [{ chatId, joinedAt }];
  };
  const pushed = () => line.pushMessages.mock.calls.map(([, messages]) => messages as LineMessage[]);
  const open = (url: string) => t.query(internal.chat_pictures.mayOpen, { name: /([0-9a-f]{32})\.jpg$/.exec(url)![1] });
  return { ...f, wait, goes, send, mine, join, group, pushed, open };
}

const image = async () => new Uint8Array(await sharp({ create: { width: 80, height: 60, channels: 3, background: "#1457ad" } }).jpeg().toBuffer()).buffer;

test("news for the app alone needs no LINE, shows after the time to take it back, and leaves once read", async () => {
  vi.stubEnv("LINE_TALK_ENABLED", "false");
  const f = await setup();
  const noticeId = await f.send({ startsOn: MONDAY });
  await f.wait(5_000);
  expect(await f.mine()).toEqual([]);
  await f.goes();
  expect(await f.mine()).toMatchObject([{ noticeId, fresh: true, startsOn: MONDAY, title: { th: words.titleTh, en: words.titleEn },
    text: { th: words.textTh, en: words.textEn } }]);
  expect(line.pushMessages).not.toHaveBeenCalled();
  await f.t.mutation(api.news.seen, { token: TOKEN.customer, noticeId });
  await f.t.mutation(api.news.seen, { token: TOKEN.customer, noticeId });
  expect(await f.mine()).toMatchObject([{ noticeId, fresh: false }]);
  expect(await f.t.run(({ db }) => db.query("newsSeen").collect())).toHaveLength(1);
});

test("news in the app is written in both languages with a title", async () => {
  const f = await setup();
  await expect(f.send({ titleEn: " " })).rejects.toThrow("LINE_NOTICE_NEEDS_TITLE");
  await expect(f.send({ textTh: "" })).rejects.toThrow("LINE_NOTICE_NEEDS_THAI");
  await expect(f.send({ app: false })).rejects.toThrow("LINE_NOTICE_NO_GROUPS");
  await expect(f.send({ audience: [] })).rejects.toThrow("LINE_NOTICE_NO_CUSTOMERS");
  await expect(f.send({ token: TOKEN.customer })).rejects.toThrow();
});

test("a chosen customer means its people as they are when they read", async () => {
  const f = await setup();
  const business = async (name: string, projectId = f.projectId) =>
    (await f.t.mutation(api.businesses.create, { token: TOKEN.owner, projectId, name })).businessId;
  const clinic = await business("Baan Suan Clinic"), dental = await business("Rim Nam Dental"), empty = await business("Café Nine");
  const put = (customerId: Id<"customers">, businessId: Id<"businesses">) => f.t.run(({ db }) => db.patch(customerId, { businessId }));
  const nok = await f.join("nok-baan-suan"), som = await f.join("som-rim-nam");
  await put(nok.customerId, clinic);
  await put(som.customerId, dental);
  const chosen = await f.send({ audience: [clinic], image: await image() });
  await f.send({ audience: [empty] });
  await f.goes();

  const [theirs] = await f.mine(nok.session);
  expect([theirs.noticeId, theirs.fresh, !!theirs.picture]).toEqual([chosen, true, true]);
  // Another customer gets nothing: no list, so no top line and no picture address, and the id does no more than an unknown one.
  expect(await f.mine(som.session)).toEqual([]);
  const gone = await f.t.run(async ({ db }) => {
    const { _id, _creationTime, ...row } = (await db.get(chosen))!;
    const copy = await db.insert("lineNotices", { ...row, requestId: "gone" });
    await db.delete(copy);
    return copy;
  });
  for (const noticeId of [chosen, gone]) expect(await f.t.mutation(api.news.seen, { token: som.session, noticeId })).toBeNull();
  expect(await f.t.run(({ db }) => db.query("newsSeen").collect())).toEqual([]);

  // Somebody who joins the customer later reads it.
  const ploy = await f.join("ploy-baan-suan");
  await put(ploy.customerId, clinic);
  expect((await f.mine(ploy.session)).map(item => item.noticeId)).toEqual([chosen]);
  // Somebody who moves away no longer does, and reads what was for the new one.
  const forDental = await f.send({ audience: [dental] });
  await f.goes();
  await put(nok.customerId, dental);
  expect((await f.mine(nok.session)).map(item => item.noticeId)).toEqual([forDental]);

  // A customer of another Project cannot be chosen.
  const elsewhere = await business("Rim Nam Cafe", await f.t.run(({ db }) => db.insert("projects", { key: "APP", name: "APP", createdAt: MORNING, updatedAt: MORNING })));
  await expect(f.send({ audience: [elsewhere] })).rejects.toThrow("LINE_NOTICE_CUSTOMERS_CHANGED");
});

test("news saved with chosen people stays theirs", async () => {
  const f = await setup();
  const som = await f.join("som-baan-suan");
  const noticeId = await f.send();
  await f.goes();
  await f.t.run(({ db }) => db.patch(noticeId, { audience: [som.customerId] }));
  expect((await f.mine(som.session)).map(item => item.noticeId)).toEqual([noticeId]);
  expect(await f.mine()).toEqual([]);
});

test("somebody who joins later is only interrupted by news whose day is still to come", async () => {
  const f = await setup();
  const everybody = await f.send();
  await f.goes();
  await f.wait(DAY);
  const ahead = await f.send({ startsOn: MONDAY + 7 * DAY });
  await f.goes();
  await f.wait(HOUR);
  const later = await f.join("nok-rim-nam");
  expect((await f.mine(later.session)).map(item => [item.noticeId, item.fresh])).toEqual([[ahead, true], [everybody, false]]);
});

test("taken back, it leaves the app and its picture closes", async () => {
  const f = await setup();
  const noticeId = await f.send({ image: await image() });
  await f.goes();
  const [{ picture }] = await f.mine();
  expect(picture).toMatchObject({ width: 80, height: 60 });
  expect(await f.open(picture!.url)).toBe(true);
  expect(files.size).toBe(1);
  await f.t.mutation(api.line_notices.takeBack, { token: TOKEN.owner, noticeId });
  expect(await f.mine()).toEqual([]);
  expect(await f.open(picture!.url)).toBe(false);
});

test("undo leaves no news and no picture", async () => {
  const f = await setup();
  const noticeId = await f.send({ image: await image() });
  await f.t.mutation(api.line_notices.undo, { token: TOKEN.owner, noticeId });
  await f.goes();
  expect(await f.mine()).toEqual([]);
  expect(await f.t.run(async ({ db }) => (await db.query("chatPictures").collect()).map(copy => copy.state))).toEqual(["gone"]);
});

test("a group alone reads title, day, words and picture, and the app shows nothing", async () => {
  const f = await setup();
  const chats = await f.group();
  await f.send({ app: false, chats, startsOn: MONDAY, image: await image() });
  await f.goes();
  const [[text, picture]] = f.pushed();
  expect(text).toEqual({ type: "text", text: "Planned work\nFrom Monday 23 November\n\nThe system stops for ten minutes." });
  expect(picture.type).toBe("flex");
  expect(JSON.stringify(picture)).toMatch(/files\.fixture\.invalid\/v1\/chat-picture\/[0-9a-f]{32}\.jpg/);
  expect(await f.mine()).toEqual([]);
});

test("without a title, day or picture the group gets the words alone, as before", async () => {
  const f = await setup();
  await f.send({ app: false, chats: await f.group(), titleTh: undefined, titleEn: undefined, textTh: undefined });
  await f.goes();
  expect(f.pushed()).toEqual([[{ type: "text", text: words.textEn }]]);
});

test("at night the app waits with the groups until 8:00", async () => {
  const f = await setup();
  const chats = await f.group();
  // 22:00 in Bangkok.
  vi.setSystemTime(MORNING + 12 * HOUR);
  await f.send({ chats, morning: true });
  await f.goes();
  await f.wait(9 * HOUR);
  expect(line.pushMessages).not.toHaveBeenCalled();
  expect(await f.mine()).toEqual([]);
  await f.wait(HOUR);
  await f.goes();
  expect(line.pushMessages).toHaveBeenCalledTimes(1);
  expect(await f.mine()).toHaveLength(1);
});

test("app news at night has no night to wait out", async () => {
  const f = await setup();
  vi.setSystemTime(MORNING + 12 * HOUR);
  await f.send({ morning: true });
  await f.goes();
  expect(await f.mine()).toHaveLength(1);
});

test("a problem that only the app has can be ended there", async () => {
  const f = await setup();
  const noticeId = await f.send({ kind: "problem" });
  await f.goes();
  await f.t.action(api.line_notices.end, { token: TOKEN.owner, projectId: f.projectId, noticeId, chats: [], morning: false, textTh: "ใช้ได้แล้ว", textEn: "It works again." });
  await f.goes();
  expect((await f.mine())[0].ended).toEqual({ th: "ใช้ได้แล้ว", en: "It works again." });
});

test("the app keeps news for 90 days, then its words and picture go", async () => {
  const f = await setup();
  await f.send({ image: await image() });
  await f.goes();
  const expire = () => f.t.mutation(internal.line_news.expire, {});
  vi.setSystemTime(Date.now() + 45 * DAY);
  await expire();
  expect(await f.mine()).toMatchObject([{ title: { en: words.titleEn } }]);
  vi.setSystemTime(Date.now() + 46 * DAY);
  expect(await f.mine()).toEqual([]);
  await expire();
  expect(await f.t.run(async ({ db }) => (await db.query("lineNotices").collect())[0])).not.toHaveProperty("titleEn");
  expect(await f.t.run(async ({ db }) => (await db.query("chatPictures").collect()).map(copy => copy.state))).toEqual(["gone"]);
});

const worksAgain = { textTh: "ใช้ได้แล้ว", textEn: "It works again." };

test("news the app keeps is no newer for it: no Try again comes back, and the page keeps its date", async () => {
  const f = await setup();
  line.pushMessages.mockResolvedValue("rejected");
  const noticeId = await f.send({ chats: await f.group() });
  await f.goes();
  const row = async () => (await f.t.query(api.line_notices.list, { token: TOKEN.owner, projectId: f.projectId })).notices[0];
  const sent = (await row()).sentAt;
  expect((await row()).chats[0]).toMatchObject({ state: "failed", retry: true });
  vi.setSystemTime(Date.now() + 31 * DAY);
  await f.t.mutation(internal.line_news.expire, {});
  expect(await row()).toMatchObject({ noticeId, sentAt: sent, title: words.titleTh, chats: [{ retry: false }] });
  line.pushMessages.mockClear();
  await expect(f.t.action(api.line_notices.retry, { token: TOKEN.owner, projectId: f.projectId, rowId: (await row()).chats[0].rowId }))
    .rejects.toThrow("LINE_NOTICE_NO_RETRY");
  expect(line.pushMessages).not.toHaveBeenCalled();
});

test("taken back, its words go when a group's would", async () => {
  const f = await setup();
  const noticeId = await f.send();
  await f.goes();
  await f.t.mutation(api.line_notices.takeBack, { token: TOKEN.owner, noticeId });
  vi.setSystemTime(Date.now() + 31 * DAY);
  await f.t.mutation(internal.line_news.expire, {});
  expect(await f.t.run(({ db }) => db.get(noticeId))).not.toHaveProperty("titleEn");
});

test("the app alone cannot be told it works again while a group had the news or still gets it", async () => {
  const f = await setup();
  const chats = await f.group();
  // LINE is slow: the group's news still waits to go.
  line.pushMessages.mockResolvedValue("unknown");
  const noticeId = await f.send({ kind: "problem", chats });
  await f.goes();
  const end = (to: typeof chats) => f.t.action(api.line_notices.end, { token: TOKEN.owner, projectId: f.projectId, noticeId, chats: to, morning: false, ...worksAgain });
  await expect(end([])).rejects.toThrow("LINE_NOTICE_GROUPS_FIRST");
  expect((await f.mine())[0]).not.toHaveProperty("ended");
  await end(chats);
  await f.goes();
  expect((await f.mine())[0].ended).toBeDefined();
});

test("with the month used up, the app still shows that it works again", async () => {
  const f = await setup();
  const chats = await f.group();
  const noticeId = await f.send({ kind: "problem", chats });
  await f.goes();
  line.quota.mockResolvedValue({ limit: 300, used: 300 });
  line.pushMessages.mockClear();
  await f.t.action(api.line_notices.end, { token: TOKEN.owner, projectId: f.projectId, noticeId, chats, morning: false, ...worksAgain });
  await f.goes();
  expect((await f.mine())[0].ended).toEqual({ th: worksAgain.textTh, en: worksAgain.textEn });
  expect(line.pushMessages).not.toHaveBeenCalled();
  // The group was told nothing, so staff can still tell it.
  const [row] = (await f.t.query(api.line_notices.list, { token: TOKEN.owner, projectId: f.projectId })).notices;
  expect(row).toMatchObject({ canEnd: true, chats: [{ endState: "limit", retry: true }] });
});

test("an ending for the app alone can be taken back for ten seconds", async () => {
  const f = await setup();
  const noticeId = await f.send({ kind: "problem" });
  await f.goes();
  const end = () => f.t.action(api.line_notices.end, { token: TOKEN.owner, projectId: f.projectId, noticeId, chats: [], morning: false, ...worksAgain });
  await end();
  await f.wait(5_000);
  expect((await f.mine())[0]).not.toHaveProperty("ended");
  await f.t.mutation(api.line_notices.undo, { token: TOKEN.owner, noticeId });
  await f.goes();
  expect((await f.mine())[0]).not.toHaveProperty("ended");
  await end();
  await f.goes();
  expect((await f.mine())[0].ended).toBeDefined();
  await expect(end()).rejects.toThrow("LINE_NOTICE_ENDED");
});

test("news for others and news taken back do not push a person's older news off the list", async () => {
  const f = await setup();
  const mineStill = await f.send();
  await f.goes();
  const other = await f.join("som-baan-suan");
  await f.t.run(async ({ db }) => {
    const { _id, _creationTime, ...row } = (await db.get(mineStill))!;
    for (let index = 0; index < 60; index++) await db.insert("lineNotices", { ...row, requestId: `other-${index}`, appAt: row.appAt! + index + 1,
      ...(index % 2 ? { audience: [other.customerId] } : { takenBackAt: row.appAt! + 100 }) });
  });
  vi.setSystemTime(Date.now() + HOUR);
  expect((await f.mine()).map(item => item.noticeId)).toEqual([mineStill]);
});
