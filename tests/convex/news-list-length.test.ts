import { expect, test } from "vitest";
import { api } from "../../convex/_generated/api";
import { limitedFixture } from "./long-tickets-fixture";

test("news that the app still shows stays listed for staff, so that it can be taken back", async () => {
  const { t, fah, projectId } = await limitedFixture(), now = Date.now(), day = 24 * 60 * 60_000;
  const add = (index: number, extra: { appAt?: number; takenBackAt?: number }) => t.run(({ db }) => db.insert("lineNotices", {
    projectId, kind: "problem", textTh: "ข่าว", textEn: `news ${index}`, staffId: fah.staffId, createdAt: now, requestId: `news-${index}`, app: true, ...extra,
  }));
  const shown = await add(0, { appAt: now - 80 * day }), takenBack = await add(1, { appAt: now - day, takenBackAt: now }), tooOld = await add(2, { appAt: now - 100 * day });
  for (let index = 3; index < 11; index++) await add(index, { appAt: now });

  const { notices } = await t.query(api.line_notices.list, { token: fah.session, projectId });

  const ids = notices.map(notice => notice.noticeId);
  expect(ids).toHaveLength(9);
  expect(ids.at(-1)).toBe(shown);
  expect(ids).not.toContain(takenBack);
  expect(ids).not.toContain(tooOld);
});

/** News in the app and in each of these groups, oldest first. */
async function groupNews(groups: number, news: { app?: false; kind?: "planned"; nextAt?: number }[]) {
  const { t, fah, projectId } = await limitedFixture(), now = Date.now();
  const chats = await t.run(async ({ db }) => {
    const botId = await db.insert("lineBots", { projectId, name: "Shop bot", locale: "th", lineUserId: "Ubot", basicId: "@bot", displayName: "Shop bot", webhookSlug: "slug", secretCipher: "x", tokenCipher: "x",
      secretHint: "x", tokenHint: "x", state: "active", allowDirectChats: false, signatureFailures: 0, createdAt: now, updatedAt: now });
    return await Promise.all(Array.from({ length: groups }, (_, index) => db.insert("lineChats", { botId, projectId, kind: "group", lineChatId: `C${index}`,
      state: "active", notify: "all", allowCreate: false, joinedAt: now, lastEventAt: now })));
  });
  const ids = [];
  for (const [index, { app, kind = "problem", nextAt }] of news.entries()) ids.push(await t.run(async ({ db }) => {
    const at = now - 60_000 + index;
    const noticeId = await db.insert("lineNotices", { projectId, kind, textTh: "ข่าว", staffId: fah.staffId, createdAt: at, wordsAt: at, requestId: `group-news-${index}`,
      ...(app === false ? {} : { app: true, appAt: at }), ...(nextAt === undefined ? {} : { nextAt }) });
    for (const chatId of chats) await db.insert("lineNoticeChats", { noticeId, chatId, joinedAt: now, people: 3, state: "sent" });
    return noticeId;
  }));
  return { ids, list: () => t.query(api.line_notices.list, { token: fah.session, projectId }) };
}

test("the list opens with much news in the app for many groups", async () => {
  const { list } = await groupNews(200, Array.from({ length: 58 }, () => ({})));
  const { notices } = await list();
  expect(notices).toHaveLength(50);
  expect(notices.every(notice => notice.chats.length === 200)).toBe(true);
});

test("older news counts as followed when what followed it is not listed itself", async () => {
  const { ids, list } = await groupNews(1, [{ nextAt: 1 }, { app: false }, ...Array.from({ length: 8 }, () => ({ kind: "planned" as const, app: false as const }))]);
  const { notices } = await list();
  expect(notices.map(notice => notice.noticeId)).toEqual([...ids.slice(2).reverse(), ids[0]]);
  expect(notices.at(-1)).toMatchObject({ followed: true });
});
