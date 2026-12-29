import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { identityTest, whoami } from "./identity-harness";
import { api, internal } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { modules } from "./modules";
import { countSteps, parsePlanFile, type StepState } from "../../shared/ticket-steps";

beforeEach(() => {
  vi.stubEnv("LOCAL_FIXTURES_ENABLED", "true");
  vi.stubEnv("CONVEX_CLOUD_URL", "http://127.0.0.1:3212");
});
afterEach(() => vi.unstubAllEnvs());

const PLAN = parsePlanFile({ screens: { parts: { Receipt: [], "Split bill": ["Design"] } }, server: { parts: { Payments: ["Move"] } } });

async function fixture(options: { plan?: boolean; approve?: boolean } = {}) {
  const t = identityTest(modules);
  const seed = await t.mutation(internal.seed.install, {});
  const [staff, customer] = seed.sessions;
  const id = seed.tickets[0];
  const row = () => t.run(ctx => ctx.db.get(id)) as Promise<Doc<"tickets">>;
  const { projectKey, ticketNumber } = await row();
  const ticket = `${projectKey}-${String(ticketNumber).padStart(4, "0")}`;
  const read = async () => (await t.query(api.steps.forTicket, { token: staff, id }))!;
  const step = async (part: string, key: string) => (await read()).parts.find(item => item.key === part)!.steps.find(item => item.key === key)!;
  const send = (target: string, state: StepState, extra: object = {}) =>
    t.mutation(api.steps.update, { token: staff, ticket, updates: [{ target, state }], ...extra });
  const decide = async (part: string, key: string, decision: Parameters<typeof api.steps.decide["_args"]["decision"] extends infer D ? (value: D) => void : never>[0]) =>
    t.mutation(api.steps.decide, { token: staff, id, part, step: key, revision: (await step(part, key)).revision, decision });
  if (options.plan ?? true) await t.mutation(api.steps.savePlan, { token: staff, ticket, ...PLAN });
  if (options.approve ?? options.plan ?? true) await t.mutation(api.steps.approve, { token: staff, id, revision: (await read()).revision });
  /** Totals always equal what the parts say. */
  const consistent = async () => {
    const plan = await read();
    expect(plan.counts).toEqual(countSteps(plan.parts.flatMap(part => part.steps)));
  };
  return { t, seed, staff, customer, id, ticket, row, read, step, send, decide, consistent };
}

test("no step function answers a customer or a signed-out caller, and no Ticket read mentions steps", async () => {
  const f = await fixture();
  const eventId = "x" as Id<"ticketStepEvents">;
  for (const [token, code] of [[f.customer, "STAFF_ONLY"], [undefined, "SESSION_EXPIRED"]] as const) {
    const call = { token };
    await expect(f.t.query(api.steps.forTicket, { ...call, id: f.id })).rejects.toThrow(code);
    await expect(f.t.query(api.steps.history, { ...call, id: f.id })).rejects.toThrow(code);
    await expect(f.t.query(api.steps.read, { ...call, ticket: f.ticket })).rejects.toThrow(code);
    await expect(f.t.mutation(api.steps.savePlan, { ...call, ticket: f.ticket, ...PLAN })).rejects.toThrow(code);
    await expect(f.t.mutation(api.steps.update, { ...call, ticket: f.ticket, updates: [{ target: "all", state: "done" }] })).rejects.toThrow(code);
    await expect(f.t.mutation(api.steps.approve, { ...call, id: f.id, revision: 1 })).rejects.toThrow(code);
    await expect(f.t.mutation(api.steps.edit, { ...call, id: f.id, edit: { kind: "remove", part: "receipt" } })).rejects.toThrow(code);
    await expect(f.t.mutation(api.steps.decide, { ...call, id: f.id, part: "receipt", step: "test", revision: 0, decision: { kind: "ok" } })).rejects.toThrow(code);
    await expect(f.t.mutation(api.steps.undo, { ...call, eventId })).rejects.toThrow();
  }
  await f.t.run(async ctx => {
    const owner = (await ctx.db.query("customers").first())!;
    await ctx.db.patch(f.id, { ownerCustomerId: owner._id, businessId: owner.businessId });
  });
  const reads = [
    await f.t.query(api.tickets.getTicket, { token: f.customer, id: f.id }),
    await f.t.query(api.tickets.pageTickets, { token: f.customer, projectId: f.seed.projects[0].id, lifecycle: "active", paginationOpts: { cursor: null, numItems: 20 } }),
    await f.t.query(api.tickets.listTicketActivity, { token: f.customer, id: f.id }),
  ];
  expect(JSON.stringify(reads)).not.toMatch(/hasSteps|Receipt|steps/);
});

test("a plan waits for staff, approval starts the Ticket once and only the plan they saw", async () => {
  const f = await fixture({ approve: false });
  expect(await f.read()).toMatchObject({ approvedAt: null, total: 13, counts: { todo: 13 } });
  expect((await f.row()).hasSteps).toBe(true);
  await expect(f.send("screens.design", "done")).rejects.toThrow("STEP_PLAN_NOT_APPROVED");
  await expect(f.decide("receipt", "test", { kind: "set", state: "done" })).rejects.toThrow("STEP_PLAN_NOT_APPROVED");

  const seen = (await f.read()).revision;
  await f.t.mutation(api.steps.savePlan, { token: f.staff, ticket: f.ticket, ...parsePlanFile({ guides: { parts: ["Note"] } }) });
  expect((await f.read()).parts.map(part => part.key)).toEqual(["note"]);
  await expect(f.t.mutation(api.steps.approve, { token: f.staff, id: f.id, revision: seen })).rejects.toThrow("STEP_PLAN_CHANGED");

  const before = await f.row();
  const revision = (await f.read()).revision;
  expect(await f.t.mutation(api.steps.approve, { token: f.staff, id: f.id, revision })).toEqual({ approved: true });
  expect(await f.row()).toMatchObject({ status: "in_progress", version: before.version + 1 });
  expect(await f.t.mutation(api.steps.approve, { token: f.staff, id: f.id, revision })).toEqual({ approved: false });
  expect((await f.row()).version).toBe(before.version + 1);
  await f.consistent();
});

test("an approved plan only grows: existing work and its steps stay", async () => {
  const f = await fixture();
  await f.send("receipt.design", "done");
  const more = parsePlanFile({ screens: { parts: ["Receipt", "Refund"] }, guides: { parts: ["Note"] } });
  expect(await f.t.mutation(api.steps.savePlan, { token: f.staff, ticket: f.ticket, ...more })).toEqual({ added: 2, replayed: false });
  const plan = await f.read();
  expect(plan.parts.map(part => part.key)).toEqual(["receipt", "split-bill", "payments", "refund", "note"]);
  expect(plan.approvedAt).not.toBeNull();
  expect(await f.step("receipt", "design")).toMatchObject({ state: "done" });
  await expect(f.t.mutation(api.steps.savePlan, { token: f.staff, ticket: f.ticket, ...parsePlanFile({ screens: { steps: ["Only"], parts: ["X"] } }) }))
    .rejects.toThrow("STEP_KIND_FIXED");
  await f.consistent();
});

test("one call changes many steps, all or nothing, and never moves the Ticket version", async () => {
  const f = await fixture();
  const { version } = await f.row();
  const many = { token: f.staff, ticket: f.ticket, updates: [{ target: "screens.design", state: "done" as const }, { target: "server", state: "in_progress" as const }] };
  expect(await f.t.mutation(api.steps.update, many)).toEqual({ changed: 5, replayed: false });
  expect(await f.read()).toMatchObject({ counts: { done: 1, in_progress: 4, todo: 8 } });
  expect(await f.step("split-bill", "design")).toMatchObject({ state: "skip" });
  const before = await f.read();
  await expect(f.t.mutation(api.steps.update, { ...many, updates: [{ target: "receipt.build", state: "done" }, { target: "recipt.test", state: "done" }] }))
    .rejects.toMatchObject({ data: { code: "STEP_NOT_FOUND", detail: expect.stringContaining('Did you mean "receipt.test"?') } });
  expect(await f.read()).toEqual(before);
  expect((await f.row()).version).toBe(version);
  await f.consistent();
});

test("repeating a request changes nothing twice and other content is refused", async () => {
  const f = await fixture();
  expect(await f.send("receipt.design", "done", { requestId: "r1" })).toEqual({ changed: 1, replayed: false });
  await f.send("receipt.design", "in_progress");
  expect(await f.send("receipt.design", "done", { requestId: "r1" })).toEqual({ changed: 1, replayed: true });
  expect(await f.step("receipt", "design")).toMatchObject({ state: "in_progress" });
  await expect(f.send("receipt.design", "check", { requestId: "r1" })).rejects.toThrow("REQUEST_ID_CONFLICT");
  const more = { token: f.staff, ticket: f.ticket, ...parsePlanFile({ guides: { parts: ["Note"] } }), requestId: "p1" };
  expect(await f.t.mutation(api.steps.savePlan, more)).toEqual({ added: 1, replayed: false });
  expect(await f.t.mutation(api.steps.savePlan, more)).toEqual({ added: 1, replayed: true });
});

test("words belong to one step and leave with the state they explain", async () => {
  const f = await fixture();
  await expect(f.send("receipt.build", "stuck")).rejects.toThrow("STEP_QUESTION_REQUIRED");
  await expect(f.send("screens.build", "check", { say: "Look" })).rejects.toThrow("STEP_UPDATE_INVALID");
  await expect(f.send("receipt.build", "check", { question: "Why?" })).rejects.toThrow("STEP_UPDATE_INVALID");
  await expect(f.send("receipt.build", "stuck", { question: "Why?", choices: ["One"] })).rejects.toThrow("STEP_UPDATE_INVALID");
  await f.send("receipt.build", "stuck", { question: " Is tax  inside? ", choices: ["Inside", "On top"] });
  expect(await f.step("receipt", "build")).toMatchObject({ state: "stuck", question: "Is tax inside?", choices: ["Inside", "On top"] });
  // Asking again replaces the question.
  await f.send("receipt.build", "stuck", { question: "Which tax?" });
  const again = await f.step("receipt", "build");
  expect(again).toMatchObject({ question: "Which tax?" });
  expect(again).not.toHaveProperty("choices");

  await f.decide("receipt", "build", { kind: "answer", answer: "Inside" });
  expect(await f.step("receipt", "build")).toMatchObject({ state: "in_progress", question: "Which tax?", answer: "Inside" });
  await f.send("receipt.build", "done");
  expect(Object.keys(await f.step("receipt", "build")).sort()).toEqual(["key", "revision", "state", "updatedAt"]);
  await f.consistent();
});

test("staff check a step, send it back with a note and see the note again with the fix", async () => {
  const f = await fixture();
  await f.send("receipt.test", "check", { say: "Each guest gets a total." });
  await expect(f.send("receipt.test", "done")).rejects.toThrow("STEP_NEEDS_CHECK");
  await f.send("all", "done");
  expect(await f.step("receipt", "test")).toMatchObject({ state: "check", say: "Each guest gets a total." });

  await f.decide("receipt", "test", { kind: "back", note: "Make it bigger" });
  expect(await f.step("receipt", "test")).toMatchObject({ state: "in_progress", note: "Make it bigger" });
  await f.send("receipt.test", "check", { say: "Bigger now." });
  expect(await f.step("receipt", "test")).toMatchObject({ state: "check", note: "Make it bigger", say: "Bigger now." });
  await f.decide("receipt", "test", { kind: "ok" });
  expect(await f.step("receipt", "test")).toMatchObject({ state: "done" });
  expect(await f.step("receipt", "test")).not.toHaveProperty("note");
  await f.consistent();
});

test("a decision never lands on a step that changed, and Undo puts back exactly one step", async () => {
  const f = await fixture();
  await f.send("receipt.test", "check", { say: "Look" });
  const { revision } = await f.step("receipt", "test");
  await f.send("receipt.test", "check", { say: "Look again" });
  await expect(f.t.mutation(api.steps.decide, { token: f.staff, id: f.id, part: "receipt", step: "test", revision, decision: { kind: "ok" } })).rejects.toThrow("STEP_CHANGED");

  const { eventId } = await f.decide("receipt", "test", { kind: "ok" });
  await f.send("payments.plan", "done");
  expect(await f.t.mutation(api.steps.undo, { token: f.staff, eventId: eventId! })).toEqual({ undone: true });
  expect(await f.step("receipt", "test")).toMatchObject({ state: "check", say: "Look again" });
  expect(await f.step("payments", "plan")).toMatchObject({ state: "done" });
  await expect(f.t.mutation(api.steps.undo, { token: f.staff, eventId: eventId! })).rejects.toThrow("STEP_CHANGED");

  const back = await f.decide("receipt", "test", { kind: "back", note: "" });
  await f.send("receipt.test", "check");
  await expect(f.t.mutation(api.steps.undo, { token: f.staff, eventId: back.eventId! })).rejects.toThrow("STEP_CHANGED");
  await f.consistent();
});

test("staff can build and change a plan by hand", async () => {
  const f = await fixture({ plan: false });
  const edit = (value: Parameters<(edit: typeof api.steps.edit["_args"]["edit"]) => void>[0]) => f.t.mutation(api.steps.edit, { token: f.staff, id: f.id, edit: value });
  expect(await f.t.query(api.steps.forTicket, { token: f.staff, id: f.id })).toBeNull();
  await expect(edit({ kind: "remove", part: "x" })).rejects.toThrow("STEP_PLAN_MISSING");
  await edit({ kind: "add", name: "ใบเสร็จ", of: "screens" });
  await edit({ kind: "add", name: "Server", of: "server" });
  await expect(edit({ kind: "add", name: "server", of: "server" })).rejects.toThrow("STEP_PART_EXISTS");
  await expect(edit({ kind: "add", name: "Odd", of: "nothing" })).rejects.toThrow("STEP_KIND_UNKNOWN");
  expect((await f.read()).parts.map(part => part.key)).toEqual(["ใบเสร็จ", "server-2"]);

  await edit({ kind: "skip", part: "server-2", step: "move", skip: true });
  expect(await edit({ kind: "skip", part: "server-2", step: "move", skip: true })).toEqual({ eventId: null });
  expect(await f.read()).toMatchObject({ total: 9 });
  await f.t.mutation(api.steps.approve, { token: f.staff, id: f.id, revision: (await f.read()).revision });
  await f.send("server-2.plan", "done");
  await expect(edit({ kind: "skip", part: "server-2", step: "plan", skip: true })).rejects.toThrow("STEP_CHANGED");
  const { eventId } = await edit({ kind: "remove", part: "server-2" });
  expect(await f.read()).toMatchObject({ total: 5, counts: { done: 0 } });
  await f.consistent();
  await f.t.mutation(api.steps.undo, { token: f.staff, eventId: eventId! });
  expect(await f.step("server-2", "plan")).toMatchObject({ state: "done" });
  await f.consistent();
});

test("steps of a resolved Ticket can be read but not changed until it is reopened", async () => {
  const f = await fixture();
  const status = async (value: Doc<"tickets">["status"]) =>
    f.t.mutation(api.tickets.updateTicketStatus, { token: f.staff, id: f.id, status: value, expectedVersion: (await f.row()).version });
  await status("done");
  await expect(f.send("receipt.design", "done")).rejects.toThrow("TICKET_RESOLVED");
  await expect(f.decide("receipt", "design", { kind: "set", state: "done" })).rejects.toThrow("TICKET_RESOLVED");
  expect((await f.read()).total).toBe(13);
  await status("in_progress");
  expect(await f.send("receipt.design", "done")).toMatchObject({ changed: 1 });
  await f.t.mutation(api.tickets.archiveTicket, { token: f.staff, id: f.id, expectedVersion: (await f.row()).version });
  await expect(f.send("receipt.design", "in_progress")).rejects.toThrow("TICKET_UNAVAILABLE");
});

test("history names who did what, newest first", async () => {
  const f = await fixture();
  await f.send("receipt.test", "check");
  await f.decide("receipt", "test", { kind: "back", note: "Bigger" });
  await f.send("server", "done");
  const { staffId } = await whoami(f.t, f.staff);
  const name = await f.t.run(async ctx => (await ctx.db.get(staffId!))!.name);
  const events = await f.t.query(api.steps.history, { token: f.staff, id: f.id });
  expect(events.map(({ action, agent, by, changed, label, text }) => ({ action, agent, by, changed, label, text }))).toEqual([
    { action: "updated", agent: true, by: name, changed: 4, label: null, text: null },
    { action: "sent_back", agent: false, by: name, changed: 1, label: "Receipt, Test", text: "Bigger" },
    { action: "updated", agent: true, by: name, changed: 1, label: "Receipt, Test", text: null },
    { action: "approved", agent: false, by: name, changed: 0, label: null, text: null },
    { action: "planned", agent: true, by: name, changed: 3, label: null, text: null },
  ]);
});

test("the CLI read finds the Ticket by its reference", async () => {
  const f = await fixture();
  expect(await f.t.query(api.steps.read, { token: f.staff, ticket: f.ticket.toLowerCase() })).toMatchObject({ ticket: f.ticket, status: "in_progress", plan: { total: 13 } });
  for (const ticket of ["POS-9999", "nonsense"]) await expect(f.t.query(api.steps.read, { token: f.staff, ticket })).rejects.toThrow("TICKET_UNAVAILABLE");
});

test("staff lists and the open Ticket carry step totals; customers and plain Tickets carry none", async () => {
  const f = await fixture({ approve: false });
  const page = { projectId: f.seed.projects[0].id, lifecycle: "active" as const, paginationOpts: { cursor: null, numItems: 20 } };
  const summary = async () => {
    const list = await f.t.query(api.tickets.pageTickets, { token: f.staff, ...page });
    const detail = await f.t.query(api.tickets.getWorkspaceTicket, { token: f.staff, projectId: page.projectId, ticket: f.id });
    const found = await f.t.query(api.tickets.searchTickets, { token: f.staff, projectId: page.projectId, lifecycle: "active", search: f.ticket });
    const row = list.page.find(item => item._id === f.id)!;
    expect(row.steps).toEqual(detail!.steps);
    expect(found.matches[0].steps).toEqual(row.steps);
    expect(list.page.filter(item => item._id !== f.id).some(item => "steps" in item)).toBe(false);
    return row.steps;
  };
  expect(await summary()).toEqual({ done: 0, total: 13, needs: 0, approved: false });
  await f.t.mutation(api.steps.approve, { token: f.staff, id: f.id, revision: (await f.read()).revision });
  await f.send("screens.design", "done");
  await f.send("receipt.test", "check");
  await f.send("payments.build", "stuck", { question: "Which bank?" });
  expect(await summary()).toEqual({ done: 1, total: 13, needs: 2, approved: true });

  await f.t.run(async ctx => {
    const owner = (await ctx.db.query("customers").first())!;
    await ctx.db.patch(f.id, { ownerCustomerId: owner._id, businessId: owner.businessId });
  });
  const theirs = await f.t.query(api.tickets.pageTickets, { token: f.customer, ...page });
  expect(theirs.page.some(item => item._id === f.id)).toBe(true);
  expect(theirs.page.some(item => "steps" in item)).toBe(false);
  expect(await f.t.query(api.tickets.getWorkspaceTicket, { token: f.customer, projectId: page.projectId, ticket: f.id })).not.toHaveProperty("steps");
});

const CODE = { kind: "code" as const, repo: "track-trace", path: "src/receipt.tsx", start: 4, from: 5, to: 6, text: "a\nb\nc\nd", commit: "874c503" };

test("code stays with its step until the agent links something newer", async () => {
  const f = await fixture();
  const links = (part = "receipt", step = "test") => f.t.query(api.steps.links, { token: f.staff, id: f.id, part, step });
  await f.send("receipt.test", "check", { say: "Look here", links: [CODE, { ...CODE, path: "src/total.ts" }] });
  expect((await links()).map(link => link.path)).toEqual(["src/receipt.tsx", "src/total.ts"]);
  expect(await f.step("receipt", "test")).toMatchObject({ state: "check", links: 2 });
  // Staff decisions and Undo leave them alone.
  const { eventId } = await f.decide("receipt", "test", { kind: "back", note: "Too small" });
  expect(await f.step("receipt", "test")).toMatchObject({ state: "in_progress", links: 2 });
  await f.t.mutation(api.steps.undo, { token: f.staff, eventId: eventId! });
  expect(await f.step("receipt", "test")).toMatchObject({ state: "check", say: "Look here", links: 2 });
  await f.send("receipt.test", "check", { links: [{ ...CODE, path: "src/new.ts" }] });
  expect((await links()).map(link => link.path)).toEqual(["src/new.ts"]);
  expect((await f.step("receipt", "test")).links).toBe(1);
  expect(await links("payments", "build")).toEqual([]);
  await expect(f.t.query(api.steps.links, { token: f.customer, id: f.id, part: "receipt", step: "test" })).rejects.toThrow("STAFF_ONLY");
});

test("the server refuses code that is private, wrong, too long or for many steps", async () => {
  const f = await fixture();
  for (const [link, code] of [
    [{ ...CODE, path: ".env.local" }, "STEP_CODE_PRIVATE"], [{ ...CODE, path: "../other/a.ts" }, "STEP_CODE_INVALID"],
    [{ ...CODE, text: `const token = "${"a1b2c3d4".repeat(4)}";`, start: 1, from: 1, to: 1 }, "STEP_CODE_PRIVATE"],
    [{ ...CODE, to: 12 }, "STEP_CODE_INVALID"], [{ ...CODE, text: "x\n".repeat(80), to: 5 }, "STEP_CODE_TOO_LONG"],
  ] as const) await expect(f.send("receipt.test", "check", { links: [link] })).rejects.toThrow(code);
  await expect(f.send("screens.test", "done", { links: [CODE] })).rejects.toThrow("STEP_UPDATE_INVALID");
  await expect(f.send("receipt.test", "check", { links: Array(7).fill(CODE) })).rejects.toThrow("STEP_UPDATE_INVALID");
  expect((await f.step("receipt", "test")).state).toBe("todo");
  expect(await f.t.run(ctx => ctx.db.query("ticketStepLinks").collect())).toEqual([]);
});

test("adding to a waiting step keeps its words, and one call names a step once", async () => {
  const f = await fixture();
  await f.send("receipt.test", "check", { say: "Each guest gets a total." });
  await f.send("receipt.test", "check", { links: [CODE] });
  expect(await f.step("receipt", "test")).toMatchObject({ say: "Each guest gets a total.", links: 1 });
  await f.send("receipt.build", "stuck", { question: "Is tax inside?", choices: ["Yes", "No"] });
  await f.send("receipt.build", "stuck", { links: [CODE] });
  expect(await f.step("receipt", "build")).toMatchObject({ question: "Is tax inside?", choices: ["Yes", "No"], links: 1 });
  await f.send("receipt.build", "stuck", { question: "Which tax?" });
  expect((await f.step("receipt", "build")).choices).toBeUndefined();
  await expect(f.send("receipt.thai", "stuck", { links: [CODE] })).rejects.toThrow("STEP_QUESTION_REQUIRED");
  // Back and done in one call would jump over the staff check.
  const twice = [{ target: "receipt.test", state: "in_progress" as const }, { target: "receipt.test", state: "done" as const }];
  await expect(f.t.mutation(api.steps.update, { token: f.staff, ticket: f.ticket, updates: twice })).rejects.toThrow("STEP_UPDATE_INVALID");
  expect((await f.step("receipt", "test")).state).toBe("check");
});

test("a part staff removed stays removed, and an old Undo never lands on a newer part", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    const f = await fixture();
    const save = (parts: object) => f.t.mutation(api.steps.savePlan, { token: f.staff, ticket: f.ticket, ...parsePlanFile({ screens: { parts } }) });
    const names = async () => (await f.read()).parts.map(part => part.name);
    await f.send("receipt.test", "check");
    const { eventId } = await f.decide("receipt", "test", { kind: "ok" });
    const removed = await f.t.mutation(api.steps.edit, { token: f.staff, id: f.id, edit: { kind: "remove", part: "receipt" } });
    expect(await save({ Receipt: [], Refund: [] })).toEqual({ added: 1, replayed: false, removedByStaff: ["Receipt"] });
    expect(await names()).not.toContain("Receipt");
    vi.setSystemTime(Date.now() + 1_000);
    await f.t.mutation(api.steps.edit, { token: f.staff, id: f.id, edit: { kind: "add", name: "Receipt", of: "screens" } });
    await f.send("receipt.test", "check");
    await f.send("receipt.test", "in_progress");
    for (const old of [eventId!, removed.eventId!]) await expect(f.t.mutation(api.steps.undo, { token: f.staff, eventId: old })).rejects.toThrow("STEP_CHANGED");
    expect((await f.step("receipt", "test")).state).toBe("in_progress");
    // Staff brought it back, so the agent's file may name it again.
    expect(await save({ Receipt: [] })).toEqual({ added: 0, replayed: false });
    await f.consistent();
  } finally { vi.useRealTimers(); }
});

test("undoing a removal is refused once the plan gave that kind other steps", async () => {
  const f = await fixture({ approve: false });
  const { eventId } = await f.t.mutation(api.steps.edit, { token: f.staff, id: f.id, edit: { kind: "remove", part: "receipt" } });
  await f.t.mutation(api.steps.savePlan, { token: f.staff, ticket: f.ticket, ...parsePlanFile({ screens: { steps: ["Draw", "Ship"], parts: ["Refund"] } }) });
  await expect(f.t.mutation(api.steps.undo, { token: f.staff, eventId: eventId! })).rejects.toThrow("STEP_CHANGED");
  await f.t.mutation(api.steps.approve, { token: f.staff, id: f.id, revision: (await f.read()).revision });
  expect(await f.send("all", "done")).toMatchObject({ changed: 2 });
  await f.consistent();
});
