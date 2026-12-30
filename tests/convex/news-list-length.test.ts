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
