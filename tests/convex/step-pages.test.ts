// Pages only staff can open, linked from a step of a big Ticket.
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { PAGE_WRITE_WINDOW_MS, VIEW_TTL_MS } from "../../convex/domain/pages";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { PAGE_LIMITS, pageFormData } from "../../shared/ticket-pages";
import { parsePlanFile } from "../../shared/ticket-steps";
import { identityTest } from "./identity-harness";
import { modules } from "./modules";
import { askPageView, installPageWorker, pageKey, pageWorker, passOf, WORKER } from "./page-worker-fixture";

const SITE = "http://127.0.0.1:3213";
const APP = "http://127.0.0.1:5173";
beforeEach(() => {
  vi.stubEnv("LOCAL_FIXTURES_ENABLED", "true");
  vi.stubEnv("CONVEX_CLOUD_URL", "http://127.0.0.1:3212");
  vi.stubEnv("CONVEX_SITE_URL", SITE);
  vi.stubEnv("TICKET_APP_ORIGINS", APP);
  vi.stubEnv("MEDIA_CLEANUP_ENABLED", "false");
  installPageWorker();
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers(); });

const HTML = '<!doctype html><link rel="stylesheet" href="a.css"><h1 id="total">Total</h1><p id="tax">Tax</p>';

async function fixture() {
  const t = identityTest(modules);
  const seed = await t.mutation(internal.seed.install, {});
  const [staff, alice] = seed.sessions;
  const id = seed.tickets[1];
  const doc = (await t.run(ctx => ctx.db.get(id)))!;
  const ticket = formatTicketNumber(doc.ticketNumber, doc.projectKey);
  await t.mutation(api.steps.savePlan, { token: staff, ticket, ...parsePlanFile({ screens: { parts: ["Receipt", "Refund"] } }) });
  await t.mutation(api.steps.approve, { token: staff, id, revision: (await t.query(api.steps.forTicket, { token: staff, id }))!.revision });
  const publish = async (html = HTML, { key = html, audience = "staff" as string | null, token = staff } = {}) => {
    const response = await t.raw.withIdentity({ subject: token }).fetch(`/v1/tickets/${ticket}/pages`, { method: "POST",
      body: pageFormData("receipt.html", [{ path: "receipt.html", blob: new Blob([html]) }, { path: "a.css", blob: new Blob(["h1{color:red}"]) }]),
      headers: { Authorization: `Bearer ${token}`, "Idempotency-Key": key, "X-Ticket-Image-Policy": "v1", ...(audience ? { "X-Ticket-Page-Audience": audience } : {}) } });
    return { status: response.status, ...await response.json() as { pageId: Id<"ticketPages">; url?: string; code?: string } };
  };
  const link = (target: string, pageId: Id<"ticketPages">, more: object = {}) => t.mutation(api.steps.update, { token: staff, ticket, updates: [{ target, state: "check" }], links: [{ kind: "page", pageId, path: "receipt.html", spot: "total", ...more }] });
  const open = (pageId: Id<"ticketPages">, token = staff, path = "receipt.html") => t.mutation(api.pages.openStaffPage, { token, id, pageId, path });
  /** What the Worker is told when somebody uses the address. */
  const ask = async (url: string) => (await askPageView(t, url)).status;
  const row = async (pageId: Id<"ticketPages">) => (await t.run(ctx => ctx.db.get(pageId)))!;
  const state = async (pageId: Id<"ticketPages">) => (await row(pageId)).state;
  return { t, staff, alice, id, ticket, publish, link, open, ask, row, state };
}

test("a step page has no share link and never shows where customers or replies look", async () => {
  const f = await fixture();
  const page = await f.publish();
  expect([page.status, page.url]).toEqual([201, undefined]);
  expect(await f.t.run(ctx => ctx.db.get(page.pageId))).toMatchObject({ audience: "staff", state: "published" });
  expect((await f.t.run(ctx => ctx.db.get(page.pageId)))?.shareKey).toBeUndefined();
  for (const token of [f.alice, f.staff]) expect(await f.t.query(api.pages.listTicketPages, { token, id: f.id })).toEqual([]);
  await expect(f.t.mutation(api.conversations.send, { token: f.staff, id: f.id, body: "Look", requestId: "r", expectedVersion: 0, requestReply: false, link: { kind: "page", pageId: page.pageId } })).rejects.toThrow("PAGE_UNAVAILABLE");
  await expect(f.t.mutation(api.pages.revokeTicketPage, { token: f.alice, pageId: page.pageId })).rejects.toThrow("PAGE_UNAVAILABLE");
  await expect(f.open(page.pageId, f.alice)).rejects.toThrow("STAFF_ONLY");
  expect((await f.publish(HTML, { key: "bad", audience: "everyone" })).code).toBe("INVALID_INPUT");
  // The same key cannot turn a staff page into a shared one.
  expect((await f.publish(HTML, { audience: null })).code).toBe("PAGE_REQUEST_CONFLICT");
});

test("staff open a step page inside the app for an hour; shared pages still refuse every frame", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const f = await fixture();
  const { pageId } = await f.publish();
  await f.link("receipt.test", pageId);
  expect(await f.t.query(api.steps.links, { token: f.staff, id: f.id, part: "receipt", step: "test" })).toMatchObject([{ kind: "page", pageId, path: "receipt.html", spot: "total" }]);
  const url = (await f.open(pageId))!;
  expect(url).toMatch(new RegExp(`^${WORKER}/p/[A-Za-z0-9_-]{43}\\.[\\w-]+\\.[\\w-]+/receipt\\.html$`));
  // The pass is believed for a minute without a question; it names the folder, an agent's page and the app as the only frame.
  const { folder } = await f.row(pageId), pass = (await passOf(url))!;
  expect(pass).toEqual({ folder, drawn: false, frames: [APP], until: Math.floor(Date.now() / 1000) + 60 });
  expect(pageWorker.names(folder)).toEqual(["a.css", "receipt.html"]);
  expect(pageWorker.text(`${folder}/receipt.html`)).toBe(HTML);
  const view = await askPageView(f.t, url);
  expect([view.status, await view.json()]).toEqual([200, { folder, entry: "receipt.html", drawn: false, frames: [APP] }]);

  // A shared page may be framed by nobody, and never opens this way.
  const shared = await f.publish(HTML, { key: "shared", audience: null });
  expect(await (await askPageView(f.t, shared.url!)).json()).toEqual({ folder: (await f.row(shared.pageId)).folder, entry: "receipt.html", drawn: false, frames: [] });
  expect(await f.open(shared.pageId)).toBeNull();
  expect(await f.open(pageId, f.staff, "other.html")).toBeNull();

  // Opening again soon reuses the address; later there is a new one, and the old one ends.
  expect(pageKey((await f.open(pageId))!)).toBe(pageKey(url));
  vi.setSystemTime(Date.now() + VIEW_TTL_MS / 2 + 1);
  const next = (await f.open(pageId))!;
  expect(pageKey(next)).not.toBe(pageKey(url));
  expect(await f.ask(url)).toBe(200);
  vi.setSystemTime(Date.now() + VIEW_TTL_MS / 2);
  expect(await f.ask(url)).toBe(404);
  expect(await f.ask(next)).toBe(200);
  await f.open(pageId);
  expect(await f.t.run(ctx => ctx.db.query("ticketPageViews").collect())).toHaveLength(2);
  // Somebody who left staff loses the page at once.
  await f.t.run(async ctx => { const [view] = await ctx.db.query("ticketPageViews").collect(); await ctx.db.patch(view.staffId!, { status: "disabled" }); });
  expect(await f.ask(next)).toBe(404);
});

test("a page leaves with the last step that shows it and may come back", async () => {
  const f = await fixture();
  const first = await f.publish();
  await f.link("receipt.test", first.pageId);
  await f.link("refund.test", first.pageId, { spot: "tax" });
  const second = await f.publish(HTML + "<p>new</p>");
  await f.link("receipt.test", second.pageId);
  expect(await f.state(first.pageId)).toBe("published");
  await f.link("refund.test", second.pageId);
  expect(await f.state(first.pageId)).toBe("revoked");
  expect(await f.open(first.pageId)).toBeNull();
  const again = await f.publish();
  expect([again.status, again.pageId]).toEqual([201, first.pageId]);
  await f.link("refund.test", first.pageId);
  expect(await f.open(first.pageId)).toContain("/receipt.html");
  // Only a staff page of this Ticket, and a real file in it, can be linked.
  const shared = await f.publish(HTML, { key: "shared", audience: null });
  await expect(f.link("receipt.test", shared.pageId)).rejects.toThrow("STEP_PAGE_INVALID");
  await expect(f.link("receipt.test", second.pageId, { path: "a.css" })).rejects.toThrow("STEP_PAGE_INVALID");
  await expect(f.link("receipt.test", second.pageId, { spot: '"><script>' })).rejects.toThrow("STEP_PAGE_INVALID");
});

test("a retired page whose files were removed is sent again from the start", async () => {
  vi.useFakeTimers();
  const f = await fixture();
  const first = await f.publish();
  await f.link("receipt.test", first.pageId);
  const second = await f.publish(HTML + "<p>new</p>");
  await f.link("receipt.test", second.pageId);
  const { folder } = await f.row(first.pageId);
  const sweep = async () => { await f.t.mutation(internal.pages.reclaim, {}); await f.t.raw.finishAllScheduledFunctions(vi.runAllTimers); };
  vi.stubEnv("MEDIA_CLEANUP_ENABLED", "true");
  vi.setSystemTime(Date.now() + PAGE_WRITE_WINDOW_MS + 1);
  // While the old files are being removed, nothing may be sent to their folder.
  await f.t.mutation(internal.pages.reclaim, {});
  expect(await f.publish()).toMatchObject({ status: 409, code: "PAGE_UPLOAD_BUSY" });
  await f.t.raw.finishAllScheduledFunctions(vi.runAllTimers);
  await sweep();
  expect(pageWorker.names(folder)).toEqual([]);
  expect(await f.row(first.pageId)).toMatchObject({ state: "revoked", files: [] });
  expect(pageWorker.names((await f.row(second.pageId)).folder)).toEqual(["a.css", "receipt.html"]);

  expect(await f.publish()).toMatchObject({ status: 201, pageId: first.pageId });
  expect(pageWorker.names(folder)).toEqual(["a.css", "receipt.html"]);
  await f.link("refund.test", first.pageId);
  expect(await f.open(first.pageId)).toContain("/receipt.html");
});

test("files that went although the answer got lost are sent again", async () => {
  vi.useFakeTimers();
  const f = await fixture();
  const first = await f.publish();
  await f.link("receipt.test", first.pageId);
  await f.link("receipt.test", (await f.publish(HTML + "<p>new</p>")).pageId);
  const { folder } = await f.row(first.pageId);
  vi.stubEnv("MEDIA_CLEANUP_ENABLED", "true");
  vi.setSystemTime(Date.now() + PAGE_WRITE_WINDOW_MS + 1);
  pageWorker.refuse = (_path, method) => {
    if (method !== "DELETE") return undefined;
    for (const name of pageWorker.names(folder)) pageWorker.bucket.delete(`${folder}/${name}`);
    return 500;
  };
  await f.t.mutation(internal.pages.reclaim, {});
  // The removal is not known to be done, so it stays to be done again.
  await expect(f.t.raw.finishAllScheduledFunctions(vi.runAllTimers)).resolves.toBeUndefined();
  pageWorker.working();
  vi.stubEnv("MEDIA_CLEANUP_ENABLED", "false");
  vi.setSystemTime(Date.now() + PAGE_WRITE_WINDOW_MS + 1);
  expect(await f.publish()).toMatchObject({ status: 201, pageId: first.pageId });
  expect(pageWorker.names(folder)).toEqual(["a.css", "receipt.html"]);
});

test("pages nobody linked make room; linked ones never do", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const f = await fixture();
  const linked = await f.publish();
  await f.link("receipt.test", linked.pageId);
  await f.t.run(async ctx => {
    const { _id, _creationTime, ...copy } = (await ctx.db.get(linked.pageId))!;
    for (let index = 1; index < PAGE_LIMITS.maxStaffPagesPerTicket; index++) await ctx.db.insert("ticketPages", { ...copy, requestId: `copy-${index}` });
  });
  expect((await f.publish("<p>new</p>")).code).toBe("PAGE_STEP_LIMIT_REACHED");
  // The shared limit is counted on its own.
  expect((await f.publish(HTML, { key: "shared", audience: null })).status).toBe(201);
  vi.setSystemTime(Date.now() + 16 * 60_000);
  expect((await f.publish("<p>new</p>")).status).toBe(201);
  expect(await f.state(linked.pageId)).toBe("published");
});

test("repeating a command keeps the page it found; a removed part keeps none; a retired page needs room to return", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const f = await fixture();
  const later = () => vi.setSystemTime(Date.now() + 16 * 60_000);
  const first = await f.publish();
  later();
  // Two pages in one command, tried again: the first is found, the second is new.
  expect(await f.publish()).toMatchObject({ status: 200, pageId: first.pageId });
  await f.publish("<p>second</p>");
  await f.link("receipt.test", first.pageId);
  expect(await f.state(first.pageId)).toBe("published");

  await f.t.mutation(api.steps.edit, { token: f.staff, id: f.id, edit: { kind: "remove", part: "receipt" } });
  later();
  await f.publish("<p>third</p>");
  expect(await f.state(first.pageId)).toBe("revoked");

  await f.t.run(async ctx => {
    const { _id, _creationTime, ...copy } = (await ctx.db.query("ticketPages").withIndex("by_ticket_kind", q => q.eq("ticketId", f.id).eq("state", "published").eq("template", undefined).eq("audience", "staff")).first())!;
    for (let index = 0; index < PAGE_LIMITS.maxStaffPagesPerTicket; index++) await ctx.db.insert("ticketPages", { ...copy, requestId: `copy-${index}`, updatedAt: Date.now() });
  });
  expect((await f.publish()).code).toBe("PAGE_STEP_LIMIT_REACHED");
});
