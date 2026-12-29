// Ready answers in the customer's app: what fits a new issue, which page somebody may see, and what is counted.
import { beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { fixtures } from "./identity-harness";
import { NOW, routingFixture, setupRoutingTestClock, TOKEN } from "./ticket-routing-fixture";

setupRoutingTestClock();
beforeEach(() => {
  vi.stubEnv("TICKET_APP_ORIGINS", "https://app.example");
  vi.stubEnv("CONVEX_SITE_URL", "https://site.example");
  vi.stubEnv("PAGE_FILES_URL", "https://pages.example");
  vi.stubEnv("PAGE_FILES_SECRET", "synthetic-page-files-secret-of-enough-length");
});

const PAPER = { question: "How do I change the paper roll?", answer: "Open the lid and drop a new roll in.", steps: ["Lift the lid"] };
const PAPER_TH = { question: "เปลี่ยนกระดาษยังไง", answer: "เปิดฝาแล้วใส่ม้วนใหม่", steps: [] as string[] };

async function setup() {
  const f = await routingFixture(), { t, projectId } = f;
  // A second person of the same Project, who owns none of its Tickets.
  const other = (await t.mutation(fixtures.customer, { username: "otherperson", projectIds: [projectId] })).session;
  const outsider = (await t.mutation(fixtures.customer, { username: "outsider", projectIds: [] })).session;
  const staff = { token: TOKEN.owner };
  const save = async (words: { en?: typeof PAPER; th?: typeof PAPER_TH; pageId?: Id<"ticketPages"> } = { en: PAPER, th: PAPER_TH }, inApp = true) => {
    const { id } = await t.mutation(api.line_ready.save, { ...staff, projectId, ...words });
    if (inApp) await t.mutation(api.line_ready.setInApp, { ...staff, id, inApp: true });
    return id;
  };
  const ticket = () => f.create("Printer", TOKEN.customer);
  const page = (ticketId: Id<"tickets">, fields: object = {}) => t.run(async ({ db }) => db.insert("ticketPages", {
    ticketId, projectId, requestId: "page", actorRole: "staff", sessionId: (await db.query("sessionAdmissions").first())!._id,
    audience: "customer", template: "guide", title: "Change the paper roll", folder: `pages/${"a".repeat(32)}/0123456789abcdef`, inputDigest: "digest", entryPath: "index.html",
    manifest: [], files: [], totalBytes: 1, state: "published", expiresAt: NOW * 2, publishedAt: NOW, createdAt: NOW, updatedAt: NOW, ...fields,
  }));
  const fitting = async (text: string, token = TOKEN.customer) => (await t.query(api.guides.fitting, { token, projectId, text })).map(item => item.id);
  const read = (id: string, token = TOKEN.customer) => t.query(api.guides.read, { token, id });
  const open = (id: string, token = TOKEN.customer) => t.mutation(api.guides.openPage, { token, id });
  const view = (url: string) => t.query(internal.pages.view, { key: new URL(url).pathname.split("/")[2].split(".")[0] });
  const list = async () => (await t.query(api.line_ready.list, { ...staff, projectId }));
  return { ...f, other, outsider, staff, save, ticket, page, fitting, read, open, view, list };
}

test("an answer is shown in the app only once it is switched on for it, also where no LINE bot serves the Project", async () => {
  const f = await setup();
  const id = await f.save(undefined, false);
  expect(await f.list()).toMatchObject({ line: false, answers: [{ inApp: false, appOpened: 0, appHelped: 0 }] });
  expect(await f.fitting(PAPER.question)).toEqual([]);
  expect(await f.read(id)).toBeNull();
  expect(await f.t.query(api.guides.list, { token: TOKEN.customer, projectId: f.projectId })).toEqual([]);
  await f.t.mutation(api.line_ready.setInApp, { ...f.staff, id, inApp: true });
  expect(await f.fitting("the paper roll is finished")).toEqual([id]);
  expect(await f.fitting("กระดาษหมดครับ จะเปลี่ยนยังไง")).toEqual([id]);
  expect(await f.t.query(api.guides.list, { token: TOKEN.customer, projectId: f.projectId })).toMatchObject([{ id, en: PAPER }]);
  await expect(f.t.mutation(api.line_ready.setInApp, { token: TOKEN.customer, id, inApp: false })).rejects.toThrow();
});

test("a weak match shows nothing, and at most two answers show", async () => {
  const f = await setup();
  await f.save();
  expect(await f.fitting("the printer is broken")).toEqual([]);
  expect(await f.fitting("the paper is wet")).toEqual([]);
  expect(await f.fitting("เครื่องพิมพ์ไม่ทำงาน")).toEqual([]);
  await f.save({ en: { ...PAPER, question: "Which paper roll fits?" } });
  await f.save({ en: { ...PAPER, question: "Where to store a paper roll?" } });
  expect(await f.fitting("paper roll")).toHaveLength(2);
});

test("an answer that is changed or switched off while somebody reads it shows as it is now", async () => {
  const f = await setup();
  const id = await f.save();
  await f.t.mutation(api.line_ready.save, { ...f.staff, projectId: f.projectId, id, en: { ...PAPER, answer: "New words." } });
  expect(await f.read(id)).toMatchObject({ en: { answer: "New words." } });
  await f.t.mutation(api.line_ready.setInApp, { ...f.staff, id, inApp: false });
  expect(await f.read(id)).toBeNull();
  await f.t.mutation(api.line_ready.setInApp, { ...f.staff, id, inApp: true });
  await f.t.mutation(api.line_ready.remove, { ...f.staff, id });
  expect(await f.read(id)).toBeNull();
  expect(await f.fitting(PAPER.question)).toEqual([]);
});

test("only people of the Project read its answers", async () => {
  const f = await setup();
  const id = await f.save();
  expect(await f.fitting(PAPER.question, f.outsider)).toEqual([]);
  expect(await f.read(id, f.outsider)).toBeNull();
  expect(await f.open(id, f.outsider)).toBeNull();
  expect(await f.t.query(api.guides.list, { token: f.outsider, projectId: f.projectId })).toEqual([]);
});

describe("the page of an answer", () => {
  test("a page of a Ticket is for those who may read the Ticket", async () => {
    const f = await setup();
    const ticketId = await f.ticket(), pageId = await f.page(ticketId);
    const id = await f.save({ en: PAPER, pageId });
    expect(await f.read(id)).toMatchObject({ page: { id: pageId } });
    const opened = (await f.open(id))!;
    expect(await f.view(opened.url)).toMatchObject({ frames: ["https://app.example"] });
    // Another person reads the words, and nothing of the page.
    expect(await f.read(id, f.other)).toMatchObject({ en: PAPER });
    expect((await f.read(id, f.other))!.page).toBeUndefined();
    expect(await f.open(id, f.other)).toBeNull();
  });

  test("a page anyone with the link may open is for everybody, until it is shared that way no more", async () => {
    const f = await setup();
    const ticketId = await f.ticket(), pageId = await f.page(ticketId, { audience: undefined, shareKey: "k".repeat(32) });
    const id = await f.save({ en: PAPER, pageId });
    const opened = (await f.open(id, f.other))!;
    expect(await f.view(opened.url)).toMatchObject({ frames: ["https://app.example"] });
    await f.t.run(({ db }) => db.patch(pageId, { audience: "staff", shareKey: undefined }));
    expect(await f.view(opened.url)).toBeNull();
    expect((await f.read(id, f.other))!.page).toBeUndefined();
    expect(await f.open(id, f.other)).toBeNull();
  });

  test("an address given while the page was shared by link stays ended when it is shared that way again", async () => {
    const f = await setup();
    const ticketId = await f.ticket(), pageId = await f.page(ticketId, { audience: undefined, shareKey: "k".repeat(32) });
    const id = await f.save({ en: PAPER, pageId });
    const opened = (await f.open(id, f.other))!;
    for (const [at, audience] of (["staff", "link"] as const).entries()) {
      await f.t.mutation(api.pages.sharePage, { ...f.staff, id: ticketId, pageId, audience, requestId: `share-again-${at}` });
    }
    expect(await f.view(opened.url)).toBeNull();
    expect(await f.view((await f.open(id, f.other))!.url)).not.toBeNull();
  });

  test.each([
    ["taken back", { audience: "staff" }], ["removed", { state: "revoked" }], ["priced", { priced: true }],
  ])("a page that was %s is left out", async (_why, change) => {
    const f = await setup();
    const pageId = await f.page(await f.ticket());
    const id = await f.save({ en: PAPER, pageId });
    await f.t.run(({ db }) => db.patch(pageId, change as never));
    expect((await f.read(id))!.page).toBeUndefined();
    expect(await f.open(id)).toBeNull();
  });

  test.each([
    ["restricted", { routingClassification: { restricted: true, reviewed: true } }], ["archived", { lifecycle: "archived" }],
  ])("the page of a %s Ticket is left out", async (_why, change) => {
    const f = await setup();
    const ticketId = await f.ticket();
    const id = await f.save({ en: PAPER, pageId: await f.page(ticketId) });
    await f.t.run(({ db }) => db.patch(ticketId, change as never));
    expect((await f.read(id))!.page).toBeUndefined();
    expect(await f.open(id)).toBeNull();
  });
});

test("openings and helps are counted on the answer, and no typed words are saved", async () => {
  const f = await setup();
  const id = await f.save();
  const rows = () => f.t.run(async ({ db }) => JSON.stringify([
    await db.query("lineAnswers").collect(), await db.query("guideMisses").collect(), await db.query("tickets").collect(),
  ]));
  const before = await rows();
  await f.fitting("zebra paper roll");
  expect(await rows()).toBe(before);
  const count = (what: "opened" | "helped", token = TOKEN.customer) => f.t.mutation(api.guides.count, { token, id, what });
  for (let tap = 0; tap < 5; tap++) await count("opened");
  await count("opened", f.other);
  await count("helped");
  await count("helped", f.outsider);
  expect((await f.list()).answers).toMatchObject([{ appOpened: 2, appHelped: 1 }]);
  // The next day the same person counts again, and yesterday's rows go.
  vi.setSystemTime(NOW + 24 * 60 * 60_000);
  await count("opened");
  expect((await f.list()).answers).toMatchObject([{ appOpened: 3 }]);
  await f.t.mutation(internal.line_news.expire, {});
  expect(await f.t.run(({ db }) => db.query("guideOpens").collect())).toHaveLength(1);
});

test("words searched in vain show once two people searched them, without who", async () => {
  const f = await setup();
  await f.save();
  const miss = (text: string, token = TOKEN.customer) => f.t.mutation(api.guides.missed, { token, projectId: f.projectId, text });
  await miss("drawer stuck 0812345678");
  await miss("drawer");
  expect((await f.list()).misses).toEqual([]);
  await miss("Drawer", f.other);
  await miss("drawer", f.outsider);
  expect((await f.list()).misses).toEqual([{ word: "drawer", count: 3 }]);
  const stored = await f.t.run(({ db }) => db.query("guideMisses").collect());
  expect(stored.map(row => row.word).sort()).toEqual(["drawer", "stuck"]);
  expect(stored.find(row => row.shared)).not.toHaveProperty("first");
  // Something an answer covers is not a miss.
  await miss("paper roll", f.other);
  expect(await f.t.run(({ db }) => db.query("guideMisses").collect())).toHaveLength(2);
});

test("Thai searches are counted by the word, and numbers in Thai digits are not kept", async () => {
  const f = await setup();
  const miss = (text: string, token: string) => f.t.mutation(api.guides.missed, { token, projectId: f.projectId, text });
  await miss("ลิ้นชักเก็บเงินเปิดไม่ออก ๐๘๑๒๓๔๕๖๗๘", TOKEN.customer);
  await miss("เปิดลิ้นชักยังไง", f.other);
  const words = (await f.list()).misses.map(item => item.word).sort();
  expect(words).toContain("ลิ้น");
  expect(words).toContain("ชัก");
  const stored = JSON.stringify(await f.t.run(({ db }) => db.query("guideMisses").collect()));
  expect(stored).not.toContain("๐๘๑");
  expect(stored).not.toContain("ลิ้นชักเก็บ");
});
