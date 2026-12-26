import type { FunctionReturnType } from "convex/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { identityTest } from "./identity-harness";
import { modules } from "./modules";

beforeEach(() => {
  vi.stubEnv("LOCAL_FIXTURES_ENABLED", "true");
  vi.stubEnv("CONVEX_CLOUD_URL", "http://127.0.0.1:3212");
});
afterEach(() => vi.unstubAllEnvs());

async function drainCustomerPages(
  t: ReturnType<typeof identityTest>,
  args: {
    token: string;
    projectId: Id<"projects">;
    customerGroup?: "active" | "waiting" | "done";
    numItems?: number;
  },
) {
  const rows: Array<{ _id: Id<"tickets">; ticketNumber: number; status: string }> = [];
  let cursor: string | null = null;
  let pages = 0;
  for (;;) {
    const result: FunctionReturnType<typeof api.tickets.pageTickets> = await t.query(api.tickets.pageTickets, {
      token: args.token,
      projectId: args.projectId,
      lifecycle: "active" as const,
      ...(args.customerGroup ? { customerGroup: args.customerGroup } : {}),
      paginationOpts: { numItems: args.numItems ?? 20, cursor },
    });
    pages += 1;
    rows.push(...result.page);
    if (result.isDone) break;
    cursor = result.continueCursor;
  }
  return { rows, pages };
}

test("customer groups filter before pagination, with owner, Project, sparse and archived Tickets", async () => {
  const t = identityTest(modules);
  const seed = await t.mutation(internal.seed.install, {});
  const [staff, alice, bob] = seed.sessions;
  const projectId = seed.projects[0].id;
  const otherProjectId = seed.projects[1].id;

  const fixture = await t.run(async ({ db }) => {
    const aliceOriginal = (await db.get(seed.tickets[1]))!;
    const bobOriginal = (await db.get(seed.tickets[2]))!;
    await db.insert("projectMembers", {
      projectId: otherProjectId,
      customerId: aliceOriginal.ownerCustomerId!,
      createdAt: Date.now(),
    });
    const { _id: _a, _creationTime: _ac, ...row } = aliceOriginal;
    const { _id: _b, _creationTime: _bc, ...bobRow } = bobOriginal;

    // Sparse waiting Ticket buried behind 55 newer active Tickets (> maximumRowsRead: 50)
    const waiting = await db.insert("tickets", { ...row, customerQueueGroup: "waiting", status: "waiting", ticketNumber: 900 });
    const active = ["new", "acknowledged", "in_progress"] as const;
    const activeIds: Id<"tickets">[] = [];
    for (let i = 0; i < 55; i++) {
      activeIds.push(await db.insert("tickets", { ...row, customerQueueGroup: "active", status: active[i % active.length], ticketNumber: 901 + i }));
    }
    const done = await db.insert("tickets", { ...row, customerQueueGroup: "done", status: "done", ticketNumber: 960 });
    // Archived Ticket for Alice in POS (must never appear in customer active queue)
    const archived = await db.insert("tickets", {
      ...row, customerQueueGroup: "waiting", status: "waiting", lifecycle: "archived", archivedAt: Date.now(), ticketNumber: 970,
    });
    // Second Project (APP) Ticket for Alice
    const otherProjectWaiting = await db.insert("tickets", {
      ...row, customerQueueGroup: "waiting", status: "waiting", projectId: otherProjectId, projectKey: seed.projects[1].key, ticketNumber: 980,
    });
    // Second customer (Bob) in same Project POS
    const bobActive = await db.insert("tickets", { ...bobRow, customerQueueGroup: "active", status: "in_progress", ticketNumber: 990 });
    return { waiting, activeIds, done, archived, otherProjectWaiting, bobActive };
  });

  // A sparse group takes one indexed page, however many newer active Tickets there are.
  const initial = { token: alice, projectId, lifecycle: "active" as const, paginationOpts: { numItems: 20, cursor: null as string | null } };
  const waitingFirst = await t.query(api.tickets.pageTickets, { ...initial, customerGroup: "waiting" });
  expect(waitingFirst.page.map(r => r._id)).toEqual([fixture.waiting]);
  expect(waitingFirst.isDone).toBe(true);

  // Exact ordered Ticket IDs for every group (all, active, waiting, done) match the authorized fixture.
  const expectedActiveIds = [...fixture.activeIds].reverse().concat([seed.tickets[1]]);
  const expectedDoneIds = [fixture.done];
  const expectedAllIds = [fixture.done, ...[...fixture.activeIds].reverse(), fixture.waiting, seed.tickets[1]];

  const activeDrained = await drainCustomerPages(t, { token: alice, projectId, customerGroup: "active" });
  expect(activeDrained.rows.map(r => r._id)).toEqual(expectedActiveIds);
  expect(activeDrained.rows.map(r => r.ticketNumber)).toEqual(activeDrained.rows.map(r => r.ticketNumber).sort((a, b) => b - a));
  expect(new Set(activeDrained.rows.map(r => r._id)).size).toBe(expectedActiveIds.length);
  expect(new Set(activeDrained.rows.slice(0, 20).map(r => r.status))).toEqual(new Set(["new", "acknowledged", "in_progress"]));

  const doneDrained = await drainCustomerPages(t, { token: alice, projectId, customerGroup: "done" });
  expect(doneDrained.pages).toBe(1);
  expect(doneDrained.rows.map(r => r._id)).toEqual(expectedDoneIds);

  const allDrained = await drainCustomerPages(t, { token: alice, projectId });
  expect(allDrained.rows.map(r => r._id)).toEqual(expectedAllIds);

  // Archived Ticket, second Project Ticket and Bob's Tickets never leak into Alice's POS queue.
  for (const forbidden of [fixture.archived, fixture.otherProjectWaiting, seed.tickets[2], fixture.bobActive]) {
    expect(allDrained.rows.map(r => r._id)).not.toContain(forbidden);
  }

  // Second Project (APP) returns only Alice's APP Tickets; empty groups return [] in 1 page.
  expect((await drainCustomerPages(t, { token: alice, projectId: otherProjectId, customerGroup: "waiting" })).rows.map(r => r._id))
    .toEqual([fixture.otherProjectWaiting]);
  const appEmpty = await t.query(api.tickets.pageTickets, { ...initial, projectId: otherProjectId, customerGroup: "active" });
  expect(appEmpty.page).toEqual([]);
  expect(appEmpty.isDone).toBe(true);

  // Bob in same Project POS sees only his own active Tickets and empty waiting/done groups.
  expect((await drainCustomerPages(t, { token: bob, projectId, customerGroup: "active" })).rows.map(r => r._id))
    .toEqual([fixture.bobActive, seed.tickets[2]]);
  expect((await t.query(api.tickets.pageTickets, { ...initial, token: bob, customerGroup: "waiting" }))).toMatchObject({ page: [], isDone: true });
  expect((await t.query(api.tickets.pageTickets, { ...initial, token: bob, customerGroup: "done" }))).toMatchObject({ page: [], isDone: true });

  // Group change (waiting -> in_progress) and undo move the Ticket atomically between indexed groups.
  const moved = await t.mutation(api.tickets.updateTicketStatus, { token: staff, id: fixture.waiting, status: "in_progress", expectedVersion: 0 });
  expect((await t.query(api.tickets.pageTickets, { ...initial, customerGroup: "waiting" }))).toMatchObject({ page: [], isDone: true });
  expect((await drainCustomerPages(t, { token: alice, projectId, customerGroup: "active" })).rows.map(r => r._id))
    .toEqual([...[...fixture.activeIds].reverse(), fixture.waiting, seed.tickets[1]]);

  await t.mutation(api.tickets.undoTicketStatus, { token: staff, eventId: moved.eventId!, expectedVersion: moved.version });
  expect((await t.query(api.tickets.pageTickets, { ...initial, customerGroup: "waiting" }))).toMatchObject({
    page: [expect.objectContaining({ _id: fixture.waiting })],
    isDone: true,
  });

  // Authorization & role boundaries remain enforced.
  expect(await t.query(api.tickets.pageTickets, { ...initial, lifecycle: "archived", customerGroup: "waiting" }))
    .toEqual({ page: [], isDone: true, continueCursor: "" });
  await expect(t.query(api.tickets.pageTickets, { ...initial, status: "waiting" })).rejects.toThrow("INVALID_INPUT");
  await expect(t.query(api.tickets.pageTickets, { ...initial, token: staff, customerGroup: "waiting" })).rejects.toThrow("INVALID_INPUT");
  await expect(t.query(api.tickets.pageTickets, { ...initial, token: bob, projectId: otherProjectId, customerGroup: "waiting" }))
    .rejects.toThrow("PROJECT_NOT_FOUND");
});

test("archive reconciliation exposes only authorized lifecycle and version for archived Tickets", async () => {
  const t = identityTest(modules);
  const seed = await t.mutation(internal.seed.install, {});
  const [, alice, bob] = seed.sessions;
  const scope = { id: seed.tickets[1], projectId: seed.projects[0].id, token: alice };
  const read = (args = scope) => t.query(api.tickets.customerArchiveState, args);
  expect(await read()).toMatchObject({ lifecycle: "active", version: 0, title: expect.any(String) });
  await t.mutation(api.tickets.archiveTicket, { token: alice, id: scope.id, expectedVersion: 0 });
  expect(await read()).toEqual({ lifecycle: "archived", version: 1 });
  expect(await read({ ...scope, token: bob })).toBeNull();
  expect(await read({ ...scope, projectId: seed.projects[1].id })).toBeNull();
  await t.run(async ({ db }) => {
    for (const member of await db.query("projectMembers").collect()) await db.delete(member._id);
  });
  expect(await read()).toBeNull();
});

test("answering a customer request checks the waiting version after replay and rechecks live scope", async () => {
  const t = identityTest(modules);
  const seed = await t.mutation(internal.seed.install, {});
  const [staff, alice, bob] = seed.sessions;
  const id = seed.tickets[1];
  const ask = await t.mutation(api.conversations.send, { token: staff, id, body: "Which printer?", requestId: "queue-ask", expectedVersion: 0 });
  const answer = { token: alice, id, body: "Printer 2", requestId: "queue-answer", expectedVersion: 1, inReplyTo: ask, answeringRequest: true, answerRequest: ask };
  await expect(t.mutation(api.conversations.send, { ...answer, token: bob })).rejects.toThrow("TICKET_UNAVAILABLE");
  await expect(t.mutation(api.conversations.send, { ...answer, expectedVersion: 0 })).rejects.toThrow("VERSION_CONFLICT");
  await expect(t.mutation(api.conversations.send, { ...answer, answerRequest: undefined })).rejects.toThrow("VERSION_CONFLICT");
  const message = await t.mutation(api.conversations.send, answer);
  await expect(t.mutation(api.conversations.send, { ...answer, answeringRequest: undefined, answerRequest: undefined })).rejects.toThrow("REQUEST_ID_CONFLICT");
  await expect(t.mutation(api.conversations.send, { ...answer, expectedVersion: 0 })).rejects.toThrow("REQUEST_ID_CONFLICT");
  expect((await t.query(api.tickets.getTicket, { token: alice, id }))?.latestReply).toMatchObject({ answeredCustomerRequest: true, awaitingCustomer: false });
  await t.mutation(api.tickets.updateTicketStatus, { token: staff, id, status: "in_progress", expectedVersion: 1 });
  expect(await t.mutation(api.conversations.send, answer)).toBe(message);
  await expect(t.mutation(api.conversations.send, { ...answer, requestId: "queue-stale-answer" })).rejects.toThrow("VERSION_CONFLICT");
  const read = (token: string) => t.query(api.conversations.page, { token, id, paginationOpts: { numItems: 10, cursor: null } });
  expect((await read(alice)).page.map(row => row.body)).toEqual(["Printer 2", "Which printer?"]);
  expect(await read(alice)).toEqual(await read(staff));
  await t.run(({ db }) => db.patch(seed.projects[0].id, { archivedAt: Date.now() }));
  await expect(t.mutation(api.conversations.send, answer)).rejects.toThrow("TICKET_UNAVAILABLE");
  await t.run(async ({ db }) => {
    await db.patch(seed.projects[0].id, { archivedAt: undefined });
    for (const membership of await db.query("projectMembers").collect()) await db.delete(membership._id);
  });
  await expect(t.mutation(api.conversations.send, answer)).rejects.toThrow("TICKET_UNAVAILABLE");
});

test("a manual Waiting move requires one versioned answer without a staff question", async () => {
  const t = identityTest(modules);
  const seed = await t.mutation(internal.seed.install, {});
  const [staff, alice] = seed.sessions;
  const id = seed.tickets[1];
  await t.mutation(api.tickets.updateTicketStatus, { token: staff, id, status: "waiting", expectedVersion: 0 });
  const reply = { token: alice, id, body: "Here is more context", expectedVersion: 1, requestId: "manual-answer" };
  await expect(t.mutation(api.conversations.send, { ...reply, expectedVersion: undefined })).rejects.toThrow("VERSION_CONFLICT");
  const explicit = { ...reply, answeringRequest: true, answerRequest: null };
  const answered = await t.mutation(api.conversations.send, explicit);
  expect(await t.mutation(api.conversations.send, explicit)).toBe(answered);
  expect((await t.query(api.tickets.getTicket, { token: alice, id }))?.latestReply).toMatchObject({ answeredCustomerRequest: true });
  await t.mutation(api.conversations.send, { ...reply, requestId: "generic-followup", expectedVersion: 0 });
});

test("a newer question supersedes an earlier question or manual answer without changing Ticket version", async () => {
  const t = identityTest(modules);
  const seed = await t.mutation(internal.seed.install, {});
  const [staff, alice] = seed.sessions;
  const id = seed.tickets[1];
  await t.mutation(api.tickets.updateTicketStatus, { token: staff, id, status: "waiting", expectedVersion: 0 });
  const ask = (requestId: string, body: string) => t.mutation(api.conversations.send, { token: staff, id, body, requestId, expectedVersion: 1 });
  const a = await ask("question-a", "What outlet?");
  await t.mutation(api.conversations.send, {
    token: alice, id, body: "Outlet 3", requestId: "answered-a", expectedVersion: 1, answeringRequest: true, answerRequest: a,
  });
  const ordinary = { token: alice, id, body: "Another observation", requestId: "ordinary", expectedVersion: 1, answeringRequest: false };
  const posted = await t.mutation(api.conversations.send, ordinary);
  const b = await ask("question-b", "What serial number?");
  expect(await t.mutation(api.conversations.send, ordinary)).toBe(posted);
  await expect(t.mutation(api.conversations.send, { ...ordinary, requestId: "racing-note" })).rejects.toThrow("VERSION_CONFLICT");
  const answer = { token: alice, id, body: "Serial 123", requestId: "bound-to-b", expectedVersion: 1, answeringRequest: true };
  for (const request of [null, a]) {
    await expect(t.mutation(api.conversations.send, { ...answer, answerRequest: request })).rejects.toThrow("VERSION_CONFLICT");
  }
  await expect(t.mutation(api.conversations.send, { token: alice, id, body: "A-1", requestId: "unmarked-quoted-a", expectedVersion: 1, inReplyTo: a })).rejects.toThrow("VERSION_CONFLICT");
  expect(await t.query(api.conversations.openRequest, { token: alice, id })).toMatchObject({ _id: b });
  const matching = { ...answer, answerRequest: b, inReplyTo: a };
  const recorded = await t.mutation(api.conversations.send, matching);
  await ask("question-c", "When was it installed?");
  expect(await t.mutation(api.conversations.send, matching)).toBe(recorded);
  await expect(t.mutation(api.conversations.send, { ...matching, answerRequest: a })).rejects.toThrow("REQUEST_ID_CONFLICT");
});
