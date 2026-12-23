import { expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { ARCHIVE_RETENTION_MS } from "../../convex/domain/media_jobs";
import type { AskQuestion } from "../../shared/customer-asks";
import { fixtures } from "./identity-harness";
import { NOW, routingFixture, setupRoutingTestClock, STAFF, TOKEN } from "./ticket-routing-fixture";

setupRoutingTestClock();

const DAY = 86_400_000;
const paginationOpts = { numItems: 30, cursor: null };
const questions: AskQuestion[] = [
  { id: "q1", prompt: "Which date format?", answer: "one", required: true, case: { kind: "text", text: "Export → open in Excel" },
    options: [{ id: "dmy", label: "31/12/2026", recommended: true, example: { kind: "code", body: "date\n31/12/2026" } }, { id: "iso", label: "2026-12-31" }] },
  { id: "q2", prompt: "Anything else?", answer: "text", required: false, options: [] },
];
const picked = [{ questionId: "q1", choices: ["dmy"], note: "Same as receipts" }];

async function setup() {
  const f = await routingFixture();
  const { t, projectId } = f;
  const bob = (await t.mutation(fixtures.customer, { username: "otherbob", projectIds: [projectId] })).session;
  const ticketId = await f.create("Export dates are wrong", TOKEN.customer);
  const ticket = async (id = ticketId) => (await t.run(ctx => ctx.db.get(id)))!;
  /** Lets `latestReply`, locks and events carry distinct times. */
  const tick = (ms = 1_000) => vi.advanceTimersByTime(ms);
  let sequence = 0;
  const draft = async (id = ticketId, extra: Record<string, unknown> = {}) => t.mutation(api.asks.saveDraft, {
    token: TOKEN.owner, ticketId: id, title: "Export format", questions, requestId: `draft-${++sequence}`, ...extra,
  });
  const send = async (id = ticketId, extra: Record<string, unknown> = {}) => {
    const saved = await draft(id, extra);
    tick();
    await t.mutation(api.asks.send, { token: TOKEN.owner, id: saved.id, expectedRevision: saved.revision });
    return saved.id;
  };
  const yesNo = async (prompt = "Did the printer work today?", id = ticketId) => {
    tick();
    return (await t.mutation(api.asks.sendYesNo, { token: TOKEN.owner, ticketId: id, prompt, requestId: `yesno-${++sequence}` })).id;
  };
  const answer = async (id: Id<"customerAsks">, answers: { questionId: string; choices?: string[]; note?: string }[] = picked, requestId = `answer-${++sequence}`) => {
    tick();
    return await t.mutation(api.asks.answer, { token: TOKEN.customer, id, answers, requestId });
  };
  const status = async (next: Doc<"tickets">["status"], id = ticketId) => {
    tick();
    return await t.mutation(api.tickets.updateTicketStatus, { token: TOKEN.owner, id, status: next, expectedVersion: (await ticket(id)).version });
  };
  const undo = async (eventId: Id<"ticketEvents">, id = ticketId) => {
    tick();
    return await t.mutation(api.tickets.undoTicketStatus, { token: TOKEN.owner, eventId, expectedVersion: (await ticket(id)).version });
  };
  const reply = async (token: string, body: string, extra: Record<string, unknown> = {}) => {
    tick();
    return await t.mutation(api.conversations.send, { token, id: ticketId, body, requestId: `reply-${++sequence}`, ...extra });
  };
  const get = (id: Id<"customerAsks">, token = TOKEN.customer) => t.query(api.asks.get, { token, id });
  const forTicket = (token = TOKEN.customer, id = ticketId) => t.query(api.asks.forTicket, { token, ticketId: id });
  const thread = async (token = TOKEN.customer) => (await t.query(api.conversations.page, { token, id: ticketId, paginationOpts })).page;
  const customerItems = async () => (await t.query(api.inbox.page, { token: TOKEN.customer, projectId, paginationOpts })).page;
  const unread = () => t.query(api.inbox.unread, { token: TOKEN.customer, projectId });
  const staffItems = async (token = TOKEN.primary) => (await t.query(api.staff_inbox.page, { token, projectId, paginationOpts })).page
    .filter(item => item.category === "reply");
  const count = (token = TOKEN.primary) => t.query(api.staff_inbox.unreadCount, { token, projectId });
  const group = async (name: "active" | "waiting" | "done") => (await t.query(api.tickets.pageTickets, {
    token: TOKEN.customer, projectId, lifecycle: "active", customerGroup: name, paginationOpts,
  })).page.map(row => row._id);
  const expectGroup = async (name: "active" | "waiting" | "done", id = ticketId) => {
    expect((await ticket(id)).customerQueueGroup).toBe(name);
    for (const other of ["active", "waiting", "done"] as const) expect((await group(other)).includes(id), other).toBe(other === name);
  };
  const confirm = async (fixed: boolean) => {
    tick();
    return await t.mutation(api.asks.confirmFixed, { token: TOKEN.customer, ticketId, fixed, expectedVersion: (await ticket()).version });
  };
  const undoConfirm = async () => {
    tick();
    return await t.mutation(api.asks.undoConfirmFixed, { token: TOKEN.customer, ticketId, expectedVersion: (await ticket()).version });
  };
  const assign = async (assignee: string | undefined, id = ticketId) => t.mutation(api.ticket_routing.assign, {
    token: TOKEN.owner, ticketId: id, area: "hardware", assignee, held: false, expectedVersion: (await ticket(id)).version,
  });
  return { ...f, bob, ticketId, ticket, tick, draft, send, yesNo, answer, status, undo, reply, get, forTicket, thread,
    customerItems, unread, staffItems, count, group, expectGroup, confirm, undoConfirm, assign };
}

test("drafts replay safely, reject stale revisions and incomplete sends, and stay hidden from customers", async () => {
  const f = await setup();
  const incomplete = [{ ...questions[0], options: [questions[0].options[0]] }];
  const first = await f.draft(f.ticketId, { questions: incomplete, requestId: "same" });
  expect(first).toMatchObject({ revision: 1, state: "draft" });
  expect(await f.draft(f.ticketId, { questions: incomplete, requestId: "same" })).toEqual(first);
  await expect(f.draft(f.ticketId, { requestId: "same" })).rejects.toThrow("REQUEST_ID_CONFLICT");
  await expect(f.t.mutation(api.asks.send, { token: TOKEN.owner, id: first.id, expectedRevision: 1 })).rejects.toThrow("ASK_INCOMPLETE");

  const second = await f.draft(f.ticketId, { id: first.id, expectedRevision: 1 });
  expect(second.revision).toBe(2);
  // Saving the same content changes nothing; the retry of the create still finds the row.
  expect((await f.draft(f.ticketId, { id: first.id, expectedRevision: 2 })).revision).toBe(2);
  // It returns what it created, so sending from that retry cannot send a colleague's later edit.
  expect(await f.draft(f.ticketId, { questions: incomplete, requestId: "same" })).toEqual(first);
  await expect(f.draft(f.ticketId, { id: first.id, expectedRevision: 1 })).rejects.toThrow("ASK_CONFLICT");
  await expect(f.t.mutation(api.asks.send, { token: TOKEN.owner, id: first.id, expectedRevision: 1 })).rejects.toThrow("ASK_CONFLICT");

  expect(await f.forTicket()).toEqual([]);
  await expect(f.get(first.id)).rejects.toThrow("ASK_UNAVAILABLE");
  expect(await f.thread()).toEqual([]);
  expect((await f.ticket()).openAsks).toBeUndefined();
  expect(await f.forTicket(TOKEN.owner)).toMatchObject([{ id: first.id, state: "draft", revision: 2, questionCount: 2 }]);
  expect(await f.get(first.id, TOKEN.owner)).toMatchObject({ questions });

  for (let index = 0; index < 4; index++) await f.draft();
  await expect(f.draft()).rejects.toThrow("ASK_LIMIT");
  await f.t.mutation(api.asks.deleteDraft, { token: TOKEN.owner, id: first.id });
  await expect(f.get(first.id, TOKEN.owner)).rejects.toThrow("ASK_UNAVAILABLE");
  expect(await f.t.run(ctx => ctx.db.query("questionSets").collect())).toHaveLength(4);
  await expect(f.draft(f.ticketId, { title: "x".repeat(121) })).rejects.toThrow("ASK_TOO_LARGE");
  await expect(f.draft(f.ticketId, { questions: Array.from({ length: 11 }, (_, i) => ({ ...questions[1], id: `q${i}` })) })).rejects.toThrow("ASK_TOO_LARGE");
  await expect(f.draft(f.ticketId, { questions: [questions[0], questions[0]] })).rejects.toThrow("ASK_INVALID");
  await expect(f.draft(f.ticketId, { neededBy: NOW + 400 * DAY })).rejects.toThrow("ASK_INVALID");

  // Staff-only Tickets and archived Tickets take no questions.
  const internalOnly = await f.create("No customer", TOKEN.owner);
  await expect(f.draft(internalOnly)).rejects.toThrow("ASK_UNAVAILABLE");
  expect(await f.forTicket(TOKEN.owner, internalOnly)).toEqual([]);
});

test("a card pictures the case first, and a long row of steps keeps its end", async () => {
  const f = await setup();
  const send = async (text: string) => {
    f.tick();
    const saved = await f.draft(f.ticketId, { title: "", questions: [{ ...questions[0], case: { kind: "text", text } }] });
    await f.t.mutation(api.asks.send, { token: TOKEN.owner, id: saved.id, expectedRevision: 1 });
    return (await f.ticket()).openAsks!.at(-1)!.example;
  };
  expect(await send("Sale → Print → Two copies")).toEqual({ kind: "text", text: "Sale → Print → Two copies" });
  expect(await send(`${"Sale → ".repeat(30)}Two copies`)).toEqual({ kind: "text", text: "… → Two copies" });
  expect((await send("x".repeat(300)))!.text).toHaveLength(120);
});

test("sending moves the Ticket to Waiting once, posts one message and tells the customer", async () => {
  const f = await setup();
  await f.status("in_progress");
  const neededBy = NOW + 3 * DAY;
  const saved = await f.draft(f.ticketId, { neededBy, title: "" });
  f.tick();
  const { moved, ...sent } = await f.t.mutation(api.asks.send, { token: TOKEN.owner, id: saved.id, expectedRevision: 1 });
  // Only the call that sent it knows how the Ticket moved on; a replay does not guess.
  expect(moved).toEqual({ from: 1, to: 2 });
  expect(await f.t.mutation(api.asks.send, { token: TOKEN.owner, id: saved.id, expectedRevision: 1 })).toEqual(sent);
  const row = await f.ticket();
  expect(row).toMatchObject({ status: "waiting", latestReply: { role: "staff", excerpt: "Which date format?", awaitingCustomer: false },
    openAsks: [{ id: saved.id, kind: "questions", title: "Which date format?", questionCount: 2, neededBy,
      example: { kind: "text", text: "Export → open in Excel" } }] });
  await f.expectGroup("waiting");
  const posts = await f.thread();
  expect(posts).toHaveLength(1);
  expect(posts[0]).toMatchObject({ role: "staff", body: "Which date format?", requestReply: false,
    ask: { id: saved.id, state: "open", questionCount: 2, locked: false, neededBy } });
  expect((await f.customerItems())[0]).toMatchObject({ kind: "ask", ticketId: f.ticketId, read: false });
  expect(await f.unread()).toMatchObject([{ ticketId: f.ticketId, kind: "ask" }]);
  // A sent ask is frozen.
  await expect(f.draft(f.ticketId, { id: saved.id, expectedRevision: 1 })).rejects.toThrow("ASK_CONFLICT");
  await expect(f.t.mutation(api.asks.deleteDraft, { token: TOKEN.owner, id: saved.id })).rejects.toThrow("ASK_CONFLICT");
  const detail = await f.t.query(api.tickets.getTicket, { token: TOKEN.customer, id: f.ticketId });
  expect(detail?.openAsks).toHaveLength(1);
});

test("yes or no questions replay, conflict on new content and respect limits and Resolved", async () => {
  const f = await setup();
  const args = { token: TOKEN.owner, ticketId: f.ticketId, prompt: "Is the drawer open?", requestId: "yn-1" };
  const { moved, ...first } = await f.t.mutation(api.asks.sendYesNo, args);
  expect(moved).toEqual({ from: 0, to: 1 });
  expect(await f.t.mutation(api.asks.sendYesNo, args)).toEqual(first);
  // Waiting already: a second question leaves the version alone.
  expect((await f.t.mutation(api.asks.sendYesNo, { ...args, requestId: "yn-2" })).moved).toEqual({ from: 1, to: 1 });
  await expect(f.t.mutation(api.asks.sendYesNo, { ...args, prompt: "Other?" })).rejects.toThrow("REQUEST_ID_CONFLICT");
  await expect(f.t.mutation(api.asks.sendYesNo, { ...args, requestId: "yn-past", neededBy: NOW - DAY })).rejects.toThrow("ASK_INVALID");
  await expect(f.t.mutation(api.asks.sendYesNo, { ...args, requestId: "yn-blank", prompt: " " })).rejects.toThrow("ASK_INCOMPLETE");
  for (let index = 0; index < 3; index++) await f.yesNo(`Question ${index}`);
  await expect(f.yesNo("Sixth")).rejects.toThrow("ASK_LIMIT");
  expect((await f.ticket()).openAsks).toHaveLength(5);
  await f.status("done");
  await expect(f.yesNo("After")).rejects.toThrow("TICKET_RESOLVED");
  // The retry of an ask sent before resolving still succeeds.
  expect((await f.t.mutation(api.asks.sendYesNo, args)).id).toBe(first.id);
});

test("only the owner reads and answers; staff and customers keep to their own operations", async () => {
  const f = await setup();
  const id = await f.send();
  await expect(f.get(id, f.bob)).rejects.toThrow("ASK_UNAVAILABLE");
  await expect(f.forTicket(f.bob)).rejects.toThrow("ASK_UNAVAILABLE");
  const args = { id, answers: picked, requestId: "x" };
  await expect(f.t.mutation(api.asks.answer, { token: f.bob, ...args })).rejects.toThrow("ASK_UNAVAILABLE");
  await expect(f.t.mutation(api.asks.markSeen, { token: f.bob, id })).rejects.toThrow("ASK_UNAVAILABLE");
  await expect(f.t.mutation(api.asks.retract, { token: f.bob, id })).rejects.toThrow("ASK_UNAVAILABLE");
  await expect(f.t.mutation(api.asks.confirmFixed, { token: f.bob, ticketId: f.ticketId, fixed: true, expectedVersion: 1 })).rejects.toThrow("ASK_UNAVAILABLE");
  await expect(f.t.mutation(api.asks.answer, { token: TOKEN.owner, ...args })).rejects.toThrow("CUSTOMER_ONLY");
  await expect(f.t.mutation(api.asks.send, { token: TOKEN.customer, id, expectedRevision: 1 })).rejects.toThrow("STAFF_ONLY");
  await expect(f.t.mutation(api.asks.withdraw, { token: TOKEN.customer, id })).rejects.toThrow("STAFF_ONLY");
  await expect(f.t.mutation(api.asks.remind, { token: TOKEN.customer, id })).rejects.toThrow("STAFF_ONLY");
  const view = await f.get(id);
  expect(view).toMatchObject({ id, state: "open", questions });
  expect(view).not.toHaveProperty("revision");
  expect(view).not.toHaveProperty("seenAt");
  expect((await f.forTicket())[0]).not.toHaveProperty("questions");

  await f.t.mutation(api.asks.markSeen, { token: TOKEN.customer, id });
  const seenAt = (await f.get(id, TOKEN.owner) as { seenAt?: number }).seenAt;
  expect(seenAt).toBeDefined();
  f.tick();
  await f.t.mutation(api.asks.markSeen, { token: TOKEN.customer, id });
  expect((await f.get(id, TOKEN.owner) as { seenAt?: number }).seenAt).toBe(seenAt);
  expect(await f.unread()).toEqual([]);

  // Losing Project access closes every read.
  await f.t.mutation(api.projects.removeProjectMember, { token: TOKEN.owner, customerId: f.customerId, projectId: f.projectId });
  await expect(f.get(id)).rejects.toThrow("ASK_UNAVAILABLE");
});

test("answers validate, replay, change until staff start work, and unlock on undo", async () => {
  const f = await setup();
  const id = await f.send();
  await expect(f.answer(id, [])).rejects.toThrow("ASK_ANSWER_INCOMPLETE");
  await expect(f.answer(id, [{ questionId: "q9", choices: ["dmy"] }])).rejects.toThrow("ASK_INVALID");
  await expect(f.answer(id, [{ questionId: "q1", choices: ["dmy", "unsure"] }])).rejects.toThrow("ASK_INVALID");
  const first = await f.answer(id, picked, "one");
  expect(await f.answer(id, picked, "one")).toEqual(first);
  await expect(f.answer(id, [{ questionId: "q1", choices: ["iso"] }], "one")).rejects.toThrow("REQUEST_ID_CONFLICT");
  expect(await f.ticket()).toMatchObject({ status: "waiting",
    latestReply: { role: "customer", excerpt: "31/12/2026", awaitingCustomer: false, answeredCustomerRequest: true, fromAnswers: true } });
  expect((await f.ticket()).openAsks).toBeUndefined();
  await f.expectGroup("active");
  expect((await f.thread())[0].ask).toMatchObject({ state: "answered", answeredAt: first.answeredAt });

  const changed = await f.answer(id, [{ questionId: "q1", choices: ["unsure"] }]);
  expect(changed.answeredAt).toBe(first.answeredAt);
  expect(changed.changedAt).toBeGreaterThan(first.answeredAt);
  expect((await f.forTicket(TOKEN.owner))[0]).toMatchObject({ state: "answered", changedAt: changed.changedAt, questions,
    answers: [{ questionId: "q1", choices: ["unsure"] }] });

  const started = await f.status("in_progress");
  expect(await f.get(id)).toMatchObject({ locked: true, answers: [{ choices: ["unsure"] }] });
  await expect(f.answer(id)).rejects.toThrow("ASK_LOCKED");
  await expect(f.t.mutation(api.asks.retract, { token: TOKEN.customer, id })).rejects.toThrow("ASK_LOCKED");
  await f.undo(started.eventId!);
  expect(await f.get(id)).toMatchObject({ locked: false });
  expect(await f.ticket()).toMatchObject({ status: "waiting", latestReply: { answeredCustomerRequest: true } });
  await f.expectGroup("active");
  await f.answer(id);
});

test("resolving withdraws open asks and locks answers; undo restores exactly those", async () => {
  const f = await setup();
  const answered = await f.send();
  await f.answer(answered);
  const open = await f.yesNo();
  const resolved = await f.status("done");
  expect(await f.ticket()).toMatchObject({ status: "done", customerCheck: "asked" });
  expect((await f.ticket()).openAsks).toBeUndefined();
  await f.expectGroup("waiting");
  const gone = await f.get(open);
  expect(gone).toMatchObject({ state: "withdrawn", withdrawnReason: "resolved", title: "" });
  expect(gone).not.toHaveProperty("questions");
  expect((await f.thread())[0]).toMatchObject({ body: "", ask: { state: "withdrawn", title: "" } });
  expect((await f.thread(TOKEN.owner))[0]).toMatchObject({ body: "Did the printer work today?" });
  expect(await f.get(open, TOKEN.owner)).toMatchObject({ questions: [{ prompt: "Did the printer work today?" }] });
  await expect(f.answer(open, [{ questionId: "q1", choices: ["yes"] }])).rejects.toThrow("ASK_WITHDRAWN");

  await f.undo(resolved.eventId!);
  expect((await f.ticket()).customerCheck).toBeUndefined();
  expect((await f.ticket()).openAsks).toMatchObject([{ id: open, title: "Did the printer work today?" }]);
  expect(await f.get(answered)).toMatchObject({ state: "answered", locked: false });
  expect(await f.get(open)).toMatchObject({ state: "open" });
  await f.expectGroup("waiting");

  // An ask locked earlier stays locked when a later event is undone.
  await f.status("in_progress");
  const again = await f.status("done");
  await f.undo(again.eventId!);
  expect(await f.get(answered)).toMatchObject({ locked: true });
});

test("neither resolving nor Undo withdraws a question that nobody saw", async () => {
  const f = await setup();
  const seen = await f.yesNo("Which till?");
  const { version } = await f.ticket();
  const resolve = (seenAsks: Id<"customerAsks">[]) => f.t.mutation(api.tickets.updateTicketStatus, { token: TOKEN.owner, id: f.ticketId, status: "done", expectedVersion: version, seenAsks });
  // A colleague asks while the first question is being confirmed. The Ticket waits already, so its version stays.
  const other = await f.yesNo("Which printer?");
  expect((await f.ticket()).version).toBe(version);
  await expect(resolve([seen])).rejects.toThrow("VERSION_CONFLICT");
  expect(await f.get(other)).toMatchObject({ state: "open" });
  await resolve([seen, other]);

  // Opened again by mistake, and asked something before the Undo.
  const reopened = await f.status("waiting");
  const late = await f.yesNo("Does it print now?");
  await expect(f.undo(reopened.eventId!)).rejects.toThrow("STATUS_UNDO_UNAVAILABLE");
  expect(await f.get(late)).toMatchObject({ state: "open" });
  await f.t.mutation(api.asks.withdraw, { token: TOKEN.owner, id: late });
  expect((await f.ticket()).status).toBe("waiting");
  await f.undo(reopened.eventId!);
  expect((await f.ticket()).status).toBe("done");
});

test("withdrawing returns the Ticket where it was, unless something is left or was answered", async () => {
  const f = await setup();
  await f.status("acknowledged");
  const first = await f.send();
  const second = await f.yesNo();
  await f.t.mutation(api.asks.withdraw, { token: TOKEN.owner, id: first });
  expect((await f.ticket()).status).toBe("waiting");
  f.tick();
  await f.t.mutation(api.asks.withdraw, { token: TOKEN.owner, id: second });
  await f.t.mutation(api.asks.withdraw, { token: TOKEN.owner, id: second });
  expect((await f.customerItems()).every(item => item.kind === "status")).toBe(true);
  expect(await f.ticket()).toMatchObject({ status: "acknowledged", customerQueueGroup: "active" });
  expect((await f.ticket()).openAsks).toBeUndefined();
  expect((await f.ticket()).latestReply).toBeUndefined();
  expect(await f.forTicket()).toMatchObject([{ state: "withdrawn", title: "" }, { state: "withdrawn", title: "" }]);

  const third = await f.send();
  const fourth = await f.yesNo();
  await f.answer(third);
  await f.t.mutation(api.asks.withdraw, { token: TOKEN.owner, id: fourth });
  expect((await f.ticket()).status).toBe("waiting");
  await f.expectGroup("active");
  await expect(f.t.mutation(api.asks.withdraw, { token: TOKEN.owner, id: third })).rejects.toThrow("ASK_CONFLICT");
});

test("a withdrawn question never leaves the customer a turn with nothing to answer", async () => {
  const f = await setup();
  const withdraw = async (id: Id<"customerAsks">) => { f.tick(); await f.t.mutation(api.asks.withdraw, { token: TOKEN.owner, id }); };
  // They wrote instead of answering.
  await f.status("in_progress");
  const first = await f.send();
  await f.reply(TOKEN.customer, "Please just pick one");
  await withdraw(first);
  expect(await f.ticket()).toMatchObject({ status: "waiting", latestReply: { excerpt: "Please just pick one", answeredCustomerRequest: true } });
  await f.expectGroup("active");

  // A status mistake and its undo do not change where the Ticket goes back to.
  await f.status("in_progress");
  const second = await f.send();
  await f.undo((await f.status("acknowledged")).eventId!);
  await withdraw(second);
  expect((await f.ticket()).status).toBe("in_progress");
  await f.expectGroup("active");

  // An answer taken back counts as nothing said.
  const third = await f.yesNo();
  await f.answer(third, [{ questionId: "q1", choices: ["yes"] }]);
  f.tick();
  await f.t.mutation(api.asks.retract, { token: TOKEN.customer, id: third });
  await withdraw(third);
  expect((await f.ticket()).status).toBe("in_progress");

  // Staff who set Waiting themselves keep it, with the written reply still owed.
  await f.status("waiting");
  await withdraw(await f.send());
  expect((await f.ticket()).status).toBe("waiting");
  await f.expectGroup("waiting");
});

test("undoing a status change gives back whose turn it was", async () => {
  const f = await setup();
  await f.reply(TOKEN.owner, "Please describe the printer", { requestReply: true, expectedVersion: (await f.ticket()).version });
  const id = await f.send();
  await f.answer(id);
  await f.undo((await f.status("in_progress")).eventId!);
  // The answered question is not the written reply they still owe.
  expect(await f.ticket()).toMatchObject({ status: "waiting", latestReply: { role: "customer", fromAnswers: true, awaitingCustomer: true } });
  await f.expectGroup("waiting");
  const request = await f.t.query(api.conversations.openRequest, { token: TOKEN.customer, id: f.ticketId });
  await f.reply(TOKEN.customer, "A blue one", { expectedVersion: (await f.ticket()).version, answeringRequest: true, answerRequest: request!._id });
  await f.undo((await f.status("in_progress")).eventId!);
  expect((await f.ticket()).latestReply).toMatchObject({ excerpt: "A blue one", answeredCustomerRequest: true, awaitingCustomer: false });
  await f.expectGroup("active");

  // A confirmed fix stays confirmed.
  await f.status("done");
  await f.confirm(true);
  await f.undo((await f.status("in_progress")).eventId!);
  expect(await f.ticket()).toMatchObject({ status: "done", customerCheck: "confirmed" });
  await f.expectGroup("done");
});

test("resolving removes a withdrawn question's wording and its dot", async () => {
  const f = await setup();
  await f.status("in_progress");
  await f.reply(TOKEN.owner, "Looking into it", { requestReply: false });
  await f.yesNo("Secret wording?");
  const resolved = await f.status("done");
  const seen = await f.t.query(api.tickets.getTicket, { token: TOKEN.customer, id: f.ticketId });
  expect(seen?.latestReply).toMatchObject({ role: "staff", excerpt: "Looking into it" });
  expect((await f.customerItems()).some(item => item.kind === "ask")).toBe(false);
  await f.undo(resolved.eventId!);
  expect((await f.ticket()).latestReply).toMatchObject({ excerpt: "Secret wording?" });
  await f.expectGroup("waiting");
});

test("taking something back never hides an earlier unread message from staff", async () => {
  const f = await setup();
  await f.assign(STAFF.primary);
  const a = await f.yesNo("Question A");
  const b = await f.yesNo("Question B");
  await f.reply(TOKEN.customer, "The printer is on fire");
  await f.answer(a, [{ questionId: "q1", choices: ["yes"] }]);
  await f.answer(b, [{ questionId: "q1", choices: ["no"] }]);
  await f.answer(b, [{ questionId: "q1", choices: ["yes"] }]);
  expect(await f.staffItems()).toMatchObject([{ event: "answers", read: false }]);
  const retract = async (id: Id<"customerAsks">) => { f.tick(); await f.t.mutation(api.asks.retract, { token: TOKEN.customer, id }); };
  await retract(b);
  expect(await f.staffItems()).toMatchObject([{ event: "answers", read: false }]);
  await retract(a);
  expect(await f.staffItems()).toMatchObject([{ event: "reply", read: false }]);
  expect(await f.count()).toBe(1);

  // The same for "Is it fixed?".
  await f.status("done");
  await f.confirm(true);
  expect(await f.staffItems()).toMatchObject([{ event: "fixed" }]);
  await f.undoConfirm();
  expect(await f.staffItems()).toMatchObject([{ event: "reply" }]);
  await f.confirm(false);
  expect(await f.staffItems()).toMatchObject([{ event: "not_fixed" }]);
  await f.undoConfirm();
  expect(await f.staffItems()).toMatchObject([{ event: "reply", read: false }]);
});

test("a malformed question link is simply unavailable", async () => {
  const f = await setup();
  for (const id of ["nonsense", "", f.ticketId]) {
    await expect(f.t.query(api.asks.get, { token: TOKEN.customer, id })).rejects.toThrow("ASK_UNAVAILABLE");
  }
});

test("reminders are limited to once a day", async () => {
  const f = await setup();
  const id = await f.send();
  const first = await f.t.mutation(api.asks.remind, { token: TOKEN.owner, id });
  expect((await f.ticket()).openAsks).toMatchObject([{ remindedAt: first.remindedAt }]);
  expect(await f.unread()).toMatchObject([{ kind: "reminder" }]);
  f.tick(DAY - 1);
  await expect(f.t.mutation(api.asks.remind, { token: TOKEN.owner, id })).rejects.toThrow("ASK_REMINDED");
  f.tick(1);
  await f.t.mutation(api.asks.remind, { token: TOKEN.owner, id });
  await f.answer(id);
  await expect(f.t.mutation(api.asks.remind, { token: TOKEN.owner, id })).rejects.toThrow("ASK_CONFLICT");
});

test("a quick yes or no answer can be taken back, restoring the previous preview", async () => {
  const f = await setup();
  const id = await f.yesNo();
  const before = (await f.ticket()).latestReply;
  expect(await f.unread()).toMatchObject([{ kind: "ask" }]);
  await f.answer(id, [{ questionId: "q1", choices: ["no"], note: "Only register 2" }]);
  // Answering from a list counts as seen and clears the dot.
  expect(await f.unread()).toEqual([]);
  expect(await f.get(id, TOKEN.owner)).toHaveProperty("seenAt");
  expect((await f.ticket()).latestReply).toMatchObject({ excerpt: "No" });
  expect((await f.thread())[0].ask).toMatchObject({ reply: { choice: "no", text: "Only register 2" } });
  expect(await f.staffItems()).toMatchObject([{ event: "answers" }]);
  await f.t.mutation(api.asks.retract, { token: TOKEN.customer, id });
  await f.t.mutation(api.asks.retract, { token: TOKEN.customer, id });
  expect((await f.ticket()).latestReply).toEqual(before);
  expect((await f.ticket()).openAsks).toMatchObject([{ id }]);
  expect((await f.thread())[0].ask).not.toHaveProperty("reply");
  expect(await f.staffItems()).toEqual([]);
  await f.expectGroup("waiting");

  // Two answers taken back oldest first leave neither behind.
  const other = await f.yesNo("Is the drawer open?");
  await f.answer(id, [{ questionId: "q1", choices: ["yes"] }]);
  await f.answer(other, [{ questionId: "q1", choices: ["no"] }]);
  f.tick();
  await f.t.mutation(api.asks.retract, { token: TOKEN.customer, id });
  expect((await f.ticket()).latestReply).toMatchObject({ role: "customer", excerpt: "No" });
  f.tick();
  await f.t.mutation(api.asks.retract, { token: TOKEN.customer, id: other });
  expect((await f.ticket()).latestReply).toMatchObject({ role: "staff", excerpt: "Is the drawer open?" });
  await f.t.mutation(api.asks.withdraw, { token: TOKEN.owner, id: other });

  // A newer message keeps its preview.
  await f.answer(id, [{ questionId: "q1", choices: ["yes"] }]);
  await f.reply(TOKEN.owner, "Thanks, checking", { requestReply: false });
  await f.t.mutation(api.asks.retract, { token: TOKEN.customer, id });
  expect((await f.ticket()).latestReply).toMatchObject({ role: "staff", excerpt: "Thanks, checking" });
});

test("a plain reply request and an ask stay open together and clear separately", async () => {
  const f = await setup();
  await f.reply(TOKEN.owner, "Which register?", { expectedVersion: 0 });
  const id = await f.send();
  expect(await f.ticket()).toMatchObject({ status: "waiting", latestReply: { awaitingCustomer: true } });
  await f.answer(id);
  expect((await f.ticket()).latestReply).toMatchObject({ role: "customer", awaitingCustomer: true });
  expect((await f.ticket()).latestReply?.answeredCustomerRequest).toBeUndefined();
  await f.expectGroup("waiting");
  const request = await f.t.query(api.conversations.openRequest, { token: TOKEN.customer, id: f.ticketId });
  expect(request?.body).toBe("Which register?");
  await f.reply(TOKEN.customer, "Register 2", { expectedVersion: (await f.ticket()).version, answeringRequest: true, answerRequest: request!._id });
  await f.expectGroup("active");

  // Without a plain request, an ordinary message while an ask is open is not an answer.
  await f.yesNo();
  await expect(f.reply(TOKEN.customer, "Also this", { expectedVersion: (await f.ticket()).version, answeringRequest: true, answerRequest: null }))
    .rejects.toThrow("VERSION_CONFLICT");
  await f.reply(TOKEN.customer, "Also this");
  await f.expectGroup("waiting");
});

test("a fixed check: confirm, not fixed, undo of both and the shop reward", async () => {
  const f = await setup();
  await f.assign(STAFF.primary);
  await f.status("done");
  const wallet = () => f.t.run(async ctx => (await ctx.db.query("shopWallets").withIndex("by_staff", q => q.eq("staffId", STAFF.primary as Id<"staff">)).unique())?.bolts);
  const paid = await wallet();
  expect(paid).toBeGreaterThan(0);
  await f.confirm(true);
  await f.confirm(true);
  expect((await f.ticket()).customerCheck).toBe("confirmed");
  await f.expectGroup("done");
  expect(await f.staffItems()).toMatchObject([{ event: "fixed" }]);
  await f.undoConfirm();
  expect((await f.ticket()).customerCheck).toBe("asked");
  await f.expectGroup("waiting");

  const itemsBefore = (await f.customerItems()).length;
  await f.confirm(false);
  expect(await f.ticket()).toMatchObject({ status: "in_progress" });
  expect((await f.ticket()).customerCheck).toBeUndefined();
  await f.expectGroup("active");
  expect(await wallet()).toBe(0);
  expect(await f.staffItems()).toMatchObject([{ event: "not_fixed" }]);
  // The customer's own verdict is not news to them.
  expect((await f.customerItems()).filter(item => !item.read).length).toBeLessThanOrEqual(itemsBefore);
  const event = await f.t.run(async ctx => (await ctx.db.query("ticketEvents").withIndex("by_ticket", q => q.eq("ticketId", f.ticketId)).order("desc").first())!);
  expect(event).toMatchObject({ actorRole: "customer", actorCustomerId: f.customerId, action: "status_changed" });

  await f.undoConfirm();
  expect(await f.ticket()).toMatchObject({ status: "done", customerCheck: "asked" });
  expect(await wallet()).toBe(paid);

  // A staff change after the reopen ends the undo.
  await f.confirm(false);
  await f.status("acknowledged");
  await expect(f.undoConfirm()).rejects.toThrow("STATUS_UNDO_UNAVAILABLE");
  await expect(f.confirm(true)).rejects.toThrow("ASK_UNAVAILABLE");

  // Tickets resolved before this feature have no check but can still be reopened.
  await f.status("done");
  await f.t.run(ctx => ctx.db.patch(f.ticketId, { customerCheck: undefined, customerQueueGroup: "done" }));
  await expect(f.t.mutation(api.asks.confirmFixed, { token: TOKEN.customer, ticketId: f.ticketId, fixed: false, expectedVersion: 0 })).rejects.toThrow("VERSION_CONFLICT");
  await f.confirm(false);
  expect((await f.ticket()).status).toBe("in_progress");
});

test("queue groups follow every customer state, with and without the backfill", async () => {
  const f = await setup();
  await f.expectGroup("active");
  await f.status("waiting");
  await f.expectGroup("waiting");
  await f.status("in_progress");
  const id = await f.yesNo();
  await f.status("in_progress");
  await f.expectGroup("waiting");
  await f.answer(id, [{ questionId: "q1", choices: ["yes"] }]);
  await f.expectGroup("active");

  const open = await f.create("Open ask", TOKEN.customer);
  await f.yesNo("Now?", open);
  const asked = await f.create("Resolved", TOKEN.customer);
  await f.status("done", asked);
  const fixed = await f.create("Confirmed", TOKEN.customer);
  await f.status("done", fixed);
  await f.t.mutation(api.asks.confirmFixed, { token: TOKEN.customer, ticketId: fixed, fixed: true, expectedVersion: 1 });
  const expected = { waiting: [asked, open], done: [fixed], active: [f.ticketId] };
  for (const name of ["waiting", "done", "active"] as const) expect(await f.group(name)).toEqual(expected[name]);

  // Rows without a stored group are filtered with the same meaning, then the backfill restores it.
  await f.t.run(async ctx => {
    for (const row of await ctx.db.query("tickets").collect()) await ctx.db.patch(row._id, { customerQueueGroup: undefined });
  });
  for (const name of ["waiting", "done", "active"] as const) expect(await f.group(name), name).toEqual(expected[name]);
  await f.t.mutation(internal.customer_queue_migration.backfill, {});
  expect(await f.t.query(internal.customer_queue_migration.audit, {})).toMatchObject({ missing: 0, mismatched: 0 });
  for (const name of ["waiting", "done", "active"] as const) expect(await f.group(name)).toEqual(expected[name]);
});

test("customer alerts ignore the status preference, collapse unread replies and clear on open", async () => {
  const f = await setup();
  await f.t.mutation(api.inbox.setPreference, { token: TOKEN.customer, projectId: f.projectId, enabled: false });
  await f.reply(TOKEN.owner, "First", { requestReply: false });
  await f.reply(TOKEN.owner, "Second", { requestReply: false });
  expect(await f.customerItems()).toMatchObject([{ kind: "reply", read: false }]);
  await f.status("acknowledged");
  expect(await f.customerItems()).toHaveLength(1);
  const id = await f.send();
  expect(await f.customerItems()).toMatchObject([{ kind: "ask" }, { kind: "reply" }]);
  expect(await f.unread()).toHaveLength(1);
  expect(await f.t.mutation(api.inbox.markTicketRead, { token: f.bob, ticketId: f.ticketId })).toBe(false);
  expect(await f.t.mutation(api.inbox.markTicketRead, { token: TOKEN.customer, ticketId: f.ticketId })).toBe(true);
  expect(await f.unread()).toEqual([]);
  // Archive and restore hide everything from before.
  await f.t.mutation(api.asks.remind, { token: TOKEN.owner, id });
  await f.t.mutation(api.tickets.archiveTicket, { token: TOKEN.owner, id: f.ticketId, expectedVersion: (await f.ticket()).version });
  expect(await f.unread()).toEqual([]);
  await expect(f.get(id)).rejects.toThrow("ASK_UNAVAILABLE");
  await f.t.mutation(api.tickets.restoreTicket, { token: TOKEN.owner, id: f.ticketId, expectedVersion: (await f.ticket()).version });
  expect(await f.customerItems()).toEqual([]);
  expect(await f.get(id)).toMatchObject({ state: "open" });
});

test("staff alerts follow the assignee or intake team, preferences, collapse, visibility and epoch", async () => {
  const f = await setup();
  await f.reply(TOKEN.customer, "Hello");
  await f.reply(TOKEN.customer, "Anyone?");
  expect(await f.staffItems()).toMatchObject([{ event: "reply", read: false }]);
  // No assignee: the whole intake team, and nobody else.
  expect(await f.staffItems(TOKEN.backup)).toHaveLength(1);
  expect(await f.staffItems(TOKEN.owner)).toEqual([]);
  // The intake and reply items are about one Ticket, so it counts once.
  expect(await f.count()).toBe(1);

  await f.assign(STAFF.backup);
  expect(await f.staffItems()).toEqual([]);
  await f.reply(TOKEN.customer, "For the assignee");
  expect(await f.staffItems(TOKEN.backup)).toHaveLength(1);
  expect(await f.staffItems()).toEqual([]);
  await f.assign(STAFF.primary);
  expect(await f.staffItems(TOKEN.backup)).toEqual([]);
  await f.reply(TOKEN.customer, "Back again");
  expect(await f.staffItems()).toHaveLength(1);

  expect(await f.t.mutation(api.staff_inbox.markTicketRead, { token: TOKEN.primary, ticketId: f.ticketId })).toBe(true);
  expect(await f.staffItems()).toMatchObject([{ read: true }]);

  await f.t.mutation(api.staff_inbox.setPreference, { token: TOKEN.primary, projectId: f.projectId, category: "reply", enabled: false });
  expect(await f.staffItems()).toEqual([]);
  await f.reply(TOKEN.customer, "Silent");
  await f.t.mutation(api.staff_inbox.setPreference, { token: TOKEN.primary, projectId: f.projectId, category: "reply", enabled: true });
  expect(await f.staffItems()).toEqual([]);
  expect(await f.t.query(api.staff_inbox.settings, { token: TOKEN.primary, projectId: f.projectId }))
    .toEqual({ intake: true, assignment: true, reply: true });
  await f.reply(TOKEN.customer, "Heard");
  expect(await f.staffItems()).toHaveLength(1);
  await f.t.run(async ctx => {
    for (const item of await ctx.db.query("staffInbox").collect()) if (item.category === "reply") await ctx.db.patch(item._id, { pilotEpoch: "stale" });
  });
  expect(await f.staffItems()).toEqual([]);

  await f.reply(TOKEN.customer, "Current");
  await f.t.mutation(api.tickets.archiveTicket, { token: TOKEN.owner, id: f.ticketId, expectedVersion: (await f.ticket()).version });
  expect(await f.staffItems()).toEqual([]);
  expect(await f.count()).toBe(0);
  await f.t.mutation(api.tickets.restoreTicket, { token: TOKEN.owner, id: f.ticketId, expectedVersion: (await f.ticket()).version });
  expect(await f.staffItems()).toEqual([]);

  for (let index = 0; index < 12; index++) {
    const id = await f.create(`Busy ${index}`, TOKEN.customer);
    await f.assign(STAFF.backup, id);
  }
  expect(await f.count(TOKEN.backup)).toBe(10);
});

test("permanent deletion removes every question, set and answer", async () => {
  const f = await setup();
  const id = await f.send();
  await f.answer(id);
  for (let index = 0; index < 4; index++) await f.draft();
  for (let index = 0; index < 5; index++) await f.yesNo(`Question ${index}`);
  const other = await f.create("Keeps its ask", TOKEN.customer);
  await f.yesNo("Still here?", other);
  await f.t.mutation(api.tickets.archiveTicket, { token: TOKEN.owner, id: f.ticketId, expectedVersion: (await f.ticket()).version });
  await f.t.run(ctx => ctx.db.patch(f.ticketId, { archivedAt: Date.now() - ARCHIVE_RETENTION_MS - 1 }));
  vi.stubEnv("MEDIA_CLEANUP_ENABLED", "true");
  expect(await f.t.mutation(internal.retention.claimPurges, {})).toBe(1);
  const jobId = (await f.t.run(ctx => ctx.db.query("mediaJobs").withIndex("by_scope", q => q.eq("resourceScope", `ticket:${f.ticketId}`)).unique()))!._id;
  const fence = await f.t.mutation(internal.retention.claim, { jobId });
  for (let index = 0; index < 8; index++) {
    if (!await f.t.mutation(internal.retention.advance, { jobId, attempt: fence!.attempt, leaseId: fence!.leaseId! })) break;
  }
  expect(await f.t.run(ctx => ctx.db.get(f.ticketId))).toBeNull();
  for (const table of ["customerAsks", "questionSets", "questionAnswers"] as const) {
    const rows = await f.t.run(ctx => ctx.db.query(table).collect());
    expect(rows.filter(row => row.ticketId === f.ticketId), table).toEqual([]);
    expect(rows.length).toBe(table === "questionAnswers" ? 0 : 1);
  }
});
