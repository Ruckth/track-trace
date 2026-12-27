// LINE's name and picture of a chat are kept for a day at most (docs/line-bots.md).
import { createHmac } from "node:crypto";
import { beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import { sealLineSecret } from "../../convex/line_crypto";
import { fixtures } from "./identity-harness";
import { HOUR, MINUTE, MORNING } from "./line-talk-fixture";
import { routingFixture, setupRoutingTestClock, TOKEN } from "./ticket-routing-fixture";

const fake = vi.hoisted(() => ({ groupSummary: vi.fn(), profile: vi.fn(), count: vi.fn(), reply: vi.fn(), quota: vi.fn() }));
vi.mock("../../convex/adapters/line", async original => ({
  ...await original<typeof import("../../convex/adapters/line")>(), createLine: () => fake,
}));

setupRoutingTestClock();
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("LINE_SECRETS_KEY", Buffer.alloc(32, 1).toString("base64"));
  vi.stubEnv("CONVEX_SITE_URL", "https://site.example");
  fake.groupSummary.mockResolvedValue({ groupName: "Till crew", pictureUrl: "https://pictures.example/a" });
  fake.profile.mockResolvedValue({ displayName: "Som", pictureUrl: "https://pictures.example/b" });
  fake.count.mockResolvedValue({ count: 5 });
  fake.reply.mockResolvedValue({});
  fake.quota.mockResolvedValue({ limit: 300, used: 12 });
});

const secret = "synthetic-line-channel-secret";
async function setup() {
  const f = await routingFixture(), { t, projectId } = f;
  const [secretCipher, tokenCipher] = await Promise.all([sealLineSecret(secret), sealLineSecret("synthetic-token")]);
  vi.setSystemTime(MORNING);
  const botId = await t.run(({ db }) => db.insert("lineBots", {
    projectId, name: "POS Help", lineUserId: "Ubot", basicId: "@pos", displayName: "POS Help", locale: "en", state: "active", webhookSlug: "fixture",
    signatureFailures: 0, secretCipher, tokenCipher, secretHint: "cret", tokenHint: "oken", allowDirectChats: false, createdAt: MORNING, updatedAt: MORNING,
  }));
  let sequence = 0;
  const wait = async (ms = 5) => {
    await vi.advanceTimersByTimeAsync(ms);
    await t.finishInProgressScheduledFunctions();
  };
  const join = async (lineChatId = "Cgroup", type = "join") => {
    const source = lineChatId.startsWith("U") ? { type: "user", userId: lineChatId } : { type: "group", groupId: lineChatId };
    const body = JSON.stringify({ destination: "Ubot", events: [{ type, timestamp: Date.now(), webhookEventId: `event-${++sequence}`, replyToken: "reply", mode: "active", source }] });
    const response = await t.fetch("/line/webhook/fixture", { method: "POST", body, headers: { "x-line-signature": createHmac("sha256", secret).update(body).digest("base64") } });
    expect(response.status).toBe(200);
    await wait();
    await wait();
  };
  const chats = () => t.query(api.line.listChats, { token: TOKEN.owner, botId });
  const only = async () => (await chats())[0];
  const approve = async (displayNameOverride?: string) => {
    const { _id: chatId, joinedAt } = await only();
    await t.mutation(api.line.updateChat, { token: TOKEN.owner, chatId, joinedAt, approve: true, displayNameOverride, notify: "own", allowCreate: true });
  };
  const forget = async () => { await t.mutation(internal.line_news.expire, {}); await wait(); };
  const later = async (ms: number) => { vi.setSystemTime(Date.now() + ms); await forget(); };
  const open = () => t.action(api.line.readNames, { token: TOKEN.owner, projectId });
  return { ...f, botId, wait, join, chats, only, approve, forget, later, open };
}

test("LINE's name and picture are erased within a day, and our own name stays", async () => {
  const f = await setup();
  await f.join("Cgroup");
  await f.join("Uperson", "follow");
  await f.join("Cother");
  const [named] = await f.chats();
  expect(named).toMatchObject({ name: "Till crew", pictureUrl: "https://pictures.example/a", lineReadAt: expect.any(Number) });
  await f.approve("Main shop");
  await f.later(22 * HOUR);
  expect((await f.chats()).map(chat => chat.name).sort()).toEqual(["Som", "Till crew", "Till crew"]);
  await f.later(HOUR);
  for (const chat of await f.chats()) {
    expect(chat.name).toBeUndefined();
    expect(chat.pictureUrl).toBeUndefined();
    expect(chat.lineReadAt).toBeNull();
    expect(chat.memberCount).toBe(chat.kind === "user" ? undefined : 5);
  }
  expect((await f.only()).displayNameOverride).toBe("Main shop");
});

test("a chat approved with LINE's name keeps it as ours, and one without any name is told apart", async () => {
  const f = await setup();
  await f.join();
  await f.approve("Till crew");
  await f.join("Cother");
  await f.later(25 * HOUR);
  const [kept, nameless] = await f.chats();
  expect(kept).toMatchObject({ displayNameOverride: "Till crew" });
  expect(nameless.displayNameOverride).toBeUndefined();
  await f.t.mutation(api.line.updateChat, { token: TOKEN.owner, chatId: nameless._id, joinedAt: nameless.joinedAt, approve: true, displayNameOverride: "", notify: "own", allowCreate: true });
  vi.stubEnv("LINE_TALK_ENABLED", "true");
  const listed = await f.t.action(api.line_notices.count, { token: TOKEN.owner, projectId: f.projectId });
  expect(listed.chats.map(chat => chat.name).sort()).toEqual(["LINE group · 20 Nov · 👤 5", "Till crew"]);
});

test("rows from before are erased on the first run, unless the bot joined within the day", async () => {
  const f = await setup();
  const row = { projectId: f.projectId, botId: f.botId, kind: "group" as const, state: "active" as const, notify: "own" as const, allowCreate: true,
    name: "From before", pictureUrl: "https://pictures.example/old", displayNameOverride: "Ours" };
  await f.t.run(async ({ db }) => {
    for (let index = 0; index < 150; index++) await db.insert("lineChats", { ...row, lineChatId: `Cold${index}`, joinedAt: MORNING - 30 * HOUR, lastEventAt: MORNING });
    await db.insert("lineChats", { ...row, lineChatId: "Cfresh", joinedAt: MORNING - HOUR, lastEventAt: MORNING });
    // What was saved when LINE did not answer. It is no name.
    await db.insert("lineChats", { ...row, name: "LINE group", lineChatId: "Cunread", joinedAt: MORNING - HOUR, lastEventAt: MORNING });
  });
  await f.forget();
  await f.wait();
  const chats = await f.chats();
  expect(chats.filter(chat => chat.name !== undefined).map(chat => [chat.lineChatId, chat.lineReadAt])).toEqual([["Cfresh", MORNING - HOUR]]);
  expect(chats.every(chat => chat.displayNameOverride === "Ours")).toBe(true);
  expect(chats.filter(chat => chat.lineReadAt === null)).toHaveLength(151);
  await f.later(23 * HOUR);
  expect((await f.chats()).some(chat => chat.name !== undefined || chat.pictureUrl !== undefined)).toBe(false);
});

test("an opened LINE page reads erased names again, once in a while, and LINE being down breaks nothing", async () => {
  const f = await setup();
  await f.join("Cgroup");
  await f.join("Uperson", "follow");
  await f.open();
  expect(fake.groupSummary).toHaveBeenCalledOnce();
  await f.later(24 * HOUR);
  fake.groupSummary.mockRejectedValue(new Error("LINE_API_REQUEST_FAILED"));
  fake.profile.mockRejectedValue(new Error("LINE_API_REQUEST_FAILED"));
  await f.open();
  expect((await f.chats()).map(chat => chat.name)).toEqual([undefined, undefined]);
  fake.groupSummary.mockClear().mockResolvedValue({ groupName: "Till crew, renamed" });
  fake.profile.mockClear().mockResolvedValue({ displayName: "Som" });
  vi.setSystemTime(Date.now() + 59 * MINUTE);
  await f.open();
  expect(fake.groupSummary).not.toHaveBeenCalled();
  vi.setSystemTime(Date.now() + MINUTE);
  await f.open();
  expect((await f.chats()).map(chat => chat.name)).toEqual(["Till crew, renamed", "Som"]);
  expect((await f.only()).pictureUrl).toBeUndefined();
  await f.later(23 * HOUR);
  expect((await f.chats()).map(chat => chat.name)).toEqual([undefined, undefined]);
});

test("nothing is asked for a chat with our name, one the bot left, or for somebody without access", async () => {
  const f = await setup();
  await f.join("Cgroup");
  await f.approve("Ours");
  await f.join("Cgone");
  await f.later(24 * HOUR);
  await f.join("Cgone", "leave");
  fake.groupSummary.mockClear();
  await f.open();
  const stranger = await f.t.mutation(fixtures.customer, { username: "stranger", projectIds: [f.projectId] });
  await expect(f.t.action(api.line.readNames, { token: stranger.session, projectId: f.projectId })).rejects.toThrow();
  expect(fake.groupSummary).not.toHaveBeenCalled();
});

test("a bot that joins again follows the same rule", async () => {
  const f = await setup();
  await f.join();
  const first = (await f.only()).lineReadAt as number;
  vi.setSystemTime(Date.now() + HOUR);
  fake.groupSummary.mockRejectedValue(new Error("LINE_API_REQUEST_FAILED"));
  await f.join("Cgroup", "leave");
  await f.join();
  // What is kept keeps the time it was read.
  expect(await f.only()).toMatchObject({ name: "Till crew", lineReadAt: first });
  await f.later(22 * HOUR);
  expect((await f.only()).name).toBeUndefined();
  await f.join("Cgroup", "leave");
  await f.join();
  expect((await f.only()).name).toBeUndefined();
  fake.groupSummary.mockResolvedValue({ groupName: "Back again" });
  vi.setSystemTime(Date.now() + MINUTE);
  await f.join("Cgroup", "leave");
  vi.setSystemTime(Date.now() + MINUTE);
  await f.join();
  expect(await f.only()).toMatchObject({ name: "Back again", lineReadAt: expect.any(Number) });
});

test("many names of the same age all go, also while retention is on hold", async () => {
  const f = await setup();
  vi.stubEnv("TICKET_RETENTION_HOLD", "case-1");
  await f.t.run(async ({ db }) => {
    for (let index = 0; index < 230; index++) await db.insert("lineChats", {
      projectId: f.projectId, botId: f.botId, kind: "group", state: "active", notify: "own", allowCreate: true, name: `Group ${index}`,
      lineChatId: `C${index}`, lineReadAt: MORNING, joinedAt: MORNING, lastEventAt: MORNING,
    });
  });
  await f.later(23 * HOUR);
  await f.wait();
  await f.wait();
  expect((await f.chats()).filter(chat => chat.name !== undefined)).toEqual([]);
});

test("a name given with an approval goes when the approval is undone or the chat is rejected", async () => {
  const f = await setup();
  await f.join();
  await f.approve("Till crew");
  const { _id: chatId, joinedAt, assistantRevision } = await f.only();
  await f.t.mutation(api.line.setChatState, { token: TOKEN.owner, chatId, joinedAt, state: "pending", undoing: assistantRevision });
  expect(await f.only()).toMatchObject({ state: "pending", name: "Till crew" });
  expect((await f.only()).displayNameOverride).toBeUndefined();
  await f.t.mutation(api.line.setChatState, { token: TOKEN.owner, chatId, joinedAt, state: "rejected" });
  await f.later(23 * HOUR);
  expect(JSON.stringify(await f.only())).not.toContain("Till crew");
});
