import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import { fixtures, identityTest } from "./identity-harness";
import { modules } from "./modules";

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("LOCAL_FIXTURES_ENABLED", "true");
  vi.stubEnv("CONVEX_CLOUD_URL", "http://127.0.0.1:3212");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

async function setup() {
  const t = identityTest(modules);
  const seed = await t.mutation(internal.seed.install, {});
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  const [staff, alice, bob] = seed.sessions;
  const id = seed.tickets[1], projectId = seed.projects[0].id;
  const page = async (token: string) => (await t.query(api.inbox.page, {
    token, projectId, paginationOpts: { numItems: 20, cursor: null },
  })).page;
  const change = (expectedVersion: number, status: "acknowledged" | "done") =>
    t.mutation(api.tickets.updateTicketStatus, { token: staff, id, expectedVersion, status });
  return { t, staff, alice, bob, id, projectId, page, change };
}

test("status updates stay with the owner and old entries cannot return after restore or rejoining", async () => {
  const { t, staff, alice, bob, id, projectId, page, change } = await setup();
  await change(0, "acknowledged");
  const [original] = await page(alice);
  expect(original).toMatchObject({ ticketId: id, status: "acknowledged", read: false });
  expect(await page(bob)).toEqual([]);
  expect(await t.mutation(api.inbox.markRead, { token: bob, id: original.id })).toBe(false);
  expect(await t.mutation(api.inbox.markRead, { token: alice, id: original.id })).toBe(true);
  expect((await page(alice))[0].read).toBe(true);
  await t.mutation(api.tickets.archiveTicket, { token: staff, id, expectedVersion: 1 });
  expect(await page(alice)).toEqual([]);
  await t.mutation(api.tickets.restoreTicket, { token: staff, id, expectedVersion: 2 });
  expect(await page(alice)).toMatchObject([{ restored: true, read: false }]);
  expect(await t.mutation(api.inbox.markRead, { token: alice, id: original.id })).toBe(false);
  const owner = await t.run(async ctx => (await ctx.db.get(id))!.ownerCustomerId!);
  await t.mutation(api.projects.removeProjectMember, { token: staff, customerId: owner, projectId });
  expect(await page(alice)).toEqual([]);
  await t.run(ctx => ctx.db.insert("projectMembers", { projectId, customerId: owner, createdAt: Date.now() }));
  expect(await page(alice)).toEqual([]);
  await change(3, "done");
  expect(await page(alice)).toMatchObject([{ status: "done" }]);
});

test("updates created during suspension stay out of the customer inbox", async () => {
  const { t, alice, id, change, page } = await setup();
  const owner = await t.run(async ctx => (await ctx.db.get(id))!.ownerCustomerId!);
  await t.run(ctx => ctx.db.patch(owner, { status: "disabled" }));
  await change(0, "acknowledged");
  await t.run(ctx => ctx.db.patch(owner, { status: "active" }));
  expect(await page(alice)).toEqual([]);
  await change(1, "done");
  expect(await page(alice)).toMatchObject([{ status: "done" }]);
});

test("inbox preferences apply at the status change and opting in never backfills", async () => {
  const { t, alice, projectId, page, change } = await setup();
  await t.mutation(api.inbox.setPreference, { token: alice, projectId, enabled: false });
  await change(0, "acknowledged");
  await t.mutation(api.inbox.setPreference, { token: alice, projectId, enabled: true });
  expect(await page(alice)).toEqual([]);
  await change(1, "done");
  expect(await page(alice)).toMatchObject([{ status: "done" }]);
});

test("the intake team receives one update with creation; replacing membership does not revive old items", async () => {
  const { t, alice, projectId } = await setup();
  const { visibleStaffInboxTicket } = await import("../../convex/domain/staff_inbox");
  const [primary, backup, other] = await Promise.all(["primary", "backup", "other"].map(async name =>
    (await t.mutation(fixtures.staff, { email: `${name}@fixture.test`, name, role: "staff" })).staffId));
  const membership = await t.run(async ({ db }) => {
    const first = await db.insert("projectIntakeStaff", { projectId, staffId: primary });
    await db.insert("projectIntakeStaff", { projectId, staffId: backup });
    await db.insert("staffInboxPreferences", { projectId, staffId: backup, intake: false, assignment: true });
    return first;
  });
  const args = { token: alice, projectId, title: "Printer", description: "", media: [], annotations: [], requestId: "inbox-intake-create" };
  await t.mutation(api.tickets.createTicket, args);
  await t.mutation(api.tickets.createTicket, args);
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  await t.run(async ctx => {
    const rows = await ctx.db.query("staffInbox").collect();
    expect(rows).toMatchObject([{ staffId: primary, category: "intake" }]);
    expect(await visibleStaffInboxTicket(ctx, rows[0], primary)).toBeTruthy();
    expect(await visibleStaffInboxTicket(ctx, rows[0], other)).toBeNull();
    await ctx.db.delete(membership);
    await ctx.db.insert("projectIntakeStaff", { projectId, staffId: primary });
    expect(await visibleStaffInboxTicket(ctx, rows[0], primary)).toBeNull();
  });
});

test("scheduled intake fan-out re-checks eligibility at delivery time and is idempotent", async () => {
  const { t, alice, projectId } = await setup();
  const [active, disabled, optedOut] = await Promise.all(["active", "disabled", "optedOut"].map(async name =>
    await t.mutation(fixtures.staff, { email: `${name}@fixture.test`, name, role: "staff" })));
  await t.run(async ({ db }) => {
    for (const member of [active, disabled, optedOut]) {
      await db.insert("projectIntakeStaff", { projectId, staffId: member.staffId });
    }
  });
  const created = await t.mutation(api.tickets.createTextTicket, {
    token: alice, projectKey: "POS", title: "Async intake", description: "Check at fan-out", requestId: "async-intake-eligibility",
  });
  // Before the scheduled fan-out runs, disable one staff member and opt out another.
  await t.run(async ({ db }) => {
    const disabledRow = await db.query("staff").withIndex("by_email", q => q.eq("email", "disabled@fixture.test")).unique();
    await db.patch(disabledRow!._id, { status: "disabled" });
    await db.insert("staffInboxPreferences", { projectId, staffId: optedOut.staffId, intake: false, assignment: true, intakeGeneration: 1 });
  });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  await t.run(async ctx => {
    const rows = await ctx.db.query("staffInbox").withIndex("by_ticket", q => q.eq("ticketId", created.ticket._id)).collect();
    expect(rows).toMatchObject([{ staffId: active.staffId, category: "intake" }]);
  });
  // Re-invoking delivery for the same Ticket inserts no duplicates.
  await t.mutation(internal.staff_inbox.deliverIntake, {
    ticketId: created.ticket._id, projectVisibilityVersion: 0, ticketVisibilityVersion: 0,
  });
  await t.run(async ctx => {
    const rows = await ctx.db.query("staffInbox").withIndex("by_ticket", q => q.eq("ticketId", created.ticket._id)).collect();
    expect(rows).toHaveLength(1);
    expect(rows[0].staffId).toBe(active.staffId);
  });
});

test("scheduled intake fan-out skips Tickets whose Project or Ticket visibility changed before delivery", async () => {
  const { t, staff, alice, projectId } = await setup();
  const recipient = await t.mutation(fixtures.staff, { email: "recipient@fixture.test", name: "recipient", role: "staff" });
  await t.run(({ db }) => db.insert("projectIntakeStaff", { projectId, staffId: recipient.staffId }));

  // Ticket archived & restored before scheduled delivery runs -> visibilityVersion incremented.
  const first = await t.mutation(api.tickets.createTextTicket, {
    token: alice, projectKey: "POS", title: "Archived before fan-out", description: "", requestId: "async-ticket-vis",
  });
  await t.mutation(api.tickets.archiveTicket, { token: staff, id: first.ticket._id, expectedVersion: 0 });
  await t.mutation(api.tickets.restoreTicket, { token: staff, id: first.ticket._id, expectedVersion: 1 });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await t.run(ctx => ctx.db.query("staffInbox").withIndex("by_ticket", q => q.eq("ticketId", first.ticket._id)).collect())).toEqual([]);

  // Project archived & restored before scheduled delivery runs -> projectVisibilityVersion incremented.
  const second = await t.mutation(api.tickets.createTextTicket, {
    token: alice, projectKey: "POS", title: "Project archived before fan-out", description: "", requestId: "async-project-vis",
  });
  await t.mutation(internal.projects.setArchived, { projectId, archived: true });
  await t.mutation(internal.projects.setArchived, { projectId, archived: false });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await t.run(ctx => ctx.db.query("staffInbox").withIndex("by_ticket", q => q.eq("ticketId", second.ticket._id)).collect())).toEqual([]);
});

test("Project restore allows new updates and permanently suppresses prior inbox history", async () => {
  const { t, alice, id, projectId, page, change } = await setup();
  await change(0, "acknowledged");
  const [old] = await page(alice);
  await t.mutation(internal.projects.setArchived, { projectId, archived: true });
  expect(await t.query(api.tickets.getTicket, { token: alice, id })).toBeNull();
  expect(await page(alice)).toEqual([]);
  await t.mutation(internal.projects.setArchived, { projectId, archived: false });
  expect(await page(alice)).toEqual([]);
  expect(await t.mutation(api.inbox.markRead, { token: alice, id: old.id })).toBe(false);
  await change(1, "done");
  expect(await page(alice)).toMatchObject([{ status: "done" }]);
});

test("three unread replies are one item with the time of the first, and only what was seen becomes read", async () => {
  const { t, staff, alice, id, projectId, change } = await setup();
  const unread = () => t.query(api.inbox.unread, { token: alice, projectId });
  const say = async (body: string) => {
    vi.advanceTimersByTime(1000);
    await t.mutation(api.conversations.send, { token: staff, id, body, requestId: `news-${body}`, requestReply: false });
    const { page } = await t.query(api.conversations.page, { token: alice, id, paginationOpts: { numItems: 1, cursor: null } });
    return page[0]._creationTime;
  };
  const first = await say("one");
  await say("two");
  await say("three");
  const [item] = await unread();
  expect(await unread()).toMatchObject([{ ticketId: id, kind: "reply", newFrom: first }]);

  // A status change is newer, and the messages before it are still unread.
  const { version } = (await t.query(api.tickets.getTicket, { token: staff, id }))!;
  vi.advanceTimersByTime(1000);
  await change(version, "acknowledged");
  expect(await unread()).toMatchObject([{ kind: "status", newFrom: first }]);

  // What arrived after the last thing on the screen stays unread.
  const late = await say("four");
  expect(await t.mutation(api.inbox.markTicketRead, { token: alice, ticketId: id, upTo: item.date })).toBe(false);
  expect(await unread()).toMatchObject([{ kind: "reply", newFrom: first }]);
  const [seen] = await unread();
  expect(await t.mutation(api.inbox.markTicketRead, { token: alice, ticketId: id, upTo: seen.date })).toBe(true);
  expect(await unread()).toEqual([]);

  // After reading, the next reply starts a new time. Without a time, everything is read, as before.
  const next = await say("five");
  expect(next).toBeGreaterThan(late);
  expect(await unread()).toMatchObject([{ kind: "reply", newFrom: next }]);
  expect(await t.mutation(api.inbox.markTicketRead, { token: alice, ticketId: id })).toBe(true);
  expect(await unread()).toEqual([]);
});
