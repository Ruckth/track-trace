import { expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { lineTexts } from "../../shared/line-messages";
import { addDays, bangkokDay, dayName } from "../../shared/planned-day";
import { fixtures } from "./identity-harness";
import { HOUR, lineTalkSetup, MINUTE, MORNING } from "./line-talk-fixture";
import { STAFF, TOKEN } from "./ticket-routing-fixture";

const line = vi.hoisted(() => ({ pushMessages: vi.fn(), replyMessages: vi.fn(), member: vi.fn(), quota: vi.fn() }));
vi.mock("../../convex/adapters/line", async original => ({
  ...await original<typeof import("../../convex/adapters/line")>(), createLine: () => line,
}));

const setup = lineTalkSetup(line);
const texts = lineTexts.en;

/** MORNING is Friday 20 November 2026. */
const FRIDAY = bangkokDay(MORNING);
const MONDAY = addDays(FRIDAY, 3), TUESDAY = addDays(FRIDAY, 4), WEDNESDAY = addDays(FRIDAY, 5), THURSDAY = addDays(FRIDAY, 6);
/** An hour of one day in Bangkok. */
const at = (day: number, hour: number, minute = 0) => day + hour * HOUR + minute * MINUTE;
const named = (day: number) => dayName(day, "en");

async function days() {
  const f = await setup();
  const plan = async (id: Id<"tickets">, plannedFor: number | undefined, reason?: string, token = TOKEN.owner) =>
    await f.t.mutation(api.tickets.updatePlannedFor, { token, id, plannedFor, reason, expectedVersion: (await f.ticket(id)).version });
  const send = async (ms = 3 * MINUTE) => { await f.wait(ms); await f.wait(); };
  const words = () => f.pushed().flat().map(message => message.words.join("\n"));
  const answers = () => f.replied().flat().map(message => message.words.join("\n"));
  const inbox = async (token = TOKEN.primary) => (await f.t.query(api.staff_inbox.page, { token, projectId: f.projectId, paginationOpts: { numItems: 50, cursor: null } }))
    .page.filter(item => item.category === "nudge" && item.kind !== "untaken").map(item => ({ kind: item.kind, ticketId: item.ticketId, read: item.read }));
  const remind = async (when: number) => {
    vi.setSystemTime(when);
    await f.t.mutation(internal.planned.remind, {});
    await f.wait();
    await f.wait();
  };
  return { ...f, plan, send, words, answers, inbox, remind };
}

test("a day set and taken back before it is sent says nothing", async () => {
  const f = await days(), id = await f.create("Printer offline");
  vi.setSystemTime(MORNING);
  const { eventId } = await f.plan(id, TUESDAY) as { eventId: Id<"ticketEvents"> };
  await f.wait(MINUTE);
  await f.t.mutation(api.tickets.undoPlannedFor, { token: TOKEN.owner, eventId, expectedVersion: (await f.ticket(id)).version });
  expect((await f.ticket(id)).plannedFor).toBeUndefined();
  await f.send(5 * MINUTE);
  expect(line.pushMessages).not.toHaveBeenCalled();
});

test("the group hears a new day, then why it moved, then that there is none", async () => {
  const f = await days(), id = await f.create("Printer offline");
  vi.setSystemTime(MORNING);
  await f.plan(id, TUESDAY, "Nobody hears a reason for a first day");
  await f.send();
  await f.plan(id, THURSDAY, "We want to test it with your printer first.");
  await f.send();
  await f.plan(id, WEDNESDAY);
  await f.send();
  await f.plan(id, undefined);
  await f.send();
  expect(f.words()).toEqual([
    `POS-0001 Printer offline\n${texts.plannedFor(named(TUESDAY))} ${texts.plannedHint}`,
    `POS-0001 Printer offline\n${texts.newDay(named(THURSDAY))}\n${texts.why("We want to test it with your printer first.")}`,
    `POS-0001 Printer offline\n${texts.newDay(named(WEDNESDAY))}`,
    `POS-0001 Printer offline\n${texts.noDayNow}`,
  ]);
  // The history says who moved it and why, to the customer too.
  const history = await f.t.query(api.tickets.listTicketActivity, { token: TOKEN.customer, id });
  expect(history.filter(event => event.reason !== undefined).map(event => event.reason)).toEqual(["We want to test it with your printer first."]);
});

test("“We're on it” and the day, set in the same two minutes, are one message", async () => {
  const f = await days(), id = await f.create("Printer offline");
  vi.setSystemTime(MORNING);
  await f.plan(id, TUESDAY);
  await f.wait(MINUTE);
  await f.status(id, "in_progress");
  await f.send();
  expect(f.words()).toEqual([`POS-0001 Printer offline\n${texts.working}\n\n${texts.plannedFor(named(TUESDAY))} ${texts.plannedHint}`]);
});

test("a day set at night waits for the morning, and is read as it is then", async () => {
  const f = await days(), id = await f.create("Printer offline");
  vi.setSystemTime(at(FRIDAY, 22, 30));
  await f.plan(id, TUESDAY);
  await f.send(HOUR);
  await f.plan(id, WEDNESDAY, "Waiting for a part");
  await f.send(HOUR);
  expect(line.pushMessages).not.toHaveBeenCalled();
  await f.send(8 * HOUR);
  // The group never heard the first day, so this one is not a move.
  expect(f.words()).toEqual([`POS-0001 Printer offline\n${texts.plannedFor(named(WEDNESDAY))} ${texts.plannedHint}`]);
});

test("a day never reaches a chat that may not see the Ticket, or while LINE is off", async () => {
  const f = await days();
  const restricted = await f.create("Wages are wrong", TOKEN.customer, { restricted: true });
  const elsewhere = await f.t.mutation(fixtures.customer, { username: "someoneelse", projectIds: [f.projectId] });
  const foreign = await f.create("Somebody else", elsewhere.session), own = await f.create("Printer offline");
  vi.setSystemTime(MORNING);
  for (const id of [restricted, foreign]) await f.plan(id, TUESDAY);
  await f.send();
  await f.t.run(({ db }) => db.patch(f.chatId, { notify: "off" }));
  await f.plan(own, TUESDAY);
  await f.send();
  await f.t.run(({ db }) => db.patch(f.chatId, { notify: "own" }));
  vi.stubEnv("LINE_TALK_ENABLED", "false");
  await f.plan(own, WEDNESDAY);
  await f.say("when");
  await f.send();
  expect(line.pushMessages).not.toHaveBeenCalled();
  expect(line.replyMessages).not.toHaveBeenCalled();
  // The day itself is kept.
  expect((await f.ticket(own)).plannedFor).toBe(WEDNESDAY);
});

test("“when” is answered from the saved day, about one issue or all the open ones", async () => {
  const f = await days(), printer = await f.create("Printer offline"), dates = await f.create("Dates are wrong");
  const restricted = await f.create("Wages are wrong", TOKEN.customer, { restricted: true });
  vi.setSystemTime(MORNING);
  await f.plan(printer, TUESDAY);
  await f.send();
  await f.say("when POS-1?");
  expect(f.answers().at(-1)).toBe(`POS-0001 Printer offline\n${texts.plannedFor(named(TUESDAY))} ${texts.plannedHint}`);
  await f.say("เมื่อไหร่ครับ");
  expect(f.answers().at(-1)).toContain(`POS-0001 Printer offline`);
  expect(f.answers().at(-1)).toContain(named(TUESDAY));
  expect(f.answers().at(-1)).toContain("POS-0002 Dates are wrong");
  expect(f.answers().at(-1)).toContain(texts.toldTeam);
  expect(f.answers().at(-1)).not.toContain("Wages");
  // Asked again the same day: the answer is the same, and staff hear of it once.
  await f.say("when POS-2");
  expect(f.answers().at(-1)).toBe(`POS-0002 Dates are wrong\n${texts.noDay} ${texts.toldTeam}`);
  expect(await f.inbox()).toEqual([{ kind: "asked_when", ticketId: dates, read: false }]);
  // A day answers it.
  await f.plan(dates, WEDNESDAY);
  expect(await f.inbox()).toEqual([]);

  const before = f.answers().length;
  await f.say("when POS-3");
  await f.say("when POS-99");
  expect(f.answers()).toHaveLength(before);
  expect((await f.ticket(restricted)).nudged).toBeUndefined();
});

test("the list of what is open shows each day", async () => {
  const f = await days(), id = await f.create("Printer offline");
  vi.setSystemTime(MORNING);
  await f.plan(id, TUESDAY);
  await f.say("status");
  expect(f.answers().at(-1)).toContain(texts.listDay(named(TUESDAY)));
  // Saying it was enough: no second message follows.
  await f.send();
  expect(line.pushMessages).not.toHaveBeenCalled();
});

test("staff are reminded at nine on the workday before and on the day, once each", async () => {
  const f = await days(), id = await f.create("Printer offline", TOKEN.owner);
  const waiting = await f.create("Waits for the customer"), closed = await f.create("Already fixed");
  // The day reminders work without LINE.
  vi.stubEnv("LINE_TALK_ENABLED", "false");
  vi.setSystemTime(MORNING);
  for (const ticket of [id, waiting, closed]) await f.plan(ticket, TUESDAY);
  await f.status(waiting, "waiting");
  await f.status(closed, "done");

  await f.remind(at(MONDAY, 8, 59));
  expect(await f.inbox()).toEqual([]);
  await f.remind(at(MONDAY, 9));
  await f.remind(at(MONDAY, 10));
  expect(await f.inbox()).toEqual([{ kind: "due_tomorrow", ticketId: id, read: false }]);
  await f.remind(at(TUESDAY, 9));
  await f.remind(at(TUESDAY, 15));
  // Today takes the place of the unread tomorrow.
  expect(await f.inbox()).toEqual([{ kind: "due_today", ticketId: id, read: false }]);
  await f.t.mutation(api.staff_inbox.markTicketRead, { token: TOKEN.primary, ticketId: id });
  await f.remind(at(TUESDAY, 16));
  expect(await f.inbox()).toEqual([{ kind: "due_today", ticketId: id, read: true }]);
});

test("a reminder goes to whoever has the Ticket, and not to somebody who turned it off", async () => {
  const f = await days(), id = await f.create("Printer offline", TOKEN.owner);
  vi.setSystemTime(MORNING);
  const { version } = await f.ticket(id);
  await f.t.mutation(api.ticket_routing.assign, { token: TOKEN.owner, ticketId: id, expectedVersion: version, assignee: STAFF.backup, held: false });
  await f.plan(id, TUESDAY);
  await f.remind(at(MONDAY, 9));
  expect(await f.inbox(TOKEN.backup)).toHaveLength(1);
  expect(await f.inbox()).toEqual([]);
  await f.t.mutation(api.staff_inbox.setPreference, { token: TOKEN.backup, projectId: f.projectId, category: "nudge", enabled: false });
  expect(await f.inbox(TOKEN.backup)).toEqual([]);
  await f.remind(at(TUESDAY, 9));
  expect(await f.inbox(TOKEN.backup)).toEqual([]);
});

test("a day chosen after its reminder time is not repeated back", async () => {
  const f = await days(), id = await f.create("Printer offline");
  vi.setSystemTime(at(MONDAY, 11));
  await f.plan(id, TUESDAY);
  await f.remind(at(MONDAY, 12));
  expect(await f.inbox()).toEqual([]);
  await f.remind(at(TUESDAY, 9));
  expect(await f.inbox()).toEqual([{ kind: "due_today", ticketId: id, read: false }]);
});

test("three workdays without a word to the group bring one reminder", async () => {
  const f = await days(), id = await f.create("Printer offline"), waiting = await f.create("Waits for the customer");
  vi.setSystemTime(MORNING);
  await f.reply(id, "We are looking at it.");
  await f.reply(waiting, "Which printer?");
  await f.status(waiting, "waiting");
  await f.send();
  // Friday's news: Monday, Tuesday and Wednesday pass in silence.
  await f.remind(at(WEDNESDAY, 15));
  expect(await f.inbox()).toEqual([]);
  await f.remind(at(THURSDAY, 8));
  expect(await f.inbox()).toEqual([]);
  await f.remind(at(THURSDAY, 9));
  await f.remind(at(THURSDAY, 10));
  await f.remind(at(addDays(THURSDAY, 4), 9));
  expect(await f.inbox()).toEqual([{ kind: "quiet", ticketId: id, read: false }]);

  // News answers the reminder, and three more quiet workdays bring the next.
  await f.reply(id, "Still on it.");
  await f.send();
  expect(await f.inbox()).toEqual([]);
  await f.remind(at(addDays(THURSDAY, 14), 9));
  expect(await f.inbox()).toEqual([{ kind: "quiet", ticketId: id, read: false }]);
});

test("no quiet reminder while LINE is off or the chat is muted", async () => {
  const f = await days(), id = await f.create("Printer offline");
  vi.setSystemTime(MORNING);
  await f.reply(id, "We are looking at it.");
  await f.send();
  await f.t.run(({ db }) => db.patch(f.chatId, { notify: "off" }));
  await f.remind(at(THURSDAY, 9));
  await f.t.run(({ db }) => db.patch(f.chatId, { notify: "own" }));
  vi.stubEnv("LINE_TALK_ENABLED", "false");
  await f.remind(at(THURSDAY, 10));
  expect(await f.inbox()).toEqual([]);
  vi.stubEnv("LINE_TALK_ENABLED", "true");
  await f.remind(at(THURSDAY, 11));
  expect(await f.inbox()).toEqual([{ kind: "quiet", ticketId: id, read: false }]);
});

test("only a day from today to a year ahead, on an open Ticket, set by staff", async () => {
  const f = await days(), id = await f.create("Printer offline");
  vi.setSystemTime(MORNING);
  await expect(f.plan(id, addDays(FRIDAY, -1))).rejects.toThrow("INVALID_PLANNED_DAY");
  await expect(f.plan(id, addDays(FRIDAY, 367))).rejects.toThrow("INVALID_PLANNED_DAY");
  await expect(f.plan(id, FRIDAY + HOUR)).rejects.toThrow("INVALID_PLANNED_DAY");
  await expect(f.plan(id, TUESDAY, undefined, TOKEN.customer)).rejects.toThrow();
  await f.plan(id, FRIDAY);
  await expect(f.plan(id, TUESDAY, "x".repeat(201))).rejects.toThrow("PLANNED_REASON_TOO_LONG");
  const { eventId } = await f.plan(id, TUESDAY) as { eventId: Id<"ticketEvents"> };
  await f.plan(id, WEDNESDAY);
  await expect(f.t.mutation(api.tickets.undoPlannedFor, { token: TOKEN.owner, eventId, expectedVersion: (await f.ticket(id)).version }))
    .rejects.toThrow("PLANNED_UNDO_UNAVAILABLE");
  expect((await f.t.query(api.tickets.getTicket, { token: TOKEN.customer, id }))?.plannedFor).toBe(WEDNESDAY);
  await f.status(id, "done");
  await expect(f.plan(id, THURSDAY)).rejects.toThrow("PLANNED_TICKET_CLOSED");
  // What is there can still be removed.
  await f.plan(id, undefined);
});

/** A group that heard from the team on Friday morning, about one Ticket. */
async function toldFriday() {
  const f = await days(), id = await f.create("Printer offline");
  vi.setSystemTime(MORNING);
  await f.reply(id, "We are looking at it.");
  await f.send();
  const clock = async () => (await f.t.run(({ db }) => db.query("lineAiTicketLinks").withIndex("by_ticket", q => q.eq("ticketId", id)).unique()))!.heardAt;
  return { ...f, id, clock };
}
const quiet = (ticketId: Id<"tickets">) => [{ kind: "quiet", ticketId, read: false }];

test("asking or tapping in the group does not count as the team writing", async () => {
  const f = await days(), id = await f.create("Printer offline");
  vi.setSystemTime(MORNING);
  await f.status(id, "done");
  await f.send();
  const [question] = f.pushed().flat();
  const clock = async () => (await f.t.run(({ db }) => db.query("lineAiTicketLinks").withIndex("by_ticket", q => q.eq("ticketId", id)).unique()))!.heardAt;
  const told = await clock();

  vi.setSystemTime(at(MONDAY, 10));
  await f.tap(question.taps[texts.fixedNo]);
  expect(await f.ticket(id)).toMatchObject({ status: "in_progress" });
  vi.setSystemTime(at(TUESDAY, 10));
  await f.say("status");
  await f.say("when");
  await f.say("when POS-1");
  expect(line.replyMessages).toHaveBeenCalledTimes(4);
  expect(await clock()).toBe(told);

  await f.remind(at(THURSDAY, 9));
  expect(await f.inbox()).toContainEqual(quiet(id)[0]);
  // Asking again takes nothing back.
  await f.say("status");
  await f.say("when");
  expect(await f.inbox()).toContainEqual(quiet(id)[0]);
});

test("a message LINE refused leaves the quiet reminder and its clock alone", async () => {
  const f = await toldFriday(), told = await f.clock();
  line.pushMessages.mockResolvedValue("rejected");
  vi.setSystemTime(at(TUESDAY, 10));
  await f.reply(f.id, "Refused by LINE.");
  await f.send();
  expect(line.pushMessages).toHaveBeenCalledTimes(2);
  expect(await f.clock()).toBe(told);
  await f.remind(at(THURSDAY, 9));
  expect(await f.inbox()).toEqual(quiet(f.id));
  await f.reply(f.id, "Refused again.");
  await f.send();
  expect(await f.inbox()).toEqual(quiet(f.id));
  // Once the team really writes, it is answered.
  line.pushMessages.mockResolvedValue("accepted");
  await f.reply(f.id, "Still on it.");
  await f.send();
  expect(await f.inbox()).toEqual([]);
  expect(await f.clock()).toBeGreaterThan(at(THURSDAY, 9));
});

test("a message that may have arrived counts", async () => {
  const f = await toldFriday(), told = (await f.clock())!;
  line.pushMessages.mockResolvedValue("unknown");
  vi.setSystemTime(at(TUESDAY, 10));
  await f.reply(f.id, "Did this get there?");
  await f.send();
  for (const wait of [30_000, 5 * MINUTE]) await f.send(wait + 10);
  expect(await f.clock()).toBeGreaterThan(told);
});

test("a reminder that reaches nobody is tried again the same day", async () => {
  const f = await toldFriday(), due = await f.create("Dates are wrong");
  await f.t.run(async ({ db }) => { for (const member of await db.query("projectIntakeStaff").collect()) await db.delete(member._id); });
  await f.plan(due, THURSDAY);
  await f.send();
  await f.remind(at(THURSDAY, 9));
  for (const [ticketId] of [[f.id], [due]]) {
    const { version } = await f.ticket(ticketId);
    vi.setSystemTime(at(THURSDAY, 11));
    await f.t.mutation(api.ticket_routing.assign, { token: TOKEN.owner, ticketId, expectedVersion: version, assignee: STAFF.backup, held: false });
  }
  await f.remind(at(THURSDAY, 12));
  expect((await f.inbox(TOKEN.backup)).map(item => `${item.kind} ${item.ticketId}`).sort()).toEqual([`due_today ${due}`, `quiet ${due}`, `quiet ${f.id}`].sort());
});

test("a Ticket that waits for the customer shows no day or quiet reminder, and still shows who asked", async () => {
  const f = await toldFriday(), due = await f.create("Dates are wrong"), asked = await f.create("Wrong total");
  await f.plan(due, THURSDAY);
  await f.say("when POS-3");
  await f.send();
  await f.remind(at(THURSDAY, 9));
  const kinds = async () => (await f.inbox()).map(item => item.kind).sort();
  // The Ticket that is due heard its day on Friday, so it is quiet too.
  expect(await kinds()).toEqual(["asked_when", "due_today", "quiet", "quiet"]);
  // Waiting, without a word to the chat: the reminders are about the team's turn.
  vi.stubEnv("LINE_TALK_ENABLED", "false");
  for (const id of [f.id, due, asked]) await f.status(id, "waiting");
  expect(await kinds()).toEqual(["asked_when"]);
});

test("a day on Monday or Saturday is named on Friday, and the Saturday one again on its day", async () => {
  const f = await days(), monday = await f.create("Printer offline"), saturday = await f.create("Dates are wrong");
  // The next Friday, before nine.
  const friday = addDays(FRIDAY, 7);
  vi.setSystemTime(at(friday, 8));
  await f.plan(monday, addDays(friday, 3));
  await f.plan(saturday, addDays(friday, 1));
  await f.remind(at(friday, 9));
  const listed = async () => (await f.inbox()).map(item => `${item.kind} ${item.ticketId}`).sort();
  expect(await listed()).toEqual([`due_tomorrow ${monday}`, `due_tomorrow ${saturday}`].sort());
  await f.remind(at(addDays(friday, 1), 9));
  expect(await listed()).toEqual([`due_tomorrow ${monday}`, `due_today ${saturday}`].sort());
});

test("a day moved twice is one message, and moved and moved back is none", async () => {
  const f = await days(), id = await f.create("Printer offline");
  vi.setSystemTime(MORNING);
  await f.plan(id, TUESDAY);
  await f.send();
  await f.plan(id, WEDNESDAY, "First reason");
  await f.wait(MINUTE / 2);
  await f.plan(id, THURSDAY, "Second reason");
  await f.send();
  await f.plan(id, TUESDAY, "Sooner");
  await f.wait(MINUTE / 2);
  await f.plan(id, THURSDAY, "Back again");
  await f.send();
  expect(f.words().slice(1)).toEqual([`POS-0001 Printer offline\n${texts.newDay(named(THURSDAY))}\n${texts.why("Second reason")}`]);
});

test("a chat the bot left hears no day and brings no quiet reminder", async () => {
  const f = await toldFriday();
  await f.plan(f.id, THURSDAY);
  await f.receive({ type: "leave" });
  await f.send();
  await f.remind(at(WEDNESDAY, 9));
  await f.remind(at(addDays(THURSDAY, 4), 9));
  expect(line.pushMessages).toHaveBeenCalledOnce();
  expect((await f.inbox()).filter(item => item.kind === "quiet")).toEqual([]);
});
