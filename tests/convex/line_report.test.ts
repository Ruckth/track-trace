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
  /** Send on one row, or Send all for every month that has drafts. */
  const send = async (id?: Id<"customerReports">) => {
    if (id) return await t.mutation(api.customer_reports.send, { token: TOKEN.owner, projectId, id });
    for (const month of new Set((await list()).filter(row => row.state === "draft").map(row => row.month))) {
      await t.mutation(api.customer_reports.sendAll, { token: TOKEN.owner, projectId, month });
    }
  };
  /** Takes back the press that holds, or held, this report. */
  const undo = async (id: Id<"customerReports">) => await t.mutation(api.customer_reports.undo,
    { token: TOKEN.owner, press: (await t.run(({ db }) => db.get(id)))!.press ?? "none" });
  const remake = (id: Id<"customerReports">) => t.mutation(api.customer_reports.remake, { token: TOKEN.owner, id });
  const restrict = (id: Id<"tickets">) => t.run(({ db }) => db.patch(id, { routingClassification: { restricted: true, reviewed: true } }));
  const archive = async (id: Id<"tickets">) => await t.mutation(api.tickets.archiveTicket, { token: TOKEN.owner, id, expectedVersion: (await f.ticket(id)).version });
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
  return { ...f, job, rows, list, send, undo, remake, restrict, archive, goes, mine, read, inbox, told, fix, fixed, opened, another, settle, customerId };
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

test("fixed is how it stood at the end of the month, whatever happens later", async () => {
  const f = await reports();
  const id = await f.fixed("Printer offline", at(2026, 12, 3), at(2026, 12, 4), "New cable.");
  await f.fixed("Till is slow", at(2026, 12, 4), at(2026, 12, 5));
  vi.setSystemTime(at(2027, 1, 1, 8));
  await f.status(id, "in_progress");
  await f.job(at(2027, 1, 1, 9));
  const [report] = await f.rows();
  expect([report.fixed, report.open, report.fixedList.map(issue => [issue.title, issue.line])])
    .toEqual([2, 0, [["Printer offline", "New cable."], ["Till is slow", undefined]]]);
  expect(report.lines.en).toEqual(["We fixed 2 issues in December.", "The usual fix took 1 day. Nothing was open at month end."]);
  expect(report.lines.th).toEqual(["เดือนธันวาคม ทีมแก้ไขเสร็จ 2 เรื่อง", "โดยทั่วไปใช้เวลา 1 วัน ไม่มีเรื่องค้างเมื่อสิ้นเดือน"]);

  // Fixed again in January, with other words: days later December reads as before, and January counts it too.
  vi.setSystemTime(at(2027, 1, 5));
  await f.fix(id, "New printer.");
  expect(await f.remake(report._id)).toBe(true);
  const [again] = await f.rows();
  expect([again.fixed, again.open, again.fixedList, again.usualFixMs]).toEqual([2, 0, report.fixedList, report.usualFixMs]);
  await f.job(at(2027, 2, 1, 9));
  const january = (await f.rows()).find(row => row.month === JANUARY)!;
  expect(january.fixedList.map(issue => [issue.title, issue.line])).toEqual([["Printer offline", "New printer."]]);
});

test("a close taken back just after midnight is no fix, and a Ticket opened after the month is not open", async () => {
  const f = await reports();
  await f.fixed("Till is slow", at(2026, 12, 4), at(2026, 12, 5));
  const id = await f.opened("Printer offline", at(2026, 12, 31, 9));
  vi.setSystemTime(at(2026, 12, 31, 23, 59));
  const closed = await f.fix(id);
  vi.setSystemTime(at(2027, 1, 1, 0, 0) + 20_000);
  await f.t.mutation(api.tickets.undoTicketStatus, { token: TOKEN.owner, eventId: closed.eventId!, expectedVersion: closed.version });
  await f.opened("New year, new trouble", at(2027, 1, 1, 0, 30));
  await f.job(at(2027, 1, 1, 9));
  const [report] = await f.rows();
  expect([report.fixed, report.open, report.openList.map(issue => issue.title)]).toEqual([1, 1, ["Printer offline"]]);
});

test("the usual fix time is the middle of two or four fixes, in hours under one day", async () => {
  const f = await reports();
  const took = (year: number, month: number, day: number, hours: number) =>
    f.fixed(`Took ${hours}`, at(year, month, day, 9), at(year, month, day, 9) + hours * HOUR);
  await took(2026, 12, 3, 2);
  await took(2026, 12, 4, 4);
  await f.job(at(2027, 1, 1, 9));
  for (const [day, hours] of [[5, 10], [6, 2], [7, 6], [8, 4]]) await took(2027, 1, day, hours);
  await f.job(at(2027, 2, 1, 9));
  expect((await f.rows()).map(row => usualTime(row.usualFixMs!, "en"))).toEqual(["3 hours", "5 hours"]);
});

test("a fix is found however many changes came after it", async () => {
  const f = await reports();
  const id = await f.fixed("Printer offline", at(2026, 12, 3), at(2026, 12, 4), "New cable.");
  for (let score = 1; score <= 60; score++) {
    await f.t.mutation(api.tickets.updateUrgencyScore, { token: TOKEN.owner, id, urgencyScore: score, expectedVersion: (await f.ticket(id)).version });
  }
  await f.job(at(2027, 1, 1, 9));
  expect((await f.rows())[0].fixedList.map(issue => issue.line)).toEqual(["New cable."]);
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

test("a run that was missed is made up until the 7th, and not after", async () => {
  const f = await reports();
  await f.fixed("Printer offline", at(2027, 4, 2), at(2027, 4, 3));
  await f.job(at(2027, 5, 7, 8, 59));
  expect(await f.rows()).toEqual([]);
  await f.job(at(2027, 5, 7, 9));
  expect(await f.rows()).toHaveLength(1);
  await f.fixed("Till is slow", at(2027, 5, 10), at(2027, 5, 11));
  await f.job(at(2027, 6, 8, 9));
  expect(await f.rows()).toHaveLength(1);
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
  await f.send(second.id);
  expect(await f.inbox()).toEqual([]);
  await f.goes();
  // The job writes no new draft where one was skipped or sent.
  await f.job(at(2027, 1, 1, 10));
  expect((await f.rows()).map(row => row.state).sort()).toEqual(["sent", "skipped"]);
  await f.t.mutation(api.customer_reports.restore, { token: TOKEN.owner, id: first.id });
  expect(await f.inbox()).toEqual([{ month: DECEMBER, drafts: 1 }]);
});

test("a new month's line leaves the unread one of the month before", async () => {
  const f = await reports();
  await f.fixed("Printer offline", at(2027, 1, 12), at(2027, 1, 13));
  await f.job(at(2027, 2, 1, 9));
  // February is shorter than the 30 days an inbox line lasts.
  await f.fixed("Till is slow", at(2027, 2, 9), at(2027, 2, 10));
  await f.job(at(2027, 3, 1, 9));
  expect((await f.inbox()).map(item => item.month).sort()).toEqual([JANUARY, FEBRUARY]);
});

test("sending twice sends once, and Undo sends nothing", async () => {
  const f = await reports();
  await f.fixed("Printer offline", at(2026, 12, 3), at(2026, 12, 4));
  await f.job(at(2027, 1, 1, 9));
  const [draft] = await f.list();
  expect(draft.chats).toEqual(["Shop group"]);
  await f.send();
  await f.wait(5_000);
  await f.undo(draft.id);
  await f.goes();
  await f.wait(HOUR);
  expect(await f.mine()).toEqual([]);
  expect(await f.read(draft.id)).toBeNull();
  expect(f.told()).toEqual([]);

  await f.send(draft.id);
  await f.send(draft.id);
  await f.goes();
  await f.send(draft.id);
  await f.goes();
  expect(f.told()).toHaveLength(1);
  const [{ to, words }] = f.told();
  expect(to).toBe("Cgroup");
  expect(words).toContain("Your December report is ready");
  expect(words).toContain("Fixed: 1\\nOpen at month end: 0\\nUsual fix time: 1 day");
  expect(words).toContain(`https://app.example/customer?project=POS&page=${draft.id}`);
  expect(words).not.toContain("Printer");
  expect((await f.mine()).map(row => row.month)).toEqual([DECEMBER]);
  await expect(f.undo(draft.id)).rejects.toThrow("REPORT_SENT");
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
  await expect(f.t.mutation(api.customer_reports.send, { token: TOKEN.customer, projectId: f.projectId, id: draft.id })).rejects.toThrow("STAFF_ONLY");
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

  await f.restrict(id);
  expect((await f.list())[0].fixed).toBe(2);
  expect(await f.remake(draft.id)).toBe(true);
  expect((await f.list())[0]).toMatchObject({ fixed: 1, lines: { en: ["We fixed 1 issue in December.", expect.any(String)] } });
  await f.send();
  await expect(f.t.mutation(api.customer_reports.edit, { token: TOKEN.owner, id: draft.id, lines })).rejects.toThrow("REPORT_SENT");
  await expect(f.remake(draft.id)).rejects.toThrow("REPORT_SENT");

  // With nothing fixed any more there is no draft to keep.
  await f.undo(draft.id);
  await f.restrict((await f.rows())[0].fixedList[0].ticketId);
  expect(await f.remake(draft.id)).toBe(false);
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

test("a deleted open Ticket leaves the list too", async () => {
  const f = await reports();
  await f.fixed("Till is slow", at(2026, 12, 4), at(2026, 12, 5));
  const id = await f.opened("Printer offline", at(2026, 12, 6));
  await f.job(at(2027, 1, 1, 9));
  await f.archive(id);
  await f.t.run(({ db }) => db.patch(id, { archivedAt: Date.now() - ARCHIVE_RETENTION_MS }));
  vi.stubEnv("MEDIA_CLEANUP_ENABLED", "true");
  await f.t.mutation(internal.retention.claimPurges, {});
  await f.t.finishAllScheduledFunctions(() => vi.runAllTimers(), 100);
  const [report] = await f.rows();
  expect([report.open, report.openList]).toEqual([1, []]);
});

test("nothing is shown in the ten seconds, and a second Send has the full ten again", async () => {
  const f = await reports();
  await f.fixed("Printer offline", at(2026, 12, 3), at(2026, 12, 4));
  await f.job(at(2027, 1, 1, 9));
  const [draft] = await f.list();
  await f.send(draft.id);
  await f.wait(5_000);
  expect([await f.mine(), await f.read(draft.id)]).toEqual([[], null]);
  await f.undo(draft.id);
  await f.send(draft.id);
  // The first press would have gone by now.
  await f.wait(6_000);
  expect([await f.mine(), await f.read(draft.id), (await f.list())[0].state]).toEqual([[], null, "ready"]);
  await f.wait(4_010);
  expect(await f.mine()).toHaveLength(1);
});

test("Undo takes back what that press sent and no more", async () => {
  const f = await reports();
  const other = await f.another();
  await f.fixed("Printer offline", at(2026, 12, 3), at(2026, 12, 4));
  vi.setSystemTime(at(2026, 12, 14));
  await f.fix(await f.create("Theirs", other.session));
  await f.job(at(2027, 1, 1, 9));
  const [first, second] = await f.list();
  await f.send(first.id);
  await f.send();
  await f.undo(second.id);
  await f.goes();
  expect(new Map((await f.list()).map(row => [row.id, row.state]))).toEqual(new Map([[first.id, "sent"], [second.id, "draft"]]));
});

test("Send all reaches every draft, more than a hundred of them, and history hides none", async () => {
  const f = await reports();
  await f.fixed("Printer offline", at(2026, 12, 3), at(2026, 12, 4));
  await f.job(at(2027, 1, 1, 9));
  await f.t.run(async ({ db }) => {
    await db.patch(f.chatId, { notify: "off" });
    const { _id, _creationTime, ...draft } = (await db.query("customerReports").first())!;
    // Drafts after the real one, then a long history in a later month.
    for (let count = 0; count < 129; count++) await db.insert("customerReports", draft);
    for (let count = 0; count < 120; count++) await db.insert("customerReports", { ...draft, month: JANUARY, state: "sent" });
  });
  const states = async () => (await f.rows()).filter(row => row.month === DECEMBER).map(row => row.state);
  const listed = async (state: string) => (await f.list()).filter(row => row.state === state).length;
  expect([await listed("draft"), await listed("sent")]).toEqual([130, 100]);
  expect(await f.inbox()).toEqual([{ month: DECEMBER, drafts: 130 }]);
  const press = async () => (await f.rows()).find(row => row.press)!.press!;
  const sendAll = () => f.t.mutation(api.customer_reports.sendAll, { token: TOKEN.owner, projectId: f.projectId, month: DECEMBER });

  // Taken back before the second batch is held: none of it goes.
  await sendAll();
  expect(await listed("ready")).toBe(10);
  await f.t.mutation(api.customer_reports.undo, { token: TOKEN.owner, press: await press() });
  await f.settle();
  await f.goes();
  expect(await states()).toEqual(Array(130).fill("draft"));

  await sendAll();
  await f.settle();
  expect(await listed("ready")).toBe(130);
  await f.t.mutation(api.customer_reports.undo, { token: TOKEN.owner, press: await press() });
  expect(await states()).toEqual(Array(130).fill("draft"));
  await sendAll();
  await f.settle();
  await f.goes();
  expect(await states()).toEqual(Array(130).fill("sent"));
  expect(await f.inbox()).toEqual([]);
});

test("Send with a report of another Project is refused", async () => {
  const f = await reports();
  await f.fixed("Printer offline", at(2026, 12, 3), at(2026, 12, 4));
  await f.job(at(2027, 1, 1, 9));
  const elsewhere = await f.t.run(async ({ db }) => {
    const { _id, _creationTime, ...draft } = (await db.query("customerReports").first())!;
    const projectId = await db.insert("projects", { key: "SHOP", name: "Shop", createdAt: Date.now(), updatedAt: Date.now() });
    return await db.insert("customerReports", { ...draft, projectId });
  });
  await expect(f.send(elsewhere)).rejects.toThrow("REPORT_GONE");
  expect((await f.rows()).map(row => row.state)).toEqual(["draft", "draft"]);
});

test.each(["restricted", "archived"] as const)("a draft that lists a Ticket since %s is not sent, and Send all sends the others", async how => {
  const f = await reports();
  const other = await f.another();
  const id = await f.fixed("Printer offline", at(2026, 12, 3), at(2026, 12, 4));
  await f.fixed("Till is slow", at(2026, 12, 4), at(2026, 12, 5));
  vi.setSystemTime(at(2026, 12, 14));
  await f.fix(await f.create("Theirs", other.session));
  await f.job(at(2027, 1, 1, 9));
  await (how === "restricted" ? f.restrict(id) : f.archive(id));
  await f.send();
  // Held back at the press, not after the ten seconds.
  expect((await f.rows()).map(row => row.state).sort()).toEqual(["draft", "ready"]);
  await f.goes();
  const mine = async () => (await f.list()).find(row => row.fixedList.some(issue => issue.title === "Till is slow"))!;
  expect(await mine()).toMatchObject({ state: "draft", blocked: true });
  expect((await f.list()).map(row => row.state).sort()).toEqual(["draft", "sent"]);
  const draft = (await mine()).id;
  await f.send(draft);
  await f.goes();
  expect((await mine()).state).toBe("draft");

  await f.remake(draft);
  expect(await mine()).toMatchObject({ fixed: 1 });
  expect((await mine()).blocked).toBeUndefined();
  await f.send(draft);
  await f.goes();
  expect((await mine()).state).toBe("sent");
});

test("a Ticket restricted in the ten seconds keeps the report back", async () => {
  const f = await reports();
  const id = await f.fixed("Printer offline", at(2026, 12, 3), at(2026, 12, 4));
  await f.job(at(2027, 1, 1, 9));
  await f.send();
  await f.wait(5_000);
  await f.restrict(id);
  await f.goes();
  expect((await f.list())[0]).toMatchObject({ state: "draft", blocked: true });
  expect(await f.mine()).toEqual([]);
});

test("a report that is sent loses the lines of Tickets restricted since, and keeps its numbers and archived lines", async () => {
  const f = await reports();
  const secret = await f.fixed("Printer offline", at(2026, 12, 3), at(2026, 12, 4), "New cable.");
  const old = await f.fixed("Till is slow", at(2026, 12, 4), at(2026, 12, 5));
  const open = await f.opened("Screen dim", at(2026, 12, 6));
  await f.job(at(2027, 1, 1, 9));
  const [draft] = await f.list();
  await f.send();
  await f.goes();
  await f.restrict(secret);
  await f.restrict(open);
  await f.archive(old);
  const report = (await f.read(draft.id))!;
  expect([report.fixed, report.open, report.fixedList.map(issue => issue.title), report.openList]).toEqual([2, 1, ["Till is slow"], []]);
  expect(JSON.stringify(report)).not.toMatch(/Printer|cable|Screen/);
});

test("the LINE line that waits for the morning counts only what may still be shown", async () => {
  const f = await reports();
  const secret = await f.fixed("Printer offline", at(2026, 12, 3), at(2026, 12, 4));
  const old = await f.fixed("Till is slow", at(2026, 12, 4), at(2026, 12, 5));
  await f.fixed("Drawer sticks", at(2026, 12, 5), at(2026, 12, 6));
  const open = await f.opened("Screen dim", at(2026, 12, 7));
  await f.job(at(2027, 1, 1, 9));
  vi.setSystemTime(at(2027, 1, 1, 22));
  await f.send();
  await f.goes();
  await f.restrict(secret);
  await f.archive(old);
  await f.restrict(open);
  await f.wait(10 * HOUR);
  await f.settle();
  expect(f.told()).toHaveLength(1);
  expect(f.told()[0].words).toContain("Fixed: 1\\nOpen at month end: 0");
});

test("no LINE line when nothing fixed may be shown any more", async () => {
  const f = await reports();
  const id = await f.fixed("Printer offline", at(2026, 12, 3), at(2026, 12, 4));
  await f.job(at(2027, 1, 1, 9));
  vi.setSystemTime(at(2027, 1, 1, 22));
  await f.send();
  await f.goes();
  await f.restrict(id);
  await f.wait(10 * HOUR);
  await f.settle();
  expect(f.told()).toEqual([]);
});

/** Takes the customer out of the Project, or switches their account off. */
async function lose(f: Awaited<ReturnType<typeof reports>>, how: "removed" | "disabled") {
  if (how === "removed") await f.t.mutation(api.projects.removeProjectMember, { token: TOKEN.owner, projectId: f.projectId, customerId: f.customerId });
  else await f.t.run(({ db }) => db.patch(f.customerId, { status: "disabled" as const }));
}

test.each(["removed", "disabled"] as const)("a %s customer gets no draft", async how => {
  const f = await reports();
  await f.fixed("Printer offline", at(2026, 12, 3), at(2026, 12, 4));
  await lose(f, how);
  await f.job(at(2027, 1, 1, 9));
  // Also when they were lost after the job had listed them.
  await f.t.mutation(internal.customer_reports.draft, { projectId: f.projectId, customerId: f.customerId, month: DECEMBER });
  expect(await f.rows()).toEqual([]);
});

test.each(["removed", "disabled"] as const)("a %s customer gets no LINE line that waited for the morning", async how => {
  const f = await reports();
  await f.fixed("Printer offline", at(2026, 12, 3), at(2026, 12, 4));
  await f.job(at(2027, 1, 1, 9));
  vi.setSystemTime(at(2027, 1, 1, 22));
  await f.send();
  await f.goes();
  await lose(f, how);
  await f.wait(10 * HOUR);
  await f.settle();
  expect(f.told()).toEqual([]);
});

test.each(["news is switched off", "the chat is somebody else's"])("a line that waits to be tried again is dropped when %s", async change => {
  const f = await reports();
  const other = await f.another();
  await f.fixed("Printer offline", at(2026, 12, 3), at(2026, 12, 4));
  await f.job(at(2027, 1, 1, 9));
  await f.wait(HOUR);
  await f.settle();
  line.pushMessages.mockResolvedValueOnce("unknown");
  await f.send();
  await f.goes();
  expect(f.told()).toHaveLength(1);
  const { customerId } = await whoami(f.t, other.session);
  await f.t.run(({ db }) => db.patch(f.chatId, change === "news is switched off" ? { notify: "off" as const } : { ownerCustomerId: customerId! }));
  await f.wait(31_000);
  await f.settle();
  expect(f.told()).toHaveLength(1);
});

test("staff see on the row that LINE refused the line", async () => {
  const f = await reports();
  await f.fixed("Printer offline", at(2026, 12, 3), at(2026, 12, 4));
  await f.job(at(2027, 1, 1, 9));
  await f.wait(HOUR);
  await f.settle();
  line.pushMessages.mockResolvedValueOnce("rejected");
  await f.send();
  await f.goes();
  expect((await f.list())[0]).toMatchObject({ state: "sent", refused: true });
});

test("the report says in which version a fix came", async () => {
  const f = await reports();
  vi.setSystemTime(Date.UTC(2026, 11, 10, 3));
  await f.t.mutation(api.versions.add, { token: TOKEN.owner, projectId: f.projectId, name: "26.12.03", day: Date.now() });
  const id = await f.create("Printer offline", TOKEN.customer);
  await f.t.mutation(api.tickets.updateTicketStatus, { token: TOKEN.owner, id, status: "done", expectedVersion: (await f.ticket(id)).version,
    fixedIn: "26.12.03", closing: { problem: "It stopped.", changed: "New cable." } });
  await f.job(Date.UTC(2027, 0, 4, 3));
  const [report] = await f.rows();
  expect(report.fixedList).toMatchObject([{ line: "New cable.", version: "26.12.03" }]);
});
