import { expect, test, vi } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { parsePlanFile } from "../../shared/ticket-steps";
import { fixtures } from "./identity-harness";
import { routingFixture, setupRoutingTestClock, STAFF, TOKEN } from "./ticket-routing-fixture";

setupRoutingTestClock();

const DAY = 86_400_000;
const paginationOpts = { numItems: 30, cursor: null };

async function setup() {
  const f = await routingFixture();
  const { t, projectId } = f;
  const id = await f.create("Drawer stuck", TOKEN.customer);
  const row = async () => (await t.run(ctx => ctx.db.get(id)))!;
  const tick = () => vi.advanceTimersByTime(1_000);
  let sequence = 0;
  const ask = async (prompt = "Does it open now?") => {
    tick();
    return (await t.mutation(api.asks.sendYesNo, { token: TOKEN.owner, ticketId: id, prompt, requestId: `ask-${++sequence}` })).id;
  };
  const withdraw = async (askId: Id<"customerAsks">) => { tick(); return (await t.mutation(api.asks.withdraw, { token: TOKEN.owner, id: askId }))!; };
  const undoWithdraw = async (askId: Id<"customerAsks">, gone: { version: number; withdrawnAt: number }, token = TOKEN.owner) => {
    tick();
    return await t.mutation(api.asks.undoWithdraw, { token, id: askId, expectedVersion: gone.version, withdrawnAt: gone.withdrawnAt });
  };
  const status = async (next: "acknowledged" | "in_progress" | "done") => {
    tick();
    return await t.mutation(api.tickets.updateTicketStatus, { token: TOKEN.owner, id, status: next, expectedVersion: (await row()).version });
  };
  const alerts = async () => (await t.query(api.inbox.page, { token: TOKEN.customer, projectId, paginationOpts })).page.map(item => item.kind);
  return { ...f, id, row, tick, ask, withdraw, undoWithdraw, status, alerts };
}

test("Undo gives the customer the same question back and the Ticket waits again", async () => {
  const f = await setup();
  await f.status("acknowledged");
  const id = await f.ask();
  const waiting = await f.row();
  const before = await f.alerts();
  const gone = await f.withdraw(id);
  expect(await f.row()).toMatchObject({ status: "acknowledged", version: gone.version });
  await f.undoWithdraw(id, gone);

  expect(await f.row()).toMatchObject({ status: "waiting", customerQueueGroup: "waiting", openAsks: waiting.openAsks, latestReply: waiting.latestReply });
  // One alert for the question, and no word of the change that was taken back.
  expect(await f.alerts()).toEqual(before);
  await f.t.mutation(api.asks.answer, { token: TOKEN.customer, id, answers: [{ questionId: "q1", choices: ["yes"] }], requestId: "after-undo" });
  // Withdrawing again would still find where the Ticket came from.
  const next = await f.ask("And the printer?");
  const second = await f.withdraw(next);
  expect((await f.row()).status).toBe("waiting");
  await expect(f.undoWithdraw(next, second, TOKEN.customer)).rejects.toThrow("STAFF_ONLY");
});

test("Undo of a withdrawal brings back the alerts it removed, and no others", async () => {
  const f = await setup();
  const unread = async () => (await f.t.query(api.inbox.unread, { token: TOKEN.customer, projectId: f.projectId })).map(item => item.kind);
  const id = await f.ask();
  await f.t.mutation(api.asks.markSeen, { token: TOKEN.customer, id });
  const opened = await f.withdraw(id);
  await f.undoWithdraw(id, opened);
  expect(await unread()).toEqual([]);
  // A second tap changes nothing.
  expect(await f.undoWithdraw(id, { ...opened, version: (await f.row()).version })).toEqual({ version: (await f.row()).version });

  // Reminded since: the reminder is what comes back.
  f.tick();
  await f.t.mutation(api.asks.remind, { token: TOKEN.owner, id });
  const before = await f.alerts();
  const reminded = await f.withdraw(id);
  expect(await unread()).not.toContain("reminder");
  await f.undoWithdraw(id, reminded);
  expect(await unread()).toEqual(["reminder"]);
  expect(await f.alerts()).toEqual(before);

  // The alert was read, the question never opened.
  const read = await setup();
  const other = await read.ask();
  await read.t.run(async ctx => { for (const item of await ctx.db.query("customerInbox").collect()) await ctx.db.patch(item._id, { readAt: Date.now() }); });
  const alerts = await read.alerts();
  await read.undoWithdraw(other, await read.withdraw(other));
  expect(await read.alerts()).toEqual(alerts);
  expect(await read.t.query(api.inbox.unread, { token: TOKEN.customer, projectId: read.projectId })).toEqual([]);

  // Archiving and restoring hid the alert from the customer, so Undo has none to give back.
  const hidden = await setup();
  const old = await hidden.ask();
  await hidden.t.run(async ctx => {
    const ticket = (await ctx.db.get(hidden.id))!;
    await ctx.db.patch(hidden.id, { inboxVisibilityVersion: (ticket.inboxVisibilityVersion ?? 0) + 1 });
  });
  expect(await hidden.alerts()).toEqual([]);
  await hidden.undoWithdraw(old, await hidden.withdraw(old));
  expect(await hidden.alerts()).not.toContain("ask");
});

test("an old Undo leaves a later withdrawal alone", async () => {
  const f = await setup();
  await f.ask("Which printer?");
  const id = await f.ask("Which till?");
  const first = await f.withdraw(id);
  await f.undoWithdraw(id, first);
  const second = await f.withdraw(id);
  // The Ticket waits all along, so its version cannot tell.
  expect(second.version).toBe(first.version);
  await expect(f.undoWithdraw(id, first)).rejects.toThrow("ASK_CONFLICT");
  await f.undoWithdraw(id, second);
  expect((await f.row()).openAsks).toHaveLength(2);
});

test("a withdrawal cannot be undone over a newer change, a resolved Ticket or a step that moved on", async () => {
  const f = await setup();
  const first = await f.ask();
  const stale = await f.withdraw(first);
  await f.status("in_progress");
  await expect(f.undoWithdraw(first, stale)).rejects.toThrow("VERSION_CONFLICT");
  const second = await f.ask();
  await f.status("done");
  // Resolving ended this one; undoing the resolve is what brings it back.
  await expect(f.undoWithdraw(second, { version: (await f.row()).version, withdrawnAt: Date.now() })).rejects.toThrow("ASK_CONFLICT");

  // Asked again in other words. The Ticket waits all along, so its version cannot tell.
  const replaced = await setup();
  await replaced.ask("Which printer?");
  const old = await replaced.ask("Which till?");
  const gone = await replaced.withdraw(old);
  await replaced.ask("Which till number?");
  expect((await replaced.row()).version).toBe(gone.version);
  await expect(replaced.undoWithdraw(old, gone)).rejects.toThrow("ASK_CONFLICT");

  const steps = await setup();
  const { ticketNumber, projectKey } = await steps.row();
  const ticket = formatTicketNumber(ticketNumber, projectKey);
  const token = TOKEN.owner;
  const plan = async () => (await steps.t.query(api.steps.forTicket, { token, id: steps.id }))!;
  const build = async () => (await plan()).parts[0].steps.find(step => step.key === "build")!;
  await steps.t.mutation(api.steps.savePlan, { token, ticket, ...parsePlanFile({ screens: { parts: ["Totals"] } }) });
  await steps.t.mutation(api.steps.approve, { token, id: steps.id, revision: (await plan()).revision });
  await steps.t.mutation(api.steps.update, { token, ticket, updates: [{ target: "totals.build", state: "stuck" }], question: "Is tax inside?" });
  steps.tick();
  await steps.t.mutation(api.steps.decide, { token, id: steps.id, part: "totals", step: "build", revision: (await build()).revision, decision: { kind: "ask" } });
  const [{ id: asked }] = await steps.t.query(api.asks.forTicket, { token, ticketId: steps.id });
  const taken = await steps.withdraw(asked);
  await steps.undoWithdraw(asked, taken);
  expect((await build()).ask).toMatchObject({ state: "open" });

  const again = await steps.withdraw(asked);
  await steps.t.mutation(api.steps.decide, { token, id: steps.id, part: "totals", step: "build", revision: (await build()).revision, decision: { kind: "answer", answer: "Yes" } });
  await expect(steps.undoWithdraw(asked, again)).rejects.toThrow("ASK_CONFLICT");
});

test("Undo puts an assignment back with the first person's own alert", async () => {
  const f = await setup();
  const assign = async (assignee: string | undefined) => await f.t.mutation(api.ticket_routing.assign, {
    token: TOKEN.owner, ticketId: f.id, area: "hardware", assignee, held: false, expectedVersion: (await f.row()).version,
  });
  const undo = (eventId: Id<"ticketAssignmentEvents">, token = TOKEN.owner) => f.t.mutation(api.ticket_routing.undoAssign, { token, eventId });
  const items = async (token: string) => (await f.t.query(api.staff_inbox.page, { token, projectId: f.projectId, paginationOpts })).page
    .filter(item => item.category === "assignment").map(item => item.id);

  const first = await assign(STAFF.primary);
  const assigned = await f.row();
  const heard = await items(TOKEN.primary);
  const second = await assign(STAFF.backup);
  expect(await items(TOKEN.backup)).toHaveLength(1);
  // Only the latest change can be taken back, and only by staff.
  await expect(undo(first.eventId)).rejects.toThrow("VERSION_CONFLICT");
  await expect(undo(second.eventId, TOKEN.customer)).rejects.toThrow("STAFF_ONLY");
  await undo(second.eventId);
  expect(await f.row()).toMatchObject({ assignment: assigned.assignment, assigneeStaffId: STAFF.primary, assigneeEventId: first.eventId });
  expect(await items(TOKEN.primary)).toEqual(heard);
  expect(await items(TOKEN.backup)).toEqual([]);
  await expect(undo(second.eventId)).rejects.toThrow("VERSION_CONFLICT");

  // The first assignment of a Ticket goes back to nobody.
  const fresh = await f.create("Second Ticket", TOKEN.customer);
  const only = await f.t.mutation(api.ticket_routing.assign, { token: TOKEN.owner, ticketId: fresh, assignee: STAFF.primary, held: false, expectedVersion: 0 });
  await undo(only.eventId);
  const row = (await f.t.run(ctx => ctx.db.get(fresh)))!;
  expect([row.assignment, row.assigneeStaffId, row.assigneeEventId]).toEqual([undefined, undefined, undefined]);
  expect((await f.t.query(api.ticket_routing.getAssignment, { token: TOKEN.owner, ticketId: fresh }))!.events).toHaveLength(2);
});

test("Undo of an assignment passes on what the customer said meanwhile, once", async () => {
  const f = await setup();
  const assign = async (assignee: string, held = false) => await f.t.mutation(api.ticket_routing.assign, {
    token: TOKEN.owner, ticketId: f.id, area: "hardware", assignee, held, expectedVersion: (await f.row()).version,
  });
  const undo = async ({ eventId }: { eventId: Id<"ticketAssignmentEvents"> }) => { f.tick(); await f.t.mutation(api.ticket_routing.undoAssign, { token: TOKEN.owner, eventId }); };
  const say = async (body: string) => {
    f.tick();
    await f.t.mutation(api.conversations.send, { token: TOKEN.customer, id: f.id, expectedVersion: (await f.row()).version, body, requestId: body });
  };
  const replies = async (token: string) => (await f.t.query(api.staff_inbox.page, { token, projectId: f.projectId, paginationOpts })).page
    .filter(item => item.category === "reply").map(({ id, read }) => ({ id, read }));
  const quiet = (enabled: boolean) => f.t.mutation(api.staff_inbox.setPreference, { token: TOKEN.backup, projectId: f.projectId, category: "reply", enabled });
  await assign(STAFF.primary);
  const wrong = await assign(STAFF.backup);
  await say("It is stuck again.");
  expect([(await replies(TOKEN.primary)).length, (await replies(TOKEN.backup)).length]).toEqual([0, 1]);
  await undo(wrong);
  expect([(await replies(TOKEN.primary)).length, (await replies(TOKEN.backup)).length]).toEqual([1, 0]);

  // Nothing was said: nobody hears anything.
  await f.t.mutation(api.staff_inbox.markTicketRead, { token: TOKEN.primary, ticketId: f.id });
  const heard = await replies(TOKEN.primary);
  expect(heard).toMatchObject([{ read: true }]);
  await undo(await assign(STAFF.backup));
  expect(await replies(TOKEN.primary)).toEqual(heard);

  // The same person all along, who read it: only the hold is undone.
  const hold = await assign(STAFF.primary, true);
  await say("Still stuck.");
  await f.t.mutation(api.staff_inbox.markTicketRead, { token: TOKEN.primary, ticketId: f.id });
  const own = await replies(TOKEN.primary);
  await undo(hold);
  expect(await replies(TOKEN.primary)).toEqual(own);
  expect(own.every(item => item.read)).toBe(true);

  // Whoever had it meanwhile takes no alerts, so nothing of theirs says that the customer wrote.
  await quiet(false);
  const silent = await assign(STAFF.backup);
  await say("Anyone there?");
  await undo(silent);
  expect((await replies(TOKEN.primary)).filter(item => !item.read)).toHaveLength(1);
  await f.t.mutation(api.staff_inbox.markTicketRead, { token: TOKEN.primary, ticketId: f.id });

  // Taking back an earlier answer leaves the message and the answer that came later. The Ticket waits already, so its version stays.
  const [early, later] = [await f.ask("Which till?"), await f.ask("Which printer?")];
  const answer = async (id: Id<"customerAsks">) => {
    f.tick();
    await f.t.mutation(api.asks.answer, { token: TOKEN.customer, id, answers: [{ questionId: "q1", choices: ["yes"] }], requestId: `answer-${id}` });
  };
  const retract = (id: Id<"customerAsks">) => f.t.mutation(api.asks.retract, { token: TOKEN.customer, id });
  const unread = async (token: string) => (await f.t.query(api.staff_inbox.page, { token, projectId: f.projectId, paginationOpts })).page
    .filter(item => item.category === "reply" && !item.read).map(item => item.event);
  await answer(early);
  const away = await assign(STAFF.backup);
  await say("Now it is green.");
  await answer(later);
  await retract(early);
  await undo(away);
  expect(await unread(TOKEN.primary)).toEqual(["answers"]);
  await retract(later);
  expect(await unread(TOKEN.primary)).toEqual(["reply"]);

  // Undoing that Undo passes on nothing from before it.
  await f.t.mutation(api.staff_inbox.markTicketRead, { token: TOKEN.primary, ticketId: f.id });
  const [latest] = (await f.t.query(api.ticket_routing.getAssignment, { token: TOKEN.owner, ticketId: f.id }))!.events;
  await quiet(true);
  await undo({ eventId: latest.id });
  expect((await f.row()).assigneeStaffId).toBe(STAFF.backup);
  expect(await unread(TOKEN.backup)).toEqual([]);
});

test("the customer's archive lists what they archived last, however much staff archived", async () => {
  const f = await setup();
  const { t, projectId } = f;
  // A full look back of newer issues, all archived by staff.
  await t.run(async ctx => {
    const { _id, _creationTime, ...row } = (await ctx.db.get(f.id))!;
    for (let index = 0; index < 200; index++) await ctx.db.insert("tickets", { ...row, ticketNumber: 1_000 + index, lifecycle: "archived", archivedAt: Date.now() });
  });
  f.tick();
  await t.mutation(api.tickets.archiveTicket, { token: TOKEN.customer, id: f.id, expectedVersion: 0 });
  expect((await t.query(api.tickets.ownArchivedTickets, { token: TOKEN.customer, projectId })).map(row => row._id)).toEqual([f.id]);
});

test("a customer brings back what they archived themselves, and nothing else", async () => {
  const f = await setup();
  const { t, projectId } = f;
  const other = (await t.mutation(fixtures.customer, { username: "neighbour", projectIds: [projectId] })).session;
  const list = (token = TOKEN.customer) => t.query(api.tickets.ownArchivedTickets, { token, projectId });
  const restore = async (id = f.id, token = TOKEN.customer) => await t.mutation(api.tickets.restoreOwnTicket, {
    token, id, expectedVersion: (await t.run(ctx => ctx.db.get(id)))!.version,
  });
  expect(await list()).toEqual([]);
  await expect(restore()).rejects.toThrow("TICKET_UNAVAILABLE");

  await t.mutation(api.tickets.archiveTicket, { token: TOKEN.customer, id: f.id, expectedVersion: 0 });
  const archivedAt = (await f.row()).archivedAt!;
  expect(await list()).toEqual([{ _id: f.id, projectKey: "POS", ticketNumber: 1, title: "Drawer stuck", version: 1, archivedAt, restoreUntil: archivedAt + 30 * DAY }]);
  expect(await list(other)).toEqual([]);
  await expect(restore(f.id, other)).rejects.toThrow("TICKET_UNAVAILABLE");
  await expect(t.mutation(api.tickets.restoreOwnTicket, { token: TOKEN.customer, id: f.id, expectedVersion: 0 })).rejects.toThrow("VERSION_CONFLICT");
  await restore();
  expect(await f.row()).toMatchObject({ lifecycle: "active", version: 2 });
  expect(await f.row()).not.toHaveProperty("archivedAt");
  expect(await list()).toEqual([]);
  // Their own tap is not news to them.
  expect(await f.alerts()).toEqual([]);

  // What staff archive stays with staff, even after the customer once archived it.
  await t.mutation(api.tickets.archiveTicket, { token: TOKEN.owner, id: f.id, expectedVersion: 2 });
  expect(await list()).toEqual([]);
  await expect(restore()).rejects.toThrow("TICKET_UNAVAILABLE");
  await t.mutation(api.tickets.restoreTicket, { token: TOKEN.owner, id: f.id, expectedVersion: 3 });

  await t.mutation(api.tickets.archiveTicket, { token: TOKEN.customer, id: f.id, expectedVersion: 4 });
  await t.run(async ctx => {
    const member = await ctx.db.query("projectMembers").withIndex("by_project", q => q.eq("projectId", projectId).eq("customerId", f.customerId)).unique();
    await ctx.db.delete(member!._id);
  });
  expect(await list()).toEqual([]);
  await expect(restore()).rejects.toThrow("TICKET_UNAVAILABLE");
});
