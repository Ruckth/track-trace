import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { ticketSearchFields } from "../../shared/search-pieces";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { T3_DOCTOR_PATH, t3BearerPattern, t3ProofIntent, TICKET_KEY_PATH, TICKET_MCP_PATH } from "../../shared/t3-doctor";
import type { T3Change, TicketKeyPermission } from "../../shared/t3-doctor";
import { fixtures, identityTest } from "./identity-harness";
import { modules } from "./modules";
import { MEDIA_ENV, sentMedia } from "./media-fixture";

// Keys issued by real emailed proof, used over the real HTTP routes.
const SITE = "https://some.convex.site";
beforeEach(() => {
  vi.stubEnv("TICKET_KEYS_ENABLED", "true");
  vi.stubEnv("T3_DOCTOR_EPOCH", "b".repeat(64));
  vi.stubEnv("CONVEX_SITE_URL", SITE);
  vi.stubEnv("CONVEX_CLOUD_URL", "http://127.0.0.1:3212");
  vi.stubEnv("LOCAL_FIXTURES_ENABLED", "true");
  vi.stubEnv("IDENTITY_SENDER", "local");
  vi.stubEnv("IDENTITY_CODE_KEY", "local-only-identity-code-key-0123456789abcdef");
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

async function fixture() {
  const t = identityTest(modules);
  const [pos, ops] = await t.run(async ctx => await Promise.all(["POS", "OPS"].map(key =>
    ctx.db.insert("projects", { key, name: `${key} Project`, createdAt: Date.now(), updatedAt: Date.now() }))));
  const person = async (role: "owner" | "staff", email: string) => ({ email, ...await t.mutation(fixtures.staff, { email, name: email.split("@")[0], role }) });
  const staff = await person("staff", "holder@example.test");
  const owner = await person("owner", "owner@example.test");
  const customer = await t.mutation(fixtures.customer, { username: "fixturecustomer", projectIds: [pos, ops] });
  for (const [projectId, session, title] of [[pos, staff.session, "Printer jam"], [pos, customer.session, "Printer offline"], [ops, customer.session, "Printer secret"]] as const) {
    await t.mutation(api.tickets.createTicket, { token: session, projectId, title, description: "Shared word", media: [], requestId: `seed ${title}` });
  }
  async function change(change: T3Change, user = staff) {
    const { action, intendedChange } = t3ProofIntent(change);
    const { challengeId } = await t.action(api.identity.sendChallengeCode, { token: user.session, purpose: action, target: intendedChange });
    const delivery = await t.query(internal.identity.readLocalDelivery, { to: user.email });
    return await t.mutation(api.t3_keys.change, { token: user.session, change: change as never, proof: { challengeId: challengeId as string, code: delivery!.code } });
  }
  async function issue(permission: TicketKeyPermission = "change", user = staff, projectId: Id<"projects"> = pos) {
    const result = await change({ kind: "issue-ticket", projectId, machineLabel: "Cloud agent", days: 30, permission }, user);
    if (!("bearer" in result)) throw new Error("Fixture issuance failed");
    return result;
  }
  const post = (path: string, bearer: string | null, body: unknown, headers: Record<string, string> = {}) => t.fetch(path, {
    method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json", ...(bearer === null ? {} : { Authorization: `Bearer ${bearer}` }), ...headers },
  });
  async function call(bearer: string | null, op: string, input: object = {}) {
    const response = await post(TICKET_KEY_PATH, bearer, { op, input });
    return { status: response.status, ...await response.json() as { value?: any; code?: string; detail?: string; ref?: string } };
  }
  async function mcp(bearer: string | null, method: string, params: object = {}) {
    const response = await post(TICKET_MCP_PATH, bearer, { jsonrpc: "2.0", id: 1, method, params });
    return { status: response.status, ...await response.json() as { result?: any; error?: { code: number; message: string }; code?: string } };
  }
  const stored = () => t.run(async ctx => ({
    tickets: await ctx.db.query("tickets").collect(), events: await ctx.db.query("ticketEvents").collect(), messages: await ctx.db.query("ticketMessages").collect(),
  }));
  return { t, pos, ops, staff, owner, customer, change, issue, post, call, mcp, stored };
}

test("a key reads its Project as its holder, over JSON and as MCP tools, and only its digest is stored", async () => {
  const f = await fixture();
  expect((await f.t.query(api.t3_keys.settings, { token: f.staff.session })).ticketKeys).toEqual({ mcpUrl: `${SITE}/mcp` });
  const { bearer, keyId } = await f.issue("read");
  const secret = bearer.match(t3BearerPattern)![2];
  const everything = await f.t.run(async ctx => JSON.stringify([await ctx.db.query("t3DoctorKeys").collect(), await ctx.db.query("sessionAdmissions").collect()]));
  expect(everything).not.toContain(secret);
  expect((await f.t.query(api.t3_keys.keys, { token: f.staff.session, team: false, paginationOpts: { cursor: null, numItems: 10 } })).page)
    .toMatchObject([{ keyId, machineLabel: "Cloud agent", project: "POS", permission: "read", state: "available", own: true }]);

  const home = await f.call(bearer, "overview");
  expect(home).toMatchObject({ status: 200, value: { staff: { name: "holder" }, projects: [{ key: "POS" }] } });
  expect(home.value.projects).toHaveLength(1);
  const found = await f.call(bearer, "find", { text: "printer" });
  expect(found.value.tickets.map((row: { ref: string }) => row.ref).sort()).toEqual(["POS-0001", "POS-0002"]);
  const tools = await f.mcp(bearer, "tools/list");
  expect(tools.result.tools.map((tool: { name: string }) => tool.name)).toEqual(["ticket_home", "ticket_today", "ticket_find", "ticket_get"]);
  const read = await f.mcp(bearer, "tools/call", { name: "ticket_get", arguments: { tickets: ["pos-1"] } });
  expect(read.result).toMatchObject({ isError: false });
  expect(read.result.content[0].text).toContain("Title: Printer jam");
});

test("the file addresses a key reads open only its own Project, and only while the key works", async () => {
  for (const [name, value] of Object.entries(MEDIA_ENV)) vi.stubEnv(name, value);
  const f = await fixture();
  const attach = async (projectId: Id<"projects">, requestId: string) => {
    const upload = await f.t.mutation(api.uploads.createUploadIntent, { token: f.customer.session, idempotencyKey: requestId, files: [{ name: "shot.png", size: 1, type: "image/png" }] });
    return await f.t.mutation(api.tickets.createTicket, { token: f.customer.session, projectId, title: requestId, description: "", requestId,
      media: await sentMedia(upload), uploadIntentId: upload.intentId, uploadIntentSecret: upload.secret });
  };
  const inPos = await attach(f.pos, "key-readable-upload"), inOps = await attach(f.ops, "key-other-project-upload");
  const { bearer, keyId } = await f.issue("read");
  const { value } = await f.call(bearer, "read", { refs: ["POS-0003"] });
  const url: string = JSON.stringify(value).match(/https:\/\/files\.fixture\.invalid\/m\/[^"\\]+\/file/)![0];
  const [session, ticket] = new URL(url).pathname.split("/")[2].split(".");
  expect(ticket).toBe(inPos);
  const mayRead = (ticketId: string = ticket) => f.t.query(internal.media_views.mayRead, { session, ticket: ticketId });
  expect(await mayRead()).toBe(true);
  // The holder is staff, but the key is for one Project.
  expect(await mayRead(inOps)).toBe(false);
  const row = (await f.t.run(ctx => ctx.db.get(keyId)))!;
  await f.t.run(ctx => ctx.db.patch(keyId, { expiresAt: Date.now() }));
  expect(await mayRead()).toBe(false);
  await f.t.run(ctx => ctx.db.patch(keyId, { expiresAt: row.expiresAt }));
  expect(await mayRead()).toBe(true);
  expect(await f.change({ kind: "revoke", keyId })).toEqual({ ok: true });
  expect(await mayRead()).toBe(false);
});

test("a key names only the customers of its own Project, and hears nothing of the others", async () => {
  const f = await fixture();
  const add = async (projectId: Id<"projects">, name: string) => (await f.t.mutation(api.businesses.create, { token: f.staff.session, projectId, name })).businessId;
  const clinic = await add(f.pos, "Baan Suan Clinic"), cafe = await add(f.ops, "Café Nine");
  const { bearer } = await f.issue();
  const made = await f.call(bearer, "create", { title: "Till", description: "", requestId: "key-customer", customer: "baan suan clinic", toldVia: "visit" });
  expect(made.status).toBe(200);
  expect((await f.stored()).tickets.find(row => row.title === "Till")).toMatchObject({ businessId: clinic, toldVia: "visit" });
  expect((await f.call(bearer, "find", { customer: "Baan Suan Clinic" })).value).toMatchObject({ customer: "Baan Suan Clinic", tickets: [{ title: "Till", customer: "Baan Suan Clinic" }] });

  const before = await f.stored();
  for (const customer of ["Café Nine", cafe]) {
    for (const [op, input] of [["create", { title: "No", description: "", requestId: "key-other" }], ["find", {}], ["change", { refs: ["POS-0001"] }]] as const) {
      const answer = await f.call(bearer, op, { ...input, customer });
      expect(answer).toMatchObject({ status: 400, code: "CUSTOMER_NOT_FOUND" });
      expect(answer.detail!.replace(`called "${customer}"`, "")).not.toMatch(/Café|OPS/);
    }
  }
  // As a tool, a dry run asks what the name means and writes nothing.
  const tool = async (args: object) => (await f.mcp(bearer, "tools/call", { name: "ticket_create", arguments: { title: "Till", dry_run: true, ...args } })).result;
  expect((await tool({ customer: "BAAN SUAN CLINIC" })).content[0].text).toContain("Customer: Baan Suan Clinic");
  expect(await tool({ customer: "Baan" })).toMatchObject({ isError: true, content: [{ text: expect.stringContaining('Near: "Baan Suan Clinic"') }] });
  expect(await f.stored()).toEqual(before);
  await f.mcp(bearer, "tools/call", { name: "ticket_create", arguments: { title: "By tool", customer: "Baan Suan Clinic", via: "phone" } });
  expect((await f.stored()).tickets.find(row => row.title === "By tool")).toMatchObject({ businessId: clinic, toldVia: "phone" });
});

test("every unusable key is refused the same way on both routes, and nothing changes", async () => {
  const f = await fixture();
  const { bearer, keyId } = await f.issue();
  const before = await f.stored();
  async function refused(presented: string | null) {
    expect(await f.call(presented, "change", { refs: ["POS-0001"], status: "done" })).toEqual({ status: 401, code: "KEY_REJECTED" });
    expect(await f.call(presented, "find")).toEqual({ status: 401, code: "KEY_REJECTED" });
    for (const method of ["initialize", "ping", "tools/list"]) expect(await f.mcp(presented, method)).toEqual({ status: 401, code: "KEY_REJECTED" });
    expect(await f.mcp(presented, "tools/call", { name: "ticket_home" })).toEqual({ status: 401, code: "KEY_REJECTED" });
  }
  const works = async () => expect((await f.call(bearer, "find")).status).toBe(200);
  const key = (fields: object) => f.t.run(ctx => ctx.db.patch(keyId, fields));
  const holder = (fields: object) => f.t.run(ctx => ctx.db.patch(f.staff.staffId, fields));

  await works();
  await refused(null);
  await refused("");
  await refused("not-a-key");
  await refused(f.staff.session);
  await refused(bearer.slice(0, -1) + (bearer.endsWith("0") ? "1" : "0"));
  await refused(bearer.replace(/_[a-f0-9]{32}/, `_${"0".repeat(32)}`));

  const { expiresAt } = (await f.t.run(ctx => ctx.db.get(keyId)))!;
  await key({ expiresAt: Date.now() }); await refused(bearer); await key({ expiresAt });
  // Disabled, then enabled again: the generation moved on, so the key stays dead.
  await f.t.run(async ctx => { const row = (await ctx.db.get(f.staff.staffId))!; await ctx.db.patch(row._id, { status: "disabled" }); });
  await refused(bearer);
  await holder({ status: "active" }); await works();
  await holder({ generation: 2 }); await refused(bearer);
  await holder({ generation: 1 }); await works();

  await f.t.run(ctx => ctx.db.patch(f.pos, { archivedAt: Date.now() })); await refused(bearer);
  await f.t.run(ctx => ctx.db.patch(f.pos, { archivedAt: undefined })); await works();
  vi.stubEnv("T3_DOCTOR_EPOCH", "c".repeat(64)); await refused(bearer);
  vi.stubEnv("T3_DOCTOR_EPOCH", "b".repeat(64)); await works();
  vi.stubEnv("CONVEX_SITE_URL", "https://other.convex.site"); await refused(bearer);
  vi.stubEnv("CONVEX_SITE_URL", SITE); await works();

  expect(await f.change({ kind: "revoke", keyId })).toEqual({ ok: true });
  await refused(bearer);
  expect(await f.stored()).toEqual(before);
});

test("a key ends with the pilot release it was issued under, and while pilot traffic is closed", async () => {
  const f = await fixture();
  const { bearer, keyId } = await f.issue();
  const [previous, epoch, manifestDigest] = ["1", "2", "3"].map(digit => digit.repeat(64));
  const pilot = (traffic: "open" | "closed") => Object.entries({
    TICKET_DEPLOYMENT_MODE: "named-pilot", TICKET_PILOT_EPOCH: epoch, TICKET_PILOT_PREVIOUS_EPOCH: previous, TICKET_PILOT_MANIFEST_SHA256: manifestDigest,
    TICKET_PILOT_TRAFFIC: traffic, TICKET_PILOT_INVITATIONS: "false", TICKET_PILOT_IDENTITY_SENDER: "false", MEDIA_CLEANUP_ENABLED: "false", LOCAL_FIXTURES_ENABLED: "false",
  }).forEach(([name, value]) => vi.stubEnv(name, value));
  const stamp = (pilotEpoch: string) => f.t.run(async ctx => {
    const row = (await ctx.db.get(keyId))!;
    if (!("sessionId" in row)) throw new Error("Not a Ticket key");
    await ctx.db.patch(row.sessionId, { pilotEpoch });
  });
  await f.t.run(async ctx => {
    await ctx.db.patch(f.staff.staffId, { pilotEpoch: epoch });
    await ctx.db.insert("pilotRelease", { deploymentOrigin: "http://127.0.0.1:3212", epoch, previousEpoch: previous, manifestDigest, projectIds: [f.pos], ticketDisposalDeadline: Date.now() + 86_400_000 });
  });
  pilot("open");
  await stamp(previous);
  expect(await f.call(bearer, "find")).toEqual({ status: 401, code: "KEY_REJECTED" });
  await stamp(epoch);
  expect((await f.call(bearer, "find")).status).toBe(200);
  pilot("closed");
  expect(await f.call(bearer, "find")).toEqual({ status: 401, code: "KEY_REJECTED" });
});

test("disabling a person in Team stops their key on the next call", async () => {
  const f = await fixture();
  const { bearer } = await f.issue();
  const { challengeId: _sent } = await f.t.action(api.identity.sendChallengeCode, { token: f.owner.session, purpose: "staff-disable", target: f.staff.staffId });
  const { code } = (await f.t.query(internal.identity.readLocalDelivery, { to: f.owner.email }))!;
  expect((await f.call(bearer, "find")).status).toBe(200);
  await f.t.mutation(api.identity.setStaffAccess, { token: f.owner.session, staffId: f.staff.staffId, status: "disabled", proof: { code } });
  expect(await f.call(bearer, "find")).toEqual({ status: 401, code: "KEY_REJECTED" });
});

test("replacing a key keeps its limits and ends the old one at once", async () => {
  const f = await fixture();
  const first = await f.issue("read");
  await expect(f.change({ kind: "rotate", keyId: first.keyId, days: 60 })).rejects.toThrow("DOCTOR_INVALID_EXPIRY");
  const next = await f.change({ kind: "rotate", keyId: first.keyId });
  if (!("bearer" in next)) throw new Error("Fixture rotation failed");
  expect(next.expiresAt).toBe(first.expiresAt);
  expect((await f.call(first.bearer, "find")).status).toBe(401);
  expect((await f.call(next.bearer, "find")).status).toBe(200);
  expect(await f.call(next.bearer, "change", { refs: ["POS-0001"], status: "done" })).toEqual({ status: 403, code: "KEY_READ_ONLY" });
});

test("a read key cannot change, create or reply, and is not shown those tools", async () => {
  const f = await fixture();
  const { bearer } = await f.issue("read");
  const before = await f.stored();
  const denied = { status: 403, code: "KEY_READ_ONLY" };
  expect(await f.call(bearer, "change", { refs: ["POS-0001"], status: "done" })).toEqual(denied);
  expect(await f.call(bearer, "change", { refs: ["POS-0002"], reply: { body: "Hello", requestId: "r1" } })).toEqual(denied);
  expect(await f.call(bearer, "create", { title: "New", description: "", requestId: "r2" })).toEqual(denied);
  for (const name of ["ticket_update", "ticket_create", "ticket_reply"]) {
    expect((await f.mcp(bearer, "tools/call", { name, arguments: { tickets: ["POS-0001"], status: "resolved" } })).error).toEqual({ code: -32602, message: `Unknown tool: ${name}` });
  }
  expect(await f.stored()).toEqual(before);
});

test("another Project answers as if it did not exist", async () => {
  const f = await fixture();
  const { bearer } = await f.issue();
  const before = await f.stored();
  expect(await f.call(bearer, "find", { projectKeys: ["OPS"] })).toMatchObject({ status: 400, code: "PROJECT_NOT_FOUND", detail: 'No active Project "OPS". Projects: POS.' });
  expect((await f.call(bearer, "find", { text: "secret" })).value.tickets).toEqual([]);
  const read = await f.call(bearer, "read", { refs: ["OPS-0001", "OPS-0999"] });
  expect(read.value).toEqual([{ ref: "OPS-0001", missing: true }, { ref: "OPS-0999", missing: true }]);
  for (const ref of ["OPS-0001", "OPS-0999"]) {
    expect(await f.call(bearer, "change", { refs: ["POS-0001", ref], status: "done" })).toEqual({ status: 400, code: "TICKET_UNAVAILABLE", ref });
  }
  expect(await f.call(bearer, "create", { projectKey: "OPS", title: "New", description: "", requestId: "r1" })).toMatchObject({ status: 400, code: "PROJECT_NOT_FOUND" });
  expect(await f.stored()).toEqual(before);
});

test("a search never counts matches in other Projects, however the Project list is written", async () => {
  const f = await fixture();
  const { bearer } = await f.issue("read");
  // More matches elsewhere than one search reads: a count that crossed Projects would show in hasMore.
  await f.t.run(async ctx => {
    const row = (await ctx.db.query("tickets").withIndex("by_project_ticket", q => q.eq("projectKey", "OPS")).first())!;
    const { _id, _creationTime, ...fields } = row;
    for (let number = 100; number < 400; number++) await ctx.db.insert("tickets", { ...fields, ticketNumber: number, ...ticketSearchFields({ title: "elsewhere zqxword", description: "" }) });
  });
  for (const projectKeys of [undefined, [], ["POS"], ["POS", "pos"]]) {
    const { status, value } = await f.call(bearer, "find", { text: "zqxword", ...(projectKeys && { projectKeys }) });
    expect(status).toBe(200);
    expect(value).toMatchObject({ tickets: [], hasMore: false });
  }
  expect((await f.call(bearer, "find", { projectKeys: [] })).value.tickets).toHaveLength(2);
});

test("customers and signed-out callers cannot issue keys, and proof fits one exact key", async () => {
  const f = await fixture();
  const change = { kind: "issue-ticket" as const, projectId: f.pos, machineLabel: "Agent", days: 30, permission: "read" as const };
  const proof = { challengeId: "x", code: "00000000" };
  await expect(f.t.mutation(api.t3_keys.change, { change, proof })).rejects.toThrow("NAMED_STAFF_REQUIRED");
  await expect(f.t.mutation(api.t3_keys.change, { token: f.customer.session, change, proof })).rejects.toThrow("NAMED_STAFF_REQUIRED");
  await expect(f.t.query(api.t3_keys.settings, { token: f.customer.session })).rejects.toThrow("NAMED_STAFF_REQUIRED");

  const { action, intendedChange } = t3ProofIntent(change);
  const { challengeId } = await f.t.action(api.identity.sendChallengeCode, { token: f.staff.session, purpose: action, target: intendedChange });
  const { code } = (await f.t.query(internal.identity.readLocalDelivery, { to: f.staff.email }))!;
  const spend = (other: object) => f.t.mutation(api.t3_keys.change, { token: f.staff.session, change: { ...change, ...other }, proof: { challengeId: challengeId as string, code } });
  // A code confirmed for a reading key never makes one that can change Tickets, or lasts longer.
  expect(await spend({ permission: "change" })).toEqual({ ok: false });
  expect(await spend({ days: 90 })).toEqual({ ok: false });
  expect(await spend({ projectId: f.ops })).toEqual({ ok: false });
  expect(await spend({})).toMatchObject({ ok: true });
  expect(await spend({})).toEqual({ ok: false });
  for (const days of [0, 91, 1.5]) await expect(f.change({ ...change, days })).rejects.toThrow("DOCTOR_INVALID_EXPIRY");
});

test("three active keys is the limit, an Owner can revoke anyone's, and staff only their own", async () => {
  const f = await fixture();
  const keys = [await f.issue(), await f.issue(), await f.issue("read")];
  await expect(f.issue()).rejects.toThrow("DOCTOR_KEY_LIMIT");
  const ownerKey = await f.issue("change", f.owner);
  await expect(f.change({ kind: "revoke", keyId: ownerKey.keyId })).rejects.toThrow("DOCTOR_KEY_UNAVAILABLE");
  expect(await f.change({ kind: "revoke", keyId: keys[0].keyId }, f.owner)).toEqual({ ok: true });
  expect((await f.call(keys[0].bearer, "find")).status).toBe(401);
  expect((await f.call(keys[1].bearer, "find")).status).toBe(200);
});

test("changes keep the version check and audit trail, and history names the key to staff only", async () => {
  const f = await fixture();
  const { bearer, keyId } = await f.issue();
  expect(await f.call(bearer, "change", { refs: ["POS-0002"], title: "Newer", expectedVersion: 9 })).toMatchObject({ status: 400, code: "VERSION_CONFLICT", ref: "POS-0002" });
  expect(await f.call(bearer, "change", { refs: ["POS-0002"], status: "in_progress", assignee: "me", reply: { body: "On it", requestId: "r1" } })).toMatchObject({
    status: 200, value: [{ ref: "POS-0002", status: "in_progress", assignee: "holder", changed: true }],
  });
  const { tickets, events, messages } = await f.stored();
  const ticket = tickets.find(row => row.projectKey === "POS" && row.ticketNumber === 2)!;
  const changed = events.filter(row => row.ticketId === ticket._id && row.action === "status_changed");
  const row = (await f.t.run(ctx => ctx.db.get(keyId)))!;
  if (!("sessionId" in row)) throw new Error("Expected a Ticket key");
  expect(changed).toMatchObject([{ actorRole: "staff", actorStaffId: f.staff.staffId, sessionId: row.sessionId }]);
  expect(messages).toMatchObject([{ body: "On it", staffId: f.staff.staffId, authorSessionId: row.sessionId }]);

  const [{ history }] = (await f.call(bearer, "read", { refs: ["POS-0002"], history: 10 })).value;
  expect(history.find((event: { action: string }) => event.action === "status_changed")).toMatchObject({ by: "staff", key: "Cloud agent", from: "new", to: "in_progress" });
  expect(history.find((event: { action: string }) => event.action === "created").key).toBeUndefined();
  const activity = (token: string) => f.t.query(api.tickets.pageTicketActivity, { token, id: ticket._id, paginationOpts: { cursor: null, numItems: 10 } });
  expect((await activity(f.staff.session)).page.filter(event => event.keyName === "Cloud agent").length).toBeGreaterThan(0);
  // Replies and assignments name the key as well, and only staff see it.
  const thread = (token: string) => f.t.query(api.conversations.page, { token, id: ticket._id, paginationOpts: { cursor: null, numItems: 10 } });
  expect((await thread(f.staff.session)).page).toMatchObject([{ body: "On it", keyName: "Cloud agent" }]);
  const assignment = (await f.t.query(api.ticket_routing.getAssignment, { token: f.staff.session, ticketId: ticket._id }))!;
  expect(assignment.events).toMatchObject([{ reviewer: "holder", assignee: "holder", keyName: "Cloud agent" }]);
  for (const seen of [await activity(f.customer.session), await thread(f.customer.session)]) expect(JSON.stringify(seen)).not.toContain("Cloud agent");
});

test("creating is safe to retry, and a retry with other content is refused", async () => {
  const f = await fixture();
  const { bearer } = await f.issue();
  const input = { title: "From the cloud", description: "", requestId: "same" };
  const first = await f.call(bearer, "create", input);
  expect(first).toMatchObject({ status: 200, value: { created: true, ticket: { projectKey: "POS", ticketNumber: 3, origin: "staff" } } });
  expect(await f.call(bearer, "create", input)).toMatchObject({ status: 200, value: { created: false, ticket: { ticketNumber: 3 } } });
  expect(await f.call(bearer, "create", { ...input, title: "Other" })).toMatchObject({ status: 400, code: "REQUEST_ID_CONFLICT" });
  const made = await f.mcp(bearer, "tools/call", { name: "ticket_create", arguments: { title: "From an app", description: null } });
  expect(made.result.content[0].text).toBe("created POS-0004, new, version 0");
});

test("a key opens nothing else, and its audit session cannot sign in", async () => {
  const f = await fixture();
  const { bearer } = await f.issue();
  const [, selector] = bearer.match(t3BearerPattern)!;
  await expect(f.t.query(api.agent.overview, { token: bearer })).rejects.toThrow("SESSION_EXPIRED");
  await expect(f.t.query(api.agent.overview, { token: `key:${selector}` })).rejects.toThrow("SESSION_EXPIRED");
  expect((await f.post(T3_DOCTOR_PATH, bearer, "")).status).toBe(404);
  // The scope is also closed at the source: these functions are internal.
  const registered = await import("../../convex/ticket_keys");
  for (const item of Object.values(registered)) { expect(item).toHaveProperty("isInternal", true); expect(item).not.toHaveProperty("isPublic", true); }
});

test("the routes refuse keys in the URL, foreign pages, wrong shapes and oversized bodies", async () => {
  const f = await fixture();
  const { bearer } = await f.issue();
  const body = { op: "find", input: {} };
  expect((await f.post(`${TICKET_KEY_PATH}?key=${bearer}`, null, body)).status).toBe(400);
  expect((await f.post(`${TICKET_MCP_PATH}?key=${bearer}`, bearer, body)).status).toBe(400);
  expect((await f.post(TICKET_KEY_PATH, bearer, body, { Origin: "https://evil.example" })).status).toBe(403);
  expect((await f.post(TICKET_MCP_PATH, bearer, {}, { Origin: "https://evil.example" })).status).toBe(403);
  expect((await f.post(TICKET_KEY_PATH, bearer, { ...body, padding: "x".repeat(300_000) })).status).toBe(400);
  for (const wrong of [[], "find", {}, { op: "constructor", input: {} }, { op: "find" }, { op: "delete", input: {} }]) {
    expect(await (await f.post(TICKET_KEY_PATH, bearer, wrong)).json()).toMatchObject({ code: "INVALID_INPUT" });
  }
  for (const method of ["GET", "DELETE"]) expect((await f.t.fetch(TICKET_MCP_PATH, { method })).status).toBe(405);
  const answer = await f.post(TICKET_KEY_PATH, bearer, body);
  expect(answer.headers.get("Cache-Control")).toBe("no-store");
  expect(answer.headers.get("Access-Control-Allow-Origin")).toBeNull();
  vi.stubEnv("TICKET_KEYS_ENABLED", "false");
  expect((await f.call(bearer, "find"))).toEqual({ status: 404, code: "NOT_FOUND" });
  expect((await f.t.query(api.t3_keys.settings, { token: f.staff.session })).ticketKeys).toBeNull();
});

test("MCP tool mistakes come back as text the model can act on", async () => {
  const f = await fixture();
  const { bearer } = await f.issue();
  const tool = async (name: string, args: object) => (await f.mcp(bearer, "tools/call", { name, arguments: args })).result as { isError: boolean; content: [{ text: string }] };
  expect(await tool("ticket_update", { tickets: "POS-0001", status: "resolved" })).toMatchObject({ isError: false });
  for (const [name, args, text] of [
    ["ticket_get", { tickets: ["OPS-0001"] }, "TICKET_NOT_FOUND"],
    ["ticket_find", { limit: "20" }, "limit must be a whole number"],
    ["ticket_find", { status: ["closed"] }, "status is one of"],
    ["ticket_update", { tickets: ["POS-0001"], urgency: "high" }, "INVALID_URGENCY"],
    ["ticket_update", { tickets: ["POS-0001"], title: "New" }, "pass its version"],
    ["ticket_create", { title: "x", image: ["/etc/passwd"] }, "has no field image"],
  ] as const) {
    const result = await tool(name, args);
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain(text);
  }
});

test("a key writes a Request's price and can never give the Owner's OK, not even an Owner's", async () => {
  const f = await fixture();
  const { bearer } = await f.issue("change", f.owner);
  const price = { baht: 12_000, days: 3, gets: "A list of sales by day" };
  expect(await f.call(bearer, "change", { refs: ["POS-0002"], kind: "request", price })).toMatchObject({ status: 200 });
  const written = (await f.stored()).tickets.find(row => row.title === "Printer offline")!;
  expect(written).toMatchObject({ kind: "request", quote: { price } });
  expect(written.quote).not.toHaveProperty("ok");
  for (const input of [{ refs: ["POS-0002"], price: { ...price, ok: true } }, { refs: ["POS-0002"], ok: true }, { refs: ["POS-0002"], price, ok: true }]) {
    expect((await f.call(bearer, "change", input)).status).not.toBe(200);
  }
  expect(await f.call(bearer, "change", { refs: ["POS-0002"], status: "in_progress" })).toMatchObject({ code: "PRICE_NOT_AGREED" });
  // Nothing of the refused calls stayed, and the key opens no other door to the OK.
  expect((await f.stored()).tickets.find(row => row.title === "Printer offline")).toEqual(written);
  expect((await f.call(bearer, "quotes:ok", { id: written._id, expectedVersion: written.version })).status).not.toBe(200);
  expect((await f.call(bearer, "read", { refs: ["POS-0002"] })).value[0].request).toMatchObject({ owner: "waiting", price });
});

test("a key that only reads cannot write a team note, and a key of another Project cannot read or write one", async () => {
  const f = await fixture();
  const note = { ref: "POS-0001", body: "For the team", requestId: "key-note" };
  const reading = (await f.issue("read")).bearer;
  expect(await f.call(reading, "note", note)).toMatchObject({ status: 403, code: "KEY_READ_ONLY" });
  expect(await f.t.run(({ db }) => db.query("ticketNotes").collect())).toEqual([]);
  expect((await f.call((await f.issue()).bearer, "note", note)).status).toBe(200);

  const other = (await f.issue("change", f.staff, f.ops)).bearer;
  const read = await f.call(other, "read", { refs: ["POS-0001"] });
  expect(JSON.stringify(read)).not.toContain("For the team");
  expect(read.value?.[0]?.missing ?? read.status >= 400).toBe(true);
  expect((await f.call(other, "note", { ...note, requestId: "key-note-2" })).status).toBeGreaterThanOrEqual(400);
  expect(await f.t.run(({ db }) => db.query("ticketNotes").collect())).toHaveLength(1);
});
