import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import { fixtures, identityTest } from "./identity-harness";
import { modules } from "./modules";

beforeEach(() => {
  vi.stubEnv("LOCAL_FIXTURES_ENABLED", "true");
  vi.stubEnv("CONVEX_CLOUD_URL", "http://127.0.0.1:3212");
});
afterEach(() => vi.unstubAllEnvs());

/** Two Projects of Tickets in every status, plus the small base seed. */
async function fixture() {
  const t = identityTest(modules);
  const seed = await t.mutation(internal.seed.install, {});
  for (const project of seed.projects) {
    await t.mutation(internal.seed.largeBatch, { projectId: project.id, sessions: seed.sessions, start: 0 });
  }
  const [staff, alice] = seed.sessions;
  const stored = () => t.run(async ctx => ({
    tickets: await ctx.db.query("tickets").collect(), events: await ctx.db.query("ticketEvents").collect(),
    messages: await ctx.db.query("ticketMessages").collect(), totals: await ctx.db.query("ticketTotals").collect(),
  }));
  const refOf = (row: { projectKey: string; ticketNumber: number }) => `${row.projectKey}-${String(row.ticketNumber).padStart(4, "0")}`;
  const owned = (await stored()).tickets.filter(row => row.ownerCustomerId && row.lifecycle === "active" && row.status === "new").map(refOf);
  return { t, seed, staff, alice, stored, refOf, owned };
}

test("customers cannot reach any agent operation", async () => {
  const { t, alice, owned, stored } = await fixture();
  const before = await stored();
  const denied = { data: { code: "STAFF_ONLY" } };
  await expect(t.query(api.agent.overview, { token: alice })).rejects.toMatchObject(denied);
  await expect(t.query(api.agent.find, { token: alice })).rejects.toMatchObject(denied);
  await expect(t.query(api.agent.read, { token: alice, refs: [owned[0]] })).rejects.toMatchObject(denied);
  await expect(t.mutation(api.agent.change, { token: alice, refs: [owned[0]], status: "done" })).rejects.toMatchObject(denied);
  expect(await stored()).toEqual(before);
});

test("find pages every Project's Tickets once, newest first, and totals agree with the overview", async () => {
  const { t, staff, stored, refOf } = await fixture();
  const active = (await stored()).tickets.filter(row => row.lifecycle === "active");
  const seen: { ref: string; createdAt: number }[] = [];
  let after: string | undefined;
  do {
    const page = await t.query(api.agent.find, { token: staff, limit: 7, ...(after ? { after } : {}) });
    expect(page.hasMore).toBe(page.after !== undefined);
    seen.push(...page.tickets);
    after = page.after;
  } while (after);
  expect(seen.map(row => row.ref).sort()).toEqual(active.map(refOf).sort());
  expect(seen.every((row, index) => index === 0 || seen[index - 1].createdAt >= row.createdAt)).toBe(true);
  const { projects } = await t.query(api.agent.overview, { token: staff });
  const counted = projects.reduce((sum, project) => sum + Object.values(project.totals).reduce((a, b) => a + b, 0), 0);
  expect(counted).toBe(active.length);
});

test("every page size returns each Ticket once, even when creation times disagree with Ticket numbers", async () => {
  const { t, staff, stored, refOf } = await fixture();
  // Imported and seeded Tickets can carry times that do not follow their numbers.
  await t.run(async ctx => {
    for (const row of await ctx.db.query("tickets").collect()) await ctx.db.patch(row._id, { createdAt: 1_700_000_000_000 + (row.ticketNumber * 7919) % 101 });
  });
  const statuses = ["new", "acknowledged", "in_progress", "waiting"] as const;
  const open = (await stored()).tickets.filter(row => row.lifecycle === "active" && row.status !== "done").map(refOf).sort();
  for (const limit of [3, 7, 50]) {
    const seen: string[] = [];
    let after: string | undefined;
    do {
      const page = await t.query(api.agent.find, { token: staff, statuses: [...statuses], limit, ...(after ? { after } : {}) });
      seen.push(...page.tickets.map(row => row.ref));
      after = page.after;
    } while (after);
    expect([...seen].sort()).toEqual(open);
    for (const key of ["APP-", "POS-"]) {
      const project = seen.filter(ref => ref.startsWith(key));
      expect(project).toEqual([...project].sort().reverse());
    }
  }
});

test("find combines Project, status, assignee and text filters and explains values it cannot use", async () => {
  const { t, staff, stored, refOf } = await fixture();
  const rows = (await stored()).tickets;
  const [first, second] = rows.filter(row => row.projectKey === "POS" && row.status === "new" && row.lifecycle === "active").map(refOf);
  await t.mutation(api.agent.change, { token: staff, refs: [first, second], assignee: "me" });
  await t.mutation(api.agent.change, { token: staff, refs: [second], status: "in_progress" });

  const mine = await t.query(api.agent.find, { token: staff, assignee: "me", statuses: ["new"], projectKeys: ["pos"] });
  expect(mine.tickets.map(row => row.ref)).toEqual([first]);
  expect((await t.query(api.agent.overview, { token: staff })).mine.map(row => row.ref).sort()).toEqual([first, second].sort());
  const waiting = await t.query(api.agent.find, { token: staff, statuses: ["waiting", "done"], limit: 50 });
  expect(new Set(waiting.tickets.map(row => row.status))).toEqual(new Set(["waiting", "done"]));
  const nobody = await t.query(api.agent.find, { token: staff, assignee: "none", projectKeys: ["POS"], limit: 50 });
  expect(nobody.tickets.map(row => row.ref)).not.toContain(first);

  const text = await t.query(api.agent.find, { token: staff, text: "queue", projectKeys: ["APP"], limit: 5 });
  expect(text.tickets).toHaveLength(5);
  expect(text.tickets.every(row => row.ref.startsWith("APP-"))).toBe(true);
  expect(text).toMatchObject({ hasMore: true });
  expect(text.after).toBeUndefined();

  await expect(t.query(api.agent.find, { token: staff, projectKeys: ["NOPE"] })).rejects.toMatchObject({ data: { code: "PROJECT_NOT_FOUND", detail: expect.stringContaining("APP, POS") } });
  await expect(t.query(api.agent.find, { token: staff, assignee: "Nobody Here" })).rejects.toMatchObject({ data: { code: "ASSIGNEE_NOT_FOUND" } });
  await expect(t.query(api.agent.find, { token: staff, limit: 51 })).rejects.toMatchObject({ data: { code: "INVALID_LIMIT" } });
  await expect(t.query(api.agent.find, { token: staff, after: "junk" })).rejects.toMatchObject({ data: { code: "INVALID_CURSOR" } });
});

test("text search keeps the Tickets containing most of the words and says when weaker ones were left out", async () => {
  const { t, staff } = await fixture();
  const create = (title: string, description: string) => t.mutation(api.tickets.createTextTicket, { token: staff, projectKey: "APP", title, description, requestId: title });
  await create("Card terminal times out", "Chiang Mai branch, serial VX-88213.");
  await create("Card points missing", "Main till.");
  const refs = async (text: string, extra = {}) => {
    const { tickets, search, hasMore } = await t.query(api.agent.find, { token: staff, text, ...extra });
    return { titles: tickets.map(row => row.title), search, hasMore };
  };
  expect(await refs("terminal Chiang Mai")).toEqual({ titles: ["Card terminal times out"], hasMore: false, search: { matchedWords: 3, words: 3, weakerHidden: expect.any(Boolean) } });
  expect(await refs("card terminal timeout")).toMatchObject({ titles: ["Card terminal times out"], search: { matchedWords: 2, words: 3, weakerHidden: true } });
  expect((await refs("card", { statuses: ["new", "waiting"] })).titles.sort()).toEqual(["Card points missing", "Card terminal times out"]);
  expect((await refs("card", { projectKeys: ["POS"] })).titles).toEqual([]);
  await expect(refs("!!")).rejects.toMatchObject({ data: { code: "INVALID_SEARCH" } });
});

test("text search finds every Ticket with all the words behind many with one of them", async () => {
  const { t, staff } = await fixture();
  const create = (title: string) => t.mutation(api.tickets.createTextTicket, { token: staff, projectKey: "APP", title, description: "", requestId: title });
  for (let n = 0; n < 2; n++) await create(`Zebra gate ${n}`);
  for (let n = 0; n < 25; n++) await create(`Zebra ${n}`);
  for (let n = 2; n < 4; n++) await create(`Zebra gate ${n}`);
  const all = await t.query(api.agent.find, { token: staff, text: "zebra gate" });
  expect(all.tickets.map(row => row.title).sort()).toEqual([0, 1, 2, 3].map(n => `Zebra gate ${n}`));
  expect(all).toMatchObject({ hasMore: false, search: { matchedWords: 2, words: 2, weakerHidden: true } });
  const some = await t.query(api.agent.find, { token: staff, text: "zebra gate", limit: 3 });
  expect(some.tickets).toHaveLength(3);
  expect(some.hasMore).toBe(true);
});

test("read returns several Tickets with their latest messages and marks missing and archived ones", async () => {
  const { t, staff, owned } = await fixture();
  const [ref, archived] = owned;
  await t.mutation(api.agent.change, { token: staff, refs: [ref], reply: { body: "First", requestId: "reply-1" } });
  await t.mutation(api.agent.change, { token: staff, refs: [ref], reply: { body: "Second?", ask: true, link: "https://example.com/guide", requestId: "reply-2" } });
  await t.mutation(api.agent.change, { token: staff, refs: [archived], archived: true });
  const [open, gone, missing] = await t.query(api.agent.read, { token: staff, refs: [ref, archived, "POS-9999"], messages: 1, history: 5 });
  if (open.missing || gone.missing) throw new Error("expected both Tickets");
  expect(open).toMatchObject({ ref, status: "waiting", canReply: true, moreMessages: true });
  expect(open.messages).toEqual([expect.objectContaining({ role: "staff", body: "Second?", asked: true, link: "https://example.com/guide" })]);
  expect(open.history[0]).toMatchObject({ from: "new", to: "waiting", by: "staff" });
  expect(gone).toMatchObject({ archived: true, canReply: false });
  expect(missing).toEqual({ ref: "POS-9999", missing: true });
});

test("a change set applies to every Ticket or to none", async () => {
  const { t, staff, owned, stored } = await fixture();
  const before = await stored();
  await expect(t.mutation(api.agent.change, { token: staff, refs: [owned[0], "POS-9999"], status: "done" }))
    .rejects.toMatchObject({ data: { code: "TICKET_UNAVAILABLE", ref: "POS-9999" } });
  await expect(t.mutation(api.agent.change, { token: staff, refs: [owned[0]], status: "done", addTags: ["missing tag"] }))
    .rejects.toMatchObject({ data: { code: "TAG_NOT_FOUND" } });
  expect(await stored()).toEqual(before);

  await t.mutation(api.tickets.createTicketTag, { token: staff, name: "Hardware", color: "red" });
  const name = "hardware";
  const rows = await t.mutation(api.agent.change, { token: staff, refs: owned.slice(0, 2), status: "acknowledged", urgency: 80, assignee: "me", addTags: [name] });
  for (const row of rows) expect(row).toMatchObject({ status: "acknowledged", previousStatus: "new", urgency: 80, tags: ["Hardware"], changed: true });
  const again = await t.mutation(api.agent.change, { token: staff, refs: owned.slice(0, 2), status: "acknowledged", urgency: 80, assignee: "me", addTags: [name] });
  expect(again.map(row => row.changed)).toEqual([false, false]);
  const [cleared] = await t.mutation(api.agent.change, { token: staff, refs: [owned[0]], urgency: null, assignee: "none", removeTags: [name] });
  expect(cleared).not.toHaveProperty("urgency");
  expect(cleared).not.toHaveProperty("assignee");
  expect(cleared).not.toHaveProperty("tags");
});

test("the ready day is set, moved with a reason, read back and removed", async () => {
  const { t, staff, owned } = await fixture();
  const [ref] = owned;
  vi.useFakeTimers({ now: Date.UTC(2027, 0, 11, 3) });
  const change = (input: { ready?: string | null; why?: string }) => t.mutation(api.agent.change, { token: staff, refs: [ref], ...input });
  expect((await change({ ready: "2027-01-14" }))[0]).toMatchObject({ ready: "2027-01-14", changed: true });
  expect((await change({ ready: "2027-01-15", why: "Testing with your printer first." }))[0]).toMatchObject({ ready: "2027-01-15" });
  const [read] = await t.query(api.agent.read, { token: staff, refs: [ref], history: 5 });
  if (read.missing) throw new Error("expected the Ticket");
  expect(read).toMatchObject({ ready: "2027-01-15" });
  expect(read.history[0]).toMatchObject({ ready: "2027-01-15", why: "Testing with your printer first." });
  await expect(change({ ready: "2027-02-31" })).rejects.toMatchObject({ data: { code: "INVALID_READY" } });
  for (const input of [{ why: "No day" }, { ready: null, why: "No day" }])
    await expect(change(input)).rejects.toMatchObject({ data: { code: "INVALID_INPUT" } });
  await expect(change({ ready: "2027-01-10" })).rejects.toMatchObject({ data: { code: "INVALID_PLANNED_DAY", ref } });
  expect((await change({ ready: null }))[0]).not.toHaveProperty("ready");
  vi.useRealTimers();
});

test("an empty ready day is refused, and one bad day changes no Ticket", async () => {
  const { t, staff, owned } = await fixture();
  const refs = owned.slice(0, 2);
  vi.useFakeTimers({ now: Date.UTC(2027, 0, 11, 3) });
  await t.mutation(api.agent.change, { token: staff, refs, ready: "2027-01-14" });
  const kept = async () => (await t.query(api.agent.read, { token: staff, refs })).map(row => !row.missing && row.ready);
  await expect(t.mutation(api.agent.change, { token: staff, refs, ready: "" })).rejects.toMatchObject({ data: { code: "INVALID_READY" } });
  await expect(t.mutation(api.agent.change, { token: staff, refs, ready: "", why: "No day" })).rejects.toMatchObject({ data: { code: "INVALID_READY" } });
  for (const why of ["", "No day"]) await expect(t.mutation(api.agent.change, { token: staff, refs, why })).rejects.toMatchObject({ data: { code: "INVALID_INPUT" } });
  expect(await kept()).toEqual(["2027-01-14", "2027-01-14"]);
  vi.useRealTimers();
});

test("replacing text needs the version that was read; stale versions report the current one", async () => {
  const { t, staff, owned } = await fixture();
  const [ref] = owned;
  await expect(t.mutation(api.agent.change, { token: staff, refs: [ref], title: "New title" })).rejects.toMatchObject({ data: { code: "EXPECTED_VERSION_REQUIRED" } });
  const [before] = await t.query(api.agent.read, { token: staff, refs: [ref] });
  if (before.missing) throw new Error("expected the Ticket");
  const [after] = await t.mutation(api.agent.change, { token: staff, refs: [ref], title: "New title", expectedVersion: before.version });
  expect(after).toMatchObject({ title: "New title", version: before.version + 1 });
  const [kept] = await t.query(api.agent.read, { token: staff, refs: [ref] });
  expect(kept).toMatchObject({ description: before.description });
  await expect(t.mutation(api.agent.change, { token: staff, refs: [ref], status: "done", expectedVersion: before.version }))
    .rejects.toMatchObject({ data: { code: "VERSION_CONFLICT", ref, detail: expect.stringContaining(`version ${after.version}`) } });
  await expect(t.mutation(api.agent.change, { token: staff, refs: owned.slice(0, 2), title: "Same", expectedVersion: 0 })).rejects.toMatchObject({ data: { code: "INVALID_INPUT" } });
});

test("a reply and its status commit together, and a retry never sends it twice", async () => {
  const { t, staff, owned, stored } = await fixture();
  const [ref] = owned;
  const send = { token: staff, refs: [ref], status: "done" as const, reply: { body: "Fixed in the latest version.", requestId: "reply-done" } };
  const [first] = await t.mutation(api.agent.change, send);
  expect(first).toMatchObject({ status: "done", previousStatus: "new" });
  const [retry] = await t.mutation(api.agent.change, send);
  expect(retry).toMatchObject({ status: "done", version: first.version });
  expect((await stored()).messages.filter(message => message.body === send.reply.body)).toHaveLength(1);
  // Someone reopens it before a late retry: the retry repeats nothing, the status included.
  await t.mutation(api.agent.change, { token: staff, refs: [ref], status: "acknowledged" });
  const settled = await stored();
  const [late] = await t.mutation(api.agent.change, send);
  expect(late).toMatchObject({ status: "acknowledged", changed: false });
  expect(await stored()).toEqual(settled);
  await expect(t.mutation(api.agent.change, { ...send, reply: { ...send.reply, body: "Something else." } })).rejects.toMatchObject({ data: { code: "REQUEST_ID_CONFLICT" } });
  await t.mutation(api.agent.change, { token: staff, refs: [ref], status: "done" });
  // Reopening and replying is one call as well.
  const [reopened] = await t.mutation(api.agent.change, { token: staff, refs: [ref], status: "in_progress", reply: { body: "Looking again.", requestId: "reply-reopen" } });
  expect(reopened).toMatchObject({ status: "in_progress" });
  await expect(t.mutation(api.agent.change, { token: staff, refs: [ref], status: "done", reply: { body: "Sure?", ask: true, requestId: "reply-ask" } }))
    .rejects.toMatchObject({ data: { code: "INVALID_INPUT" } });
});

test("another staff member can be named by an unambiguous prefix", async () => {
  const { t, staff, owned } = await fixture();
  await t.mutation(fixtures.staff, { email: "nok@fixture.test", name: "Nok Support", role: "staff" });
  const [row] = await t.mutation(api.agent.change, { token: staff, refs: [owned[0]], assignee: "nok" });
  expect(row.assignee).toBe("Nok Support");
});

test("a blank assignee, such as an unset shell variable, is not the only person on the team", async () => {
  const { t, staff, owned } = await fixture();
  const { staff: me } = await t.query(api.agent.overview, { token: staff });
  await t.run(async ctx => {
    for (const person of await ctx.db.query("staff").collect()) if (person.name !== me.name) await ctx.db.delete(person._id);
  });
  for (const assignee of ["", " "]) {
    await expect(t.mutation(api.agent.change, { token: staff, refs: [owned[0]], assignee })).rejects.toMatchObject({ data: { code: "ASSIGNEE_NOT_FOUND" } });
  }
});

test("read always says whether a Ticket is restricted, also for one nobody classified", async () => {
  const { t, staff, owned, stored, refOf } = await fixture();
  const [marked, open, unclassified] = owned;
  const idOf = async (ref: string) => (await stored()).tickets.find(row => refOf(row) === ref)!._id;
  const [markedId, openId] = [await idOf(marked), await idOf(open)];
  await t.run(async ctx => {
    await ctx.db.patch(markedId, { routingClassification: { restricted: true, reviewed: false } });
    await ctx.db.patch(openId, { routingClassification: { product: "printer", restricted: false, reviewed: true } });
  });
  const rows = await t.query(api.agent.read, { token: staff, refs: [marked, open, unclassified] });
  expect(rows.map(row => !row.missing && row.restricted)).toEqual([true, false, false]);
});

test("agent payloads stay small", async () => {
  const { t, staff, owned } = await fixture();
  const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
  expect(bytes(await t.query(api.agent.find, { token: staff }))).toBeLessThan(6_000);
  expect(bytes(await t.query(api.agent.overview, { token: staff }))).toBeLessThan(1_000);
  expect(bytes(await t.query(api.agent.read, { token: staff, refs: [owned[0]] }))).toBeLessThan(1_000);
});
