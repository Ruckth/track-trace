import { afterEach, expect, test, vi } from "vitest";
import { identityTest } from "./identity-harness";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { modules } from "./modules";

afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

async function fixture() {
  vi.stubEnv("LOCAL_FIXTURES_ENABLED", "true");
  vi.stubEnv("CONVEX_CLOUD_URL", "http://127.0.0.1:3212");
  const t = identityTest(modules);
  const seed = await t.mutation(internal.seed.install, {});
  const [staff, alice, bob] = seed.sessions;
  const scope = { projectId: seed.projects[0].id, lifecycle: "active" as const };
  const create = async (title: string, description = "", token = staff) =>
    (await t.mutation(api.tickets.createTextTicket, { token, projectKey: "POS", title, description, requestId: title })).ticket;
  const titles = async (search: string, token = staff) => (await t.query(api.tickets.searchTickets, { token, ...scope, search })).matches.map(row => row.title).sort();
  const version = (id: Id<"tickets">) => t.run(async ctx => (await ctx.db.get(id))!.version);
  return { t, staff, alice, bob, scope, create, titles, version };
}

test("app search finds Thai words inside sentences and only for those who may read the Ticket", async () => {
  const { create, titles, alice, bob } = await fixture();
  await create("เปิดลิ้นชักเก็บเงินไม่ได้", "", alice);
  await create("ลูกค้าจ่ายแล้วไม่ขึ้นใบเสร็จ");
  expect(await titles("ลิ้นชัก")).toEqual(["เปิดลิ้นชักเก็บเงินไม่ได้"]);
  expect(await titles("เงิน ชัก")).toEqual(["เปิดลิ้นชักเก็บเงินไม่ได้"]);
  expect(await titles("ลิ้นชัก", alice)).toEqual(["เปิดลิ้นชักเก็บเงินไม่ได้"]);
  expect(await titles("ลิ้นชัก", bob)).toEqual([]);
  expect(await titles("ใบเสร็จ", alice)).toEqual([]);
});

test("when no Ticket holds every word, the app shows the ones that hold the most, and only to those who may read them", async () => {
  const { t, staff, scope, create, titles, alice, bob } = await fixture();
  await create("Barcode scanner is broken", "", alice);
  await create("Scanner beeps twice", "", alice);
  await create("Drawer stuck", "", alice);
  expect(await titles("barcode scanner")).toEqual(["Barcode scanner is broken"]);
  expect(await titles("barcod scanner")).toEqual(["Barcode scanner is broken", "Scanner beeps twice"]);
  expect(await titles("barcode scanner zzz", alice)).toEqual(["Barcode scanner is broken"]);
  expect(await titles("barcode scanner zzz", bob)).toEqual([]);
  expect(await titles("zzz")).toEqual([]);
  const open = await t.query(api.tickets.searchTickets, { token: staff, ...scope, search: "barcode zzz", activeOnly: true });
  expect(open.matches.map(row => row.title)).toEqual(["Barcode scanner is broken"]);
});

test("closing lines are searched while they stand, through undo, reopen and edit", async () => {
  const { t, staff, scope, create, titles, version } = await fixture();
  const { _id: id } = await create("Till freezes");
  const status = async (status: "done" | "in_progress", closing?: { problem: string; changed: string; todo?: string }) =>
    t.mutation(api.tickets.updateTicketStatus, { token: staff, id, status, expectedVersion: await version(id), ...(closing ? { closing } : {}) });
  const found = () => titles("ม้วนกระดาษ");

  const closed = await status("done", { problem: "ม้วนกระดาษติด", changed: "Roller replaced" });
  expect(await found()).toEqual(["Till freezes"]);
  expect(await titles("roller")).toEqual(["Till freezes"]);
  await t.mutation(api.tickets.undoTicketStatus, { token: staff, eventId: closed.eventId!, expectedVersion: await version(id) });
  expect(await found()).toEqual([]);

  await status("done", { problem: "ม้วนกระดาษติด", changed: "Roller replaced" });
  const reopened = await status("in_progress");
  expect(await found()).toEqual([]);
  await t.mutation(api.tickets.undoTicketStatus, { token: staff, eventId: reopened.eventId!, expectedVersion: await version(id) });
  expect(await found()).toEqual(["Till freezes"]);

  await t.mutation(api.tickets.editTicket, { token: staff, id, title: "Printer jams", description: "", expectedVersion: await version(id) });
  expect(await found()).toEqual(["Printer jams"]);
  expect(await titles("freezes")).toEqual([]);
  expect((await t.query(api.tickets.searchTickets, { token: staff, ...scope, search: "ม้วน", activeOnly: true })).matches).toEqual([]);
});

test("find takes a reference, and counts the Thai and English words a Ticket holds", async () => {
  const { t, staff, create } = await fixture();
  const created = await create("หน้าจอค้าง", "ที่สาขาสีลม POS terminal");
  const find = async (text: string) => {
    const { tickets, search } = await t.query(api.agent.find, { token: staff, text });
    return { refs: tickets.map(row => row.ref), search };
  };
  const ref = `POS-${String(created.ticketNumber).padStart(4, "0")}`;
  expect(await find(`pos-${created.ticketNumber}`)).toMatchObject({ refs: [ref] });
  expect(await find("จอ terminal สีลม")).toMatchObject({ refs: [ref], search: { matchedWords: 3, words: 3 } });
  expect(await find("จอ เชียงใหม่")).toMatchObject({ refs: [ref], search: { matchedWords: 1, words: 2 } });
});

test("a full scan is said in the more answer", async () => {
  const { t, staff, scope, create } = await fixture();
  const { _id } = await create("seed row");
  await t.run(async ctx => {
    const { _id: ignored, _creationTime, ...row } = (await ctx.db.get(_id))!;
    // Candidates that share every piece and never hold the word.
    for (let n = 0; n < 1100; n++) await ctx.db.insert("tickets", { ...row, ticketNumber: 1000 + n, searchText: "other", searchPieces: "needle" });
  });
  expect(await t.query(api.tickets.searchTickets, { token: staff, ...scope, search: "needle" })).toEqual({ matches: [], hasMore: true });
  expect(await t.query(api.agent.find, { token: staff, text: "needle" })).toMatchObject({ tickets: [], hasMore: true });
});

test("the backfill gives older Tickets their pieces a page at a time and can run again", async () => {
  vi.useFakeTimers();
  const { t, create, titles } = await fixture();
  const ids: Id<"tickets">[] = [];
  for (let n = 0; n < 25; n++) ids.push((await create(`ใบเสร็จ ${n}`))._id);
  await t.run(async ctx => { for (const id of ids) await ctx.db.patch(id, { searchText: "old", searchPieces: undefined }); });
  expect(await titles("ใบเสร็จ")).toEqual([]);
  await t.mutation(internal.ticket_search.backfill, {});
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await titles("ใบเสร็จ")).toHaveLength(25);
  expect(await t.mutation(internal.ticket_search.backfill, {})).toMatchObject({ filled: 0 });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
});
