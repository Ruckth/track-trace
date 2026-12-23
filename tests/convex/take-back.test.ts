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
  const undoWithdraw = async (askId: Id<"customerAsks">, expectedVersion: number, token = TOKEN.owner) => {
    tick();
    return await t.mutation(api.asks.undoWithdraw, { token, id: askId, expectedVersion });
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
  const { version } = await f.withdraw(id);
  expect(await f.row()).toMatchObject({ status: "acknowledged", version });
  await f.undoWithdraw(id, version);

  expect(await f.row()).toMatchObject({ status: "waiting", customerQueueGroup: "waiting", openAsks: waiting.openAsks, latestReply: waiting.latestReply });
  // One alert for the question, and no word of the change that was taken back.
  expect(await f.alerts()).toEqual(before);
  await f.t.mutation(api.asks.answer, { token: TOKEN.customer, id, answers: [{ questionId: "q1", choices: ["yes"] }], requestId: "after-undo" });
  // Withdrawing again would still find where the Ticket came from.
  const next = await f.ask("And the printer?");
  await f.withdraw(next);
  expect((await f.row()).status).toBe("waiting");
  await expect(f.undoWithdraw(next, (await f.row()).version, TOKEN.customer)).rejects.toThrow("STAFF_ONLY");
});

test("a question the customer had opened comes back without a second alert", async () => {
  const f = await setup();
  const id = await f.ask();
  await f.t.mutation(api.asks.markSeen, { token: TOKEN.customer, id });
  const { version } = await f.withdraw(id);
  await f.undoWithdraw(id, version);
  expect(await f.t.query(api.inbox.unread, { token: TOKEN.customer, projectId: f.projectId })).toEqual([]);
  // A second tap changes nothing.
  expect(await f.undoWithdraw(id, (await f.row()).version)).toEqual({ version: (await f.row()).version });
});

test("a withdrawal cannot be undone over a newer change, a resolved Ticket or a step that moved on", async () => {
  const f = await setup();
  const first = await f.ask();
  const { version } = await f.withdraw(first);
  await f.status("in_progress");
  await expect(f.undoWithdraw(first, version)).rejects.toThrow("VERSION_CONFLICT");
  const second = await f.ask();
  await f.status("done");
  // Resolving ended this one; undoing the resolve is what brings it back.
  await expect(f.undoWithdraw(second, (await f.row()).version)).rejects.toThrow("ASK_CONFLICT");

  // Asked again in other words. The Ticket waits all along, so its version cannot tell.
  const replaced = await setup();
  await replaced.ask("Which printer?");
  const old = await replaced.ask("Which till?");
  const gone = await replaced.withdraw(old);
  await replaced.ask("Which till number?");
  expect((await replaced.row()).version).toBe(gone.version);
  await expect(replaced.undoWithdraw(old, gone.version)).rejects.toThrow("ASK_CONFLICT");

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
  await steps.undoWithdraw(asked, taken.version);
  expect((await build()).ask).toMatchObject({ state: "open" });

  const again = await steps.withdraw(asked);
  await steps.t.mutation(api.steps.decide, { token, id: steps.id, part: "totals", step: "build", revision: (await build()).revision, decision: { kind: "answer", answer: "Yes" } });
  await expect(steps.undoWithdraw(asked, again.version)).rejects.toThrow("ASK_CONFLICT");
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

test("Undo of an assignment passes on what the customer said meanwhile", async () => {
  const f = await setup();
  const assign = async (assignee?: string) => await f.t.mutation(api.ticket_routing.assign, {
    token: TOKEN.owner, ticketId: f.id, area: "hardware", assignee, held: false, expectedVersion: (await f.row()).version,
  });
  const replies = async (token: string) => (await f.t.query(api.staff_inbox.page, { token, projectId: f.projectId, paginationOpts })).page
    .filter(item => item.category === "reply").length;
  await assign(STAFF.primary);
  const wrong = await assign(STAFF.backup);
  f.tick();
  await f.t.mutation(api.conversations.send, { token: TOKEN.customer, id: f.id, expectedVersion: (await f.row()).version, body: "It is stuck again.", requestId: "meanwhile" });
  expect([await replies(TOKEN.primary), await replies(TOKEN.backup)]).toEqual([0, 1]);
  await f.t.mutation(api.ticket_routing.undoAssign, { token: TOKEN.owner, eventId: wrong.eventId });
  expect([await replies(TOKEN.primary), await replies(TOKEN.backup)]).toEqual([1, 0]);

  // Nothing was said: nobody hears anything.
  const again = await assign(STAFF.backup);
  f.tick();
  await f.t.mutation(api.ticket_routing.undoAssign, { token: TOKEN.owner, eventId: again.eventId });
  expect(await replies(TOKEN.primary)).toBe(1);
});

test("the customer's archive lists the newest archived, however old the issue is", async () => {
  const f = await setup();
  const { t, projectId } = f;
  const archive = async (id: Id<"tickets">, token: string) => {
    f.tick();
    await t.mutation(api.tickets.archiveTicket, { token, id, expectedVersion: 0 });
  };
  for (let index = 0; index < 21; index++) await archive(await f.create(`Newer ${index}`, TOKEN.customer), TOKEN.owner);
  await archive(f.id, TOKEN.customer);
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
