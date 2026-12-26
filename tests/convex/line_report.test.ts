import { expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { ARCHIVE_RETENTION_MS } from "../../convex/domain/media_jobs";
import { nextMonth, monthStart, usualTime } from "../../shared/customer-report";
import { bangkokDay } from "../../shared/planned-day";
import { fixtures, whoami } from "./identity-harness";
import { HOUR, lineTalkSetup, MINUTE } from "./line-talk-fixture";
import { TOKEN } from "./ticket-routing-fixture";

const line = vi.hoisted(() => ({ pushMessages: vi.fn(), replyMessages: vi.fn(), member: vi.fn(), count: vi.fn(), quota: vi.fn() }));
vi.mock("../../convex/adapters/line", async original => ({
  ...await original<typeof import("../../convex/adapters/line")>(), createLine: () => line,
}));

const setup = lineTalkSetup(line);

/** A clock time in Bangkok. */
const at = (year: number, month: number, day: number, hour = 10, minute = 0) => Date.UTC(year, month - 1, day, hour - 7, minute);
// The test clock only goes forward, so every time here is after the fixture's own.
const DECEMBER = monthStart(at(2026, 12, 20)), JANUARY = nextMonth(DECEMBER), FEBRUARY = nextMonth(JANUARY);

async function reports() {
  const f = await setup(), { t, projectId, customerId } = f;
  const settle = async () => {
    for (let round = 0; round < 6; round++) await f.wait();
  };
  /** The hourly job, at this time. */
  const job = async (when: number) => {
    vi.setSystemTime(when);
    await t.mutation(internal.customer_reports.monthly, {});
    await settle();
  };
  const rows = () => t.run(({ db }) => db.query("customerReports").collect());
  const list = async () => await t.query(api.customer_reports.list, { token: TOKEN.owner, projectId });
  const send = async (ids?: Id<"customerReports">[]) => await t.mutation(api.customer_reports.send, {
    token: TOKEN.owner, projectId, ids: ids ?? (await list()).filter(row => row.state === "draft").map(row => row.id),
  });
  /** The ten seconds in which it can be taken back, and what follows. */
  const goes = async () => {
    await f.wait(10_010);
    await settle();
  };
  const mine = (token = TOKEN.customer) => t.query(api.customer_reports.mine, { token, projectId });
  const read = (id: string, token = TOKEN.customer) => t.query(api.customer_reports.get, { token, id });
  const inbox = async () => (await t.query(api.staff_inbox.page, { token: TOKEN.primary, projectId, paginationOpts: { numItems: 50, cursor: null } }))
    .page.filter(item => item.kind === "reports_ready").map(item => ({ month: item.reportMonth, drafts: item.drafts }));
  /** The report lines that went to LINE. Each Ticket's own news is not counted. */
  const told = () => line.pushMessages.mock.calls.map(([to, messages, key]) => ({ to: to as string, words: JSON.stringify(messages), key: key as string }))
    .filter(push => push.words.includes("report is ready"));
  const fix = async (id: Id<"tickets">, changed?: string) => await t.mutation(api.tickets.updateTicketStatus, {
    token: TOKEN.owner, id, status: "done", expectedVersion: (await f.ticket(id)).version,
    ...(changed ? { closing: { problem: "It stopped.", changed } } : {}),
  });
  /** One of the customer's Tickets, opened and fixed at these times. */
  const fixed = async (title: string, opened: number, closed: number, changed?: string) => {
    vi.setSystemTime(opened);
    const id = await f.create(title, TOKEN.customer);
    vi.setSystemTime(closed);
    await fix(id, changed);
    await f.wait();
    return id;
  };
  const opened = async (title: string, when: number, classification?: { restricted: boolean }) => {
    vi.setSystemTime(when);
    return await f.create(title, TOKEN.customer, classification);
  };
  const another = () => t.mutation(fixtures.customer, { username: "othercustomer", projectIds: [projectId] });
  return { ...f, job, rows, list, send, goes, mine, read, inbox, told, fix, fixed, opened, another, settle, customerId };
}

test("the numbers and the list match the Tickets of each of three months", async () => {
  const f = await reports();
  const other = await f.another();
  await f.fixed("Printer offline", at(2026, 12, 3, 9), at(2026, 12, 3, 13), "New cable.");
  const slow = await f.opened("Till is slow", at(2026, 12, 4, 9));
  const again = await f.fixed("Scanner beeps", at(2026, 12, 5), at(2026, 12, 6));
  // Restricted: in no number and no list, fixed or open.
  const secretFixed = await f.opened("Secret fixed", at(2026, 12, 7), { restricted: true });
  await f.fix(secretFixed);
  await f.opened("Secret open", at(2026, 12, 7, 11), { restricted: true });
  // Archived: the same.
  const archived = await f.fixed("Old and gone", at(2026, 12, 8), at(2026, 12, 9));
  await f.t.mutation(api.tickets.archiveTicket, { token: TOKEN.owner, id: archived, expectedVersion: (await f.ticket(archived)).version });
  vi.setSystemTime(at(2026, 12, 10, 9));
  await f.fix(slow);
  // Closed and taken back: still open.
  const undone = await f.opened("Closed by mistake", at(2026, 12, 11));
  const closed = await f.fix(undone);
  await f.t.mutation(api.tickets.undoTicketStatus, { token: TOKEN.owner, eventId: closed.eventId!, expectedVersion: closed.version });
  // Fixed and opened again, and not fixed again this month.
  vi.setSystemTime(at(2026, 12, 12));
  await f.status(again, "in_progress");
  const planned = await f.opened("Label printer", at(2026, 12, 13));
  // Somebody else's, and nobody's.
  vi.setSystemTime(at(2026, 12, 14));
  await f.fix(await f.create("Theirs", other.session));
  await f.fix(await f.create("Nobody's", TOKEN.owner));
  // Half an hour before the month ends in Bangkok, and half an hour into the next.
  const drawer = await f.opened("Drawer sticks", at(2026, 12, 28, 23, 30));
  const screen = await f.opened("Screen dim", at(2026, 12, 31, 9));
  vi.setSystemTime(at(2026, 12, 31, 23, 30));
  await f.fix(drawer, "Oiled it.");
  vi.setSystemTime(at(2027, 1, 1, 0, 30));
  await f.fix(screen);
  await f.t.mutation(api.tickets.updatePlannedFor, { token: TOKEN.owner, id: planned, plannedFor: bangkokDay(at(2027, 1, 10)), expectedVersion: (await f.ticket(planned)).version });

  await f.job(at(2027, 1, 1, 9));
  const december = (await f.rows()).find(row => row.customerId === f.customerId)!;
  expect(december.month).toBe(DECEMBER);
  expect(december.fixedList.map(issue => [issue.title, issue.line])).toEqual([["Printer offline", "New cable."], ["Till is slow", undefined], ["Drawer sticks", "Oiled it."]]);
  expect(december.openList.map(issue => [issue.title, issue.plannedFor])).toEqual([
    ["Scanner beeps", undefined], ["Closed by mistake", undefined], ["Label printer", bangkokDay(at(2027, 1, 10))], ["Screen dim", undefined],
  ]);
  // 4 hours, 6 days and 3 days: the middle one is 3 days.
  expect([december.fixed, december.open, usualTime(december.usualFixMs!, "en"), usualTime(december.usualFixMs!, "th")]).toEqual([3, 4, "3 days", "3 วัน"]);
  // The other customer got their own, and nobody's Ticket is in neither.
  expect((await f.rows()).map(row => [row.month, row.fixed]).sort()).toEqual([[DECEMBER, 1], [DECEMBER, 3]]);

  // January: what was open and then fixed counts now, and one fixed within the hour.
  vi.setSystemTime(at(2027, 1, 5));
  await f.fix(again);
  await f.fixed("Card reader", at(2027, 1, 15, 9), at(2027, 1, 15, 9, 20), "Restarted it.");
  await f.job(at(2027, 2, 1, 9));
  const january = (await f.rows()).find(row => row.month === JANUARY)!;
  // Screen dim was fixed half an hour into January.
  expect(january.fixedList.map(issue => issue.title)).toEqual(["Screen dim", "Scanner beeps", "Card reader"]);
  expect(january.openList.map(issue => issue.title)).toEqual(["Closed by mistake", "Label printer"]);
  expect([january.fixed, january.open]).toEqual([3, 2]);

  // February: nothing was fixed, so there is no draft.
  await f.job(at(2027, 3, 1, 9));
  expect((await f.rows()).filter(row => row.month === FEBRUARY)).toEqual([]);

  // What is saved does not change with the Tickets.
  await f.status(january.fixedList[0].ticketId, "in_progress");
  expect((await f.rows()).find(row => row.month === JANUARY)!.fixed).toBe(3);
});

test("a fix that was opened again after the month is not called fixed", async () => {
  const f = await reports();
  const id = await f.fixed("Printer offline", at(2026, 12, 3), at(2026, 12, 4));
  await f.fixed("Till is slow", at(2026, 12, 4), at(2026, 12, 5));
  vi.setSystemTime(at(2027, 1, 1, 8));
  await f.status(id, "in_progress");
  await f.job(at(2027, 1, 1, 9));
  const [report] = await f.rows();
  // It was closed on the last day, so it was not open then either.
  expect([report.fixed, report.open, report.fixedList.map(issue => issue.title)]).toEqual([1, 0, ["Till is slow"]]);
  expect(report.lines.en).toEqual(["We fixed 1 issue in December.", "The usual fix took 1 day. Nothing was open at the end of the month."]);
  expect(report.lines.th).toEqual(["เดือนธันวาคม ทีมแก้ไขเสร็จ 1 เรื่อง", "โดยทั่วไปใช้เวลา 1 วัน สิ้นเดือนไม่มีเรื่องค้าง"]);
});

test("drafts are written from 9:00 on the first workday, once", async () => {
  const f = await reports();
  // 1 May 2027 is a Saturday.
  await f.fixed("Printer offline", at(2027, 4, 2), at(2027, 4, 3));
  for (const when of [at(2027, 5, 1, 9), at(2027, 5, 2, 9), at(2027, 5, 3, 8, 59)]) await f.job(when);
  expect(await f.rows()).toEqual([]);
  for (const when of [at(2027, 5, 3, 9), at(2027, 5, 3, 10), at(2027, 5, 4, 9)]) await f.job(when);
  expect((await f.rows()).map(row => [row.month, row.state])).toEqual([[monthStart(at(2027, 4, 1)), "draft"]]);
  expect(await f.inbox()).toEqual([{ month: monthStart(at(2027, 4, 1)), drafts: 1 }]);
  expect(await f.t.query(api.staff_inbox.unreadCount, { token: TOKEN.primary, projectId: f.projectId })).toBeGreaterThan(0);
});

test("one line in the inbox counts the customers, and goes once each is sent or skipped", async () => {
  const f = await reports();
  const other = await f.another();
  await f.fixed("Printer offline", at(2026, 12, 3), at(2026, 12, 4));
  vi.setSystemTime(at(2026, 12, 14));
  await f.fix(await f.create("Theirs", other.session));
  await f.job(at(2027, 1, 1, 9));
  expect(await f.inbox()).toEqual([{ month: DECEMBER, drafts: 2 }]);
  const [first, second] = await f.list();
  await f.t.mutation(api.customer_reports.skip, { token: TOKEN.owner, id: first.id });
  expect(await f.inbox()).toEqual([{ month: DECEMBER, drafts: 1 }]);
  await f.send([second.id]);
  expect(await f.inbox()).toEqual([]);
  await f.goes();
  // The job writes no new draft where one was skipped or sent.
  await f.job(at(2027, 1, 1, 10));
  expect((await f.rows()).map(row => row.state).sort()).toEqual(["sent", "skipped"]);
  await f.t.mutation(api.customer_reports.restore, { token: TOKEN.owner, id: first.id });
  expect(await f.inbox()).toEqual([{ month: DECEMBER, drafts: 1 }]);
});

test("sending twice sends once, and Undo sends nothing", async () => {
  const f = await reports();
  await f.fixed("Printer offline", at(2026, 12, 3), at(2026, 12, 4));
  await f.job(at(2027, 1, 1, 9));
  const [draft] = await f.list();
  expect(draft.chats).toEqual(["Shop group"]);
  await f.send();
  await f.wait(5_000);
  await f.t.mutation(api.customer_reports.undo, { token: TOKEN.owner, ids: [draft.id] });
  await f.goes();
  await f.wait(HOUR);
  expect(await f.mine()).toEqual([]);
  expect(await f.read(draft.id)).toBeNull();
  expect(f.told()).toEqual([]);

  await f.send([draft.id]);
  await f.send([draft.id]);
  await f.goes();
  await f.send([draft.id]);
  await f.goes();
  expect(f.told()).toHaveLength(1);
  const [{ to, words }] = f.told();
  expect(to).toBe("Cgroup");
  expect(words).toContain("Your December report is ready");
  expect(words).toContain("Fixed: 1\\nStill open: 0\\nUsual fix time: 1 day");
  expect(words).toContain(`https://app.example/customer?project=POS&page=${draft.id}`);
  expect(words).not.toContain("Printer");
  expect((await f.mine()).map(row => row.month)).toEqual([DECEMBER]);
  await expect(f.t.mutation(api.customer_reports.undo, { token: TOKEN.owner, ids: [draft.id] })).rejects.toThrow("REPORT_SENT");
  await expect(f.t.mutation(api.customer_reports.skip, { token: TOKEN.owner, id: draft.id })).rejects.toThrow("REPORT_SENT");
});

test("a failed push is tried again under the same key", async () => {
  const f = await reports();
  await f.fixed("Printer offline", at(2026, 12, 3), at(2026, 12, 4));
  await f.job(at(2027, 1, 1, 9));
  // Let the Ticket's own news go first, so the push that fails is the report's.
  await f.wait(HOUR);
  await f.settle();
  line.pushMessages.mockResolvedValueOnce("unknown");
  await f.send();
  await f.goes();
  await f.wait(31_000);
  await f.settle();
  expect(f.told()).toHaveLength(2);
  expect(f.told()[0].key).toBe(f.told()[1].key);
});

test("sent at night, the app has it at once and LINE at 8:00", async () => {
  const f = await reports();
  await f.fixed("Printer offline", at(2026, 12, 3), at(2026, 12, 4));
  await f.job(at(2027, 1, 1, 9));
  vi.setSystemTime(at(2027, 1, 1, 22));
  await f.send();
  await f.goes();
  expect(await f.mine()).toHaveLength(1);
  expect(f.told()).toEqual([]);
  expect((await f.list())[0].tellAt).toBe(at(2027, 1, 2, 8));
  await f.wait(10 * HOUR);
  await f.settle();
  expect(f.told()).toHaveLength(1);
  expect((await f.list())[0].chats).toEqual([]);
});

test.each(["news off for the chat", "the bot talks nowhere", "the chat is gone"])("no LINE line with %s", async off => {
  const f = await reports();
  await f.fixed("Printer offline", at(2026, 12, 3), at(2026, 12, 4));
  await f.job(at(2027, 1, 1, 9));
  if (off === "the bot talks nowhere") vi.stubEnv("LINE_TALK_ENABLED", "false");
  else await f.t.run(({ db }) => db.patch(f.chatId, off === "the chat is gone" ? { state: "left" as const } : { notify: "off" as const }));
  await f.send();
  await f.goes();
  await f.wait(HOUR);
  expect(f.told()).toEqual([]);
  // No LINE line is promised, and the app has it all the same.
  expect((await f.list())[0].tellAt).toBeUndefined();
  expect(await f.mine()).toHaveLength(1);
});

test("only its own signed-in customer opens a report", async () => {
  const f = await reports();
  await f.fixed("Printer offline", at(2026, 12, 3), at(2026, 12, 4), "New cable.");
  await f.job(at(2027, 1, 1, 9));
  const [draft] = await f.list();
  expect(await f.read(draft.id)).toBeNull();
  await f.send();
  await f.goes();
  const report = (await f.read(draft.id))!;
  expect(report).toMatchObject({ project: { key: "POS" }, month: DECEMBER, fixed: 1, open: 0, fixedList: [{ reference: "POS-0001", title: "Printer offline", line: "New cable." }] });
  // No staff name, no id of a Ticket.
  expect(Object.keys(report).sort()).toEqual(["customer", "fixed", "fixedList", "lines", "month", "open", "openList", "project", "usualFixMs"]);

  const other = await f.another();
  expect(await f.read(draft.id, other.session)).toBeNull();
  expect(await f.mine(other.session)).toEqual([]);
  expect(await f.read("nothing")).toBeNull();
  await expect(f.t.query(api.customer_reports.get, { id: draft.id })).rejects.toThrow("SESSION_EXPIRED");
  await expect(f.t.query(api.customer_reports.mine, { projectId: f.projectId })).rejects.toThrow("SESSION_EXPIRED");
  // A customer reads no drafts, and sends nothing.
  await expect(f.t.query(api.customer_reports.list, { token: TOKEN.customer, projectId: f.projectId })).rejects.toThrow("STAFF_ONLY");
  await expect(f.t.mutation(api.customer_reports.send, { token: TOKEN.customer, projectId: f.projectId, ids: [draft.id] })).rejects.toThrow("STAFF_ONLY");
  // Somebody taken out of the Project loses it.
  const { customerId } = await whoami(f.t, TOKEN.customer);
  await f.t.mutation(api.projects.removeProjectMember, { token: TOKEN.owner, projectId: f.projectId, customerId: customerId! });
  expect(await f.read(draft.id)).toBeNull();
});

test("staff change the lines, and can make a draft again", async () => {
  const f = await reports();
  const id = await f.fixed("Printer offline", at(2026, 12, 3), at(2026, 12, 4));
  await f.fixed("Till is slow", at(2026, 12, 4), at(2026, 12, 5));
  await f.job(at(2027, 1, 1, 9));
  const [draft] = await f.list();
  const lines = { th: ["เดือนนี้เปลี่ยนสายเครื่องพิมพ์", ""], en: ["  We changed a cable.  ", "All is well."] };
  await f.t.mutation(api.customer_reports.edit, { token: TOKEN.owner, id: draft.id, lines });
  expect((await f.list())[0].lines).toEqual({ th: lines.th, en: ["We changed a cable.", "All is well."] });
  await expect(f.t.mutation(api.customer_reports.edit, { token: TOKEN.owner, id: draft.id, lines: { th: ["x".repeat(201), ""], en: ["", ""] } }))
    .rejects.toThrow("REPORT_LINE_TOO_LONG");

  await f.status(id, "in_progress");
  expect((await f.list())[0].fixed).toBe(2);
  expect(await f.t.mutation(api.customer_reports.remake, { token: TOKEN.owner, id: draft.id })).toBe(true);
  expect((await f.list())[0]).toMatchObject({ fixed: 1, lines: { en: ["We fixed 1 issue in December.", expect.any(String)] } });
  await f.send();
  await expect(f.t.mutation(api.customer_reports.edit, { token: TOKEN.owner, id: draft.id, lines })).rejects.toThrow("REPORT_SENT");
  await expect(f.t.mutation(api.customer_reports.remake, { token: TOKEN.owner, id: draft.id })).rejects.toThrow("REPORT_SENT");

  // With nothing fixed any more there is no draft to keep.
  await f.t.mutation(api.customer_reports.undo, { token: TOKEN.owner, ids: [draft.id] });
  const [left] = (await f.rows())[0].fixedList;
  await f.status(left.ticketId, "in_progress");
  expect(await f.t.mutation(api.customer_reports.remake, { token: TOKEN.owner, id: draft.id })).toBe(false);
  expect(await f.rows()).toEqual([]);
});

test("a deleted Ticket takes its line out of the list, and leaves the numbers", async () => {
  const f = await reports();
  const id = await f.fixed("Printer offline", at(2026, 12, 3), at(2026, 12, 4));
  await f.fixed("Till is slow", at(2026, 12, 4), at(2026, 12, 5));
  await f.job(at(2027, 1, 1, 9));
  await f.t.mutation(api.tickets.archiveTicket, { token: TOKEN.owner, id, expectedVersion: (await f.ticket(id)).version });
  await f.t.run(({ db }) => db.patch(id, { archivedAt: Date.now() - ARCHIVE_RETENTION_MS }));
  vi.stubEnv("MEDIA_CLEANUP_ENABLED", "true");
  await f.t.mutation(internal.retention.claimPurges, {});
  await f.t.finishAllScheduledFunctions(() => vi.runAllTimers(), 100);
  expect(await f.t.run(({ db }) => db.get(id))).toBeNull();
  const [report] = await f.rows();
  expect([report.fixed, report.fixedList.map(issue => issue.title)]).toEqual([2, ["Till is slow"]]);
});
