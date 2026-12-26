// Template pages: drawn on the server from one content file, kept behind the page
// Worker, and opened inside the app. Here a stand-in for the Worker checks every
// signature; tests/page_worker.test.ts runs the real one.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { PAGE_WRITE_WINDOW_MS, STAGING_TTL_MS, VIEW_TTL_MS } from "../../convex/domain/pages";
import { pageViewPath, readPass } from "../../shared/page-pass";
import { checkRequest, signRequest } from "../../shared/signing";
import { pageChoices } from "../../shared/page-questions";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { PAGE_LIMITS, PAGE_SOURCE, pageFormData, sha256Hex, templateFormData } from "../../shared/ticket-pages";
import { identityTest } from "./identity-harness";
import { modules } from "./modules";

const APP = "http://127.0.0.1:5173", WORKER = "http://127.0.0.1:8788", SECRET = "test-only-page-files-secret-0123456789";
/** What the page Worker holds. `refuse` answers the next requests with a status, as a broken Worker would. */
const bucket = new Map<string, { bytes: Uint8Array; type: string }>();
let refuse: (path: string) => number | undefined = () => undefined;
let puts: string[] = [];

beforeEach(() => {
  bucket.clear(); puts = []; refuse = () => undefined;
  for (const [name, value] of Object.entries({ LOCAL_FIXTURES_ENABLED: "true", CONVEX_CLOUD_URL: "http://127.0.0.1:3212", CONVEX_SITE_URL: "http://127.0.0.1:3213",
    TICKET_APP_ORIGINS: APP, MEDIA_CLEANUP_ENABLED: "false", PAGE_FILES_URL: WORKER, PAGE_FILES_SECRET: SECRET })) vi.stubEnv(name, value);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const request = new Request(url, init), { pathname } = new URL(url);
    if (!url.startsWith(`${WORKER}/files/pages/`)) throw new Error(`unexpected request: ${url}`);
    const signed = await checkRequest(SECRET, request);
    const body = new Uint8Array(await request.arrayBuffer());
    if (!signed || await sha256Hex(body) !== signed.sha256) return new Response(null, { status: 403 });
    const status = refuse(pathname);
    if (status) return new Response(null, { status });
    const name = pathname.slice("/files/".length);
    if (request.method === "PUT") { puts.push(name); bucket.set(name, { bytes: body, type: request.headers.get("content-type")! }); return new Response(null, { status: 201 }); }
    for (const path of JSON.parse(new TextDecoder().decode(body)) as string[]) bucket.delete(`${name}/${path}`);
    return new Response(null, { status: 204 });
  });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers(); });

const folder = new URL("../../scripts/ticket/examples/result/", import.meta.url);
const example = JSON.parse(readFileSync(new URL("result.json", folder), "utf8")) as { title: unknown; parts: Array<{ sections: Array<{ items: Array<{ moves: Array<{ act: string }> }> }> }> };
const NAMES = ["settings.avif", "pay.avif", "slip.avif", "before.avif"];
const pictures = NAMES.map(path => ({ path, blob: new Blob([readFileSync(new URL(path, folder))]) }));
const content = (change: (page: typeof example) => void = () => undefined) => { const page = structuredClone(example); change(page); return JSON.stringify(page); };

async function fixture() {
  const t = identityTest(modules);
  const seed = await t.mutation(internal.seed.install, {});
  const [staff, alice, bob] = seed.sessions, id = seed.tickets[1];
  const row = (await t.run(ctx => ctx.db.get(id)))!, ticket = formatTicketNumber(row.ticketNumber, row.projectKey);
  const send = async (body: FormData, key: string, headers: Record<string, string> = {}, token = staff) => {
    const response = await t.raw.withIdentity({ subject: token }).fetch(`/v1/tickets/${ticket}/pages`, { method: "POST", body,
      headers: { Authorization: `Bearer ${token}`, "Idempotency-Key": key, ...headers } });
    return { status: response.status, ...await response.json() as { pageId: Id<"ticketPages">; url?: string; code?: string; problems?: string[]; created?: boolean; retryable?: boolean } };
  };
  const publish = (source = content(), key = "page", files = pictures) => send(templateFormData(source, files), key);
  const open = (pageId: Id<"ticketPages">, token = staff) => t.mutation(api.pages.openPage, { token, id, pageId });
  /** The Worker's own question about an address. */
  const ask = async (url: string, secret = SECRET) => {
    const { key } = (await readPass(SECRET, new URL(url).pathname.split("/")[2]))!, path = pageViewPath(key);
    return await t.raw.fetch(path, { headers: await signRequest(secret, { method: "GET", path }) });
  };
  const page = (pageId: Id<"ticketPages">) => t.run(ctx => ctx.db.get(pageId));
  const list = (token: string) => t.query(api.pages.listTicketPages, { token, id });
  return { t, staff, alice, bob, id, other: seed.tickets[0], ticket, send, publish, open, ask, page, list };
}

test("a Result is drawn, stored behind the Worker, and only staff see and open it", async () => {
  const f = await fixture();
  const page = await f.publish();
  expect(page).toMatchObject({ status: 201, created: true, ticket: f.ticket, template: "result", title: "Deposits when booking", audience: "staff", fileCount: 5 });
  expect(page.url).toBeUndefined();
  expect((page as { appUrl?: string }).appUrl).toBe(`${APP}/staff?project=${f.ticket.split("-")[0]}&ticket=${f.id}&page=${page.pageId}`);

  const row = (await f.page(page.pageId))!;
  expect(row).toMatchObject({ state: "published", audience: "staff", template: "result", folder: expect.stringMatching(new RegExp(`^pages/${page.pageId}/[0-9a-f]{16}$`)) });
  expect(row.shareKey).toBeUndefined();
  const names = [...bucket.keys()].map(name => name.slice(row.folder!.length + 1)).sort();
  expect(names.filter(name => name !== "index.html")).toEqual(names.filter(name => /^[0-9a-f]{16}\.avif$/.test(name)));
  expect(names).toHaveLength(5);
  const html = new TextDecoder().decode(bucket.get(`${row.folder}/index.html`)!.bytes);
  expect(bucket.get(`${row.folder}/index.html`)!.type).toBe("text/html; charset=utf-8");
  expect(html).toContain("<h1>Deposits when booking</h1>");
  for (const name of names) if (name !== "index.html" && !html.includes(name)) expect(html).toContain("data:image/avif;base64,");

  // What it was made from stays in Convex and never goes to Cloudflare or to a reader.
  const source = row.files.filter(file => file.storageId);
  expect(source.map(file => file.path)).toEqual([PAGE_SOURCE]);
  expect([...bucket.keys()].some(name => name.includes(".source"))).toBe(false);
  const kept = await f.t.run(async ctx => await (await ctx.storage.get(source[0].storageId!))!.text());
  expect(JSON.parse(kept)).toMatchObject({ content: content(), pictures: Object.fromEntries(NAMES.map(name => [name, expect.stringMatching(/^[0-9a-f]{16}\.avif$/)])) });

  expect(await f.list(f.staff)).toMatchObject([{ _id: page.pageId, template: "result", title: "Deposits when booking", audience: "staff" }]);
  expect(await f.list(f.alice)).toEqual([]);
  expect((await f.t.query(internal.pages.resolve, { shareKey: "x".repeat(43), path: PAGE_SOURCE }))).toBeNull();

  const opened = (await f.open(page.pageId))!;
  expect(opened).toMatchObject({ title: "Deposits when booking", template: "result" });
  const pass = await readPass(SECRET, new URL(opened.url).pathname.split("/")[2]);
  expect(pass).toMatchObject({ pass: { folder: row.folder, frames: [APP] } });
  expect(opened.url).toMatch(/\/index\.html$/);
  const view = await f.ask(opened.url);
  expect([view.status, await view.json()]).toEqual([200, { folder: row.folder, frames: [APP] }]);
  // The same key at Convex's own address gives nothing: neither the page nor its source.
  for (const path of ["index.html", "", ".source/page.json", "%2Esource/page.json"]) expect((await f.t.raw.fetch(`/p/${pass!.key}/${path}`)).status, path).toBe(404);

  for (const token of [f.alice, f.bob]) expect(await f.open(page.pageId, token)).toBeNull();
  expect(await f.t.run(async ctx => (await ctx.db.query("ticketPageViews").collect()).filter(item => item.customerId))).toEqual([]);
  await expect(f.t.raw.mutation(api.pages.openPage, { id: f.id, pageId: page.pageId })).rejects.toThrow();
  await expect(f.t.mutation(api.pages.revokeTicketPage, { token: f.alice, pageId: page.pageId })).rejects.toThrow("PAGE_UNAVAILABLE");
  await expect(f.t.mutation(api.conversations.send, { token: f.staff, id: f.id, body: "Look", requestId: "r", expectedVersion: 0, requestReply: false, link: { kind: "page", pageId: page.pageId } })).rejects.toThrow("PAGE_UNAVAILABLE");
});

test("the Worker's question needs its signature, and the answer follows the page and the person", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const f = await fixture();
  const { pageId } = await f.publish();
  const { url } = (await f.open(pageId))!, key = (await readPass(SECRET, new URL(url).pathname.split("/")[2]))!.key;
  expect((await f.t.raw.fetch(pageViewPath(key))).status).toBe(403);
  expect((await f.ask(url, "another-secret-of-the-right-length-0123")).status).toBe(403);
  for (const wrong of ["y".repeat(43), "short"]) {
    const path = pageViewPath(wrong);
    expect((await f.t.raw.fetch(path, { headers: await signRequest(SECRET, { method: "GET", path }) })).status).toBe(404);
  }

  // Open for two hours: the app asks again, the address stays the same and gets a new hour.
  for (let minutes = 0; minutes < 120; minutes += 20) {
    vi.setSystemTime(Date.now() + 20 * 60_000);
    expect((await readPass(SECRET, new URL((await f.open(pageId))!.url).pathname.split("/")[2]))!.key).toBe(key);
  }
  expect((await f.ask(url)).status).toBe(200);
  expect(await f.t.run(ctx => ctx.db.query("ticketPageViews").collect())).toHaveLength(1);
  vi.setSystemTime(Date.now() + VIEW_TTL_MS + 1);
  expect((await f.ask(url)).status).toBe(404);
  const next = (await f.open(pageId))!.url;
  expect((await f.ask(next)).status).toBe(200);
  expect((await f.ask(url)).status).toBe(404);

  await f.t.run(async ctx => { const [view] = await ctx.db.query("ticketPageViews").collect(); await ctx.db.patch(view.staffId!, { status: "disabled" }); });
  expect((await f.ask(next)).status).toBe(404);
  await f.t.run(async ctx => { const [view] = await ctx.db.query("ticketPageViews").collect(); await ctx.db.patch(view.staffId!, { status: "active" }); });
  expect((await f.ask(next)).status).toBe(200);
  await f.t.mutation(api.pages.revokeTicketPage, { token: f.staff, pageId });
  expect((await f.ask(next)).status).toBe(404);
  expect(await f.open(pageId)).toBeNull();
  expect(await f.list(f.staff)).toEqual([]);
  // Removing is final: the same command cannot bring the page back.
  expect(await f.publish()).toMatchObject({ status: 409, code: "PAGE_REVOKED" });
});

test("a retry returns the same page; other content or another drawing needs a new key", async () => {
  const f = await fixture();
  const first = await f.publish(), sent = puts.length;
  expect(await f.publish()).toMatchObject({ status: 200, created: false, pageId: first.pageId, title: "Deposits when booking" });
  expect(puts).toHaveLength(sent);
  expect(await f.publish(content(page => { page.title = "Another title"; }))).toMatchObject({ status: 409, code: "PAGE_REQUEST_CONFLICT" });
  expect(await f.publish(content(), "page", [pictures[1], ...pictures.slice(1)].map((file, index) => ({ ...file, path: NAMES[index] })))).toMatchObject({ code: "PAGE_REQUEST_CONFLICT" });
  // The order in which the files arrive changes nothing.
  expect(await f.publish(content(), "page", [...pictures].reverse())).toMatchObject({ status: 200, pageId: first.pageId });
  const second = await f.publish(content(), "second");
  expect([second.status, second.pageId === first.pageId]).toEqual([201, false]);
  expect((await f.page(second.pageId))!.folder).not.toBe((await f.page(first.pageId))!.folder);
});

test("a publish that stops halfway sends only what is missing the next time", async () => {
  const f = await fixture();
  // One picture never arrives: the Worker answers 503 to every try.
  let failing = "";
  refuse = path => { if (!failing && path.endsWith(".avif")) failing = path; return path === failing ? 503 : undefined; };
  expect(await f.publish()).toMatchObject({ status: 503, code: "PAGE_PUBLISH_UNKNOWN", retryable: true });
  const row = (await f.t.run(ctx => ctx.db.query("ticketPages").first()))!;
  expect(row.state).toBe("staging");
  expect(row.files.length).toBeGreaterThan(0);
  expect(await f.list(f.staff)).toEqual([]);
  expect(await f.open(row._id)).toBeNull();

  refuse = () => undefined;
  const before = new Set(puts); puts = [];
  expect(await f.publish()).toMatchObject({ status: 201, pageId: row._id });
  expect(puts.length).toBeGreaterThan(0);
  expect(puts.some(name => before.has(name) && row.files.some(file => name.endsWith(file.path)))).toBe(false);
  expect((await f.page(row._id))!.files).toHaveLength(6);

  // A short hiccup needs no second command.
  let hiccups = 2;
  refuse = path => path.endsWith("index.html") && hiccups-- > 0 ? 500 : undefined;
  expect((await f.publish(content(), "hiccup")).status).toBe(201);
}, 20_000);

test("mistakes come back together with their places, and nothing is reserved or stored", async () => {
  const f = await fixture();
  const wrong = await f.publish(content(page => { page.parts[0].sections[0].items[0].moves[0].act = "swich"; page.title = "x".repeat(90); }));
  expect(wrong).toMatchObject({ status: 400, code: "PAGE_CONTENT_INVALID" });
  expect(wrong.problems).toEqual(expect.arrayContaining([expect.stringContaining('parts[0].sections[0].items[0].moves[0].act: "swich"'), expect.stringContaining("title:")]));
  expect((await f.publish("{", "json")).problems).toEqual([expect.stringContaining("is not valid JSON")]);
  expect((await f.publish(content(), "missing", pictures.slice(1))).problems?.join()).toContain("settings.avif");
  const broken = await f.publish(content(), "broken", pictures.map(file => file.path === "pay.avif" ? { path: file.path, blob: new Blob(["not a picture"]) } : file));
  expect(broken).toMatchObject({ code: "PAGE_CONTENT_INVALID", problems: ["pay.avif: could not be read as a picture"] });

  const both = templateFormData(content(), pictures); both.set("entry", "index.html");
  const html = templateFormData(content(), [{ path: "x.html", blob: new Blob(["<p>x</p>"]) }]);
  const outside = templateFormData(content(), [{ path: "../x.avif", blob: new Blob(["x"]) }]);
  expect(await Promise.all([both, html, outside].map(async (form, index) => (await f.send(form, `form-${index}`)).code))).toEqual(["PAGE_FORM_INVALID", "PAGE_FILE_TYPE_UNSUPPORTED", "PAGE_PATH_INVALID"]);
  expect((await f.send(templateFormData(content(), pictures), "alice", {}, f.alice)).code).toBe("TICKET_UNAVAILABLE");
  vi.stubEnv("PAGE_FILES_URL", "");
  expect(await f.publish(content(), "no-host")).toMatchObject({ status: 500, code: "PAGE_HOST_NOT_CONFIGURED" });
  expect(await f.t.run(ctx => ctx.db.query("ticketPages").collect())).toEqual([]);
  expect(bucket.size).toBe(0);
});

test("a Plan keeps its one design file with it, and tells only staff that it shows a price", async () => {
  const f = await fixture(), read = (name: string) => readFileSync(new URL(`../fixtures/page-plans/${name}`, import.meta.url), "utf8");
  const source = read("booking.json"), code = read("booking.html"), picture = pictures[1].blob;
  const names = ["n-1.png", "n-2.png", "n-3.png", "n-cover.png"].map(path => ({ path, blob: picture })), design = { path: "booking.html", blob: new Blob([code]) };
  const page = await f.publish(source, "plan", [...names, design]) as Awaited<ReturnType<typeof f.publish>> & { priced?: true };
  expect(page).toMatchObject({ status: 201, template: "plan", audience: "staff", priced: true });

  const row = (await f.page(page.pageId))!;
  // The design is a part of the page, never a file somebody could open by itself.
  expect([...bucket.keys()].filter(name => name.endsWith(".html"))).toEqual([`${row.folder}/index.html`]);
  const html = new TextDecoder().decode(bucket.get(`${row.folder}/index.html`)!.bytes);
  expect(html).toContain("setAttribute(\"sandbox\",\"allow-scripts\")");
  expect(html).not.toContain("data:image/avif");
  const kept = await f.t.run(async ctx => await (await ctx.storage.get(row.files.find(file => file.path === PAGE_SOURCE)!.storageId!))!.text());
  expect(JSON.parse(kept)).toMatchObject({ content: source, designs: { "booking.html": code } });

  await f.t.mutation(api.pages.sharePage, { token: f.staff, id: f.id, pageId: page.pageId, audience: "customer", requestId: "share" });
  expect(await f.list(f.staff)).toMatchObject([{ template: "plan", priced: true }]);
  const theirs = (await f.list(f.alice)) as Array<Record<string, unknown>>;
  expect(theirs).toHaveLength(1);
  expect(theirs[0]).not.toHaveProperty("priced");

  const refused = async (key: string, files: typeof names, text = source) => (await f.publish(text, key, files)).code;
  expect(await refused("two", [...names, design, { path: "other.html", blob: new Blob([code]) }])).toBe("PAGE_FILE_TYPE_UNSUPPORTED");
  expect(await refused("large", [...names, { path: "booking.html", blob: new Blob([code, " ".repeat(64 * 1024)]) }])).toBe("PAGE_TOO_LARGE");
  expect(await refused("script", [...names, design, { path: "more.js", blob: new Blob(["1"]) }])).toBe("PAGE_FILE_TYPE_UNSUPPORTED");
  const missing = await f.publish(source, "missing", names);
  expect(missing).toMatchObject({ code: "PAGE_CONTENT_INVALID", problems: expect.arrayContaining([expect.stringContaining('"booking.html" is not next to the JSON file')]) });
  // A changed design is another page, so the same key does not return the old one.
  expect((await f.publish(source, "plan", [...names, { path: "booking.html", blob: new Blob([code, "\n"]) }])).code).toBe("PAGE_REQUEST_CONFLICT");
});

test("template pages, pages of steps and HTML pages are counted apart, and no sweep retires a template page", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const f = await fixture();
  const page = await f.publish();
  const html = (key: string, audience?: string) => f.send(pageFormData("a.html", [{ path: "a.html", blob: new Blob([`<p>${key}</p>`]) }]), key, { "X-Ticket-Image-Policy": "v1", ...(audience ? { "X-Ticket-Page-Audience": audience } : {}) });
  const step = await html("step", "staff"), link = await html("link");
  const copies = async (pageId: Id<"ticketPages">, count: number, change: object = {}) => f.t.run(async ctx => {
    const { _id, _creationTime, ...copy } = (await ctx.db.get(pageId))!;
    for (let index = 0; index < count; index++) await ctx.db.insert("ticketPages", { ...copy, requestId: `${pageId}-${index}`, updatedAt: Date.now(), ...(copy.shareKey ? { shareKey: `${copy.shareKey.slice(3)}${String(index).padStart(3, "0")}` } : {}), ...change });
  });
  await copies(step.pageId, PAGE_LIMITS.maxStaffPagesPerTicket - 1);
  await copies(link.pageId, PAGE_LIMITS.maxPagesPerTicket - 1);
  // A page the customer may open counts too: the limit is one for all of them.
  await copies(page.pageId, PAGE_LIMITS.maxTemplatePagesPerTicket - 2, { audience: "customer" });
  expect((await f.publish(content(), "last")).status).toBe(201);
  expect(await f.publish(content(), "one more")).toMatchObject({ status: 409, code: "PAGE_TEMPLATE_LIMIT_REACHED" });
  expect((await html("step more", "staff")).code).toBe("PAGE_STEP_LIMIT_REACHED");
  expect((await html("link more")).code).toBe("PAGE_LIMIT_REACHED");
  expect(await f.list(f.staff)).toHaveLength(PAGE_LIMITS.maxPagesPerTicket + PAGE_LIMITS.maxTemplatePagesPerTicket);
  const customer = await f.list(f.alice);
  expect(customer.some(row => row.audience === "staff")).toBe(false);
  expect(JSON.stringify(customer)).not.toContain("/staff?");

  // Old pages of steps that nobody linked make room. Template pages stay.
  vi.setSystemTime(Date.now() + STAGING_TTL_MS + 1);
  expect((await html("step later", "staff")).status).toBe(201);
  expect((await f.page(page.pageId))!.state).toBe("published");
  // An HTML page still opens from Convex, as before.
  expect(await (await f.t.raw.fetch(new URL(link.url!).pathname)).text()).toBe("<p>link</p>");
  await expect(f.t.mutation(api.pages.openStaffPage, { token: f.staff, id: f.id, pageId: page.pageId, path: "index.html" })).resolves.toBeNull();
  expect(await f.open(step.pageId)).toBeNull();
}, 20_000);

test("files are removed at Cloudflare and in Convex, only behind the cleanup switch and never under a running publish", async () => {
  vi.useFakeTimers();
  const f = await fixture();
  const page = await f.publish(), other = await f.publish(content(), "other");
  const mine = () => [...bucket.keys()].filter(name => name.startsWith(`pages/${page.pageId}/`)).length;
  await f.t.mutation(api.pages.revokeTicketPage, { token: f.staff, pageId: page.pageId });
  const sweep = async () => { await f.t.mutation(internal.pages.reclaim, {}); await f.t.raw.finishAllScheduledFunctions(vi.runAllTimers); };
  vi.setSystemTime(Date.now() + 2 * PAGE_WRITE_WINDOW_MS);
  await sweep();
  expect(mine()).toBe(5);

  vi.stubEnv("MEDIA_CLEANUP_ENABLED", "true");
  // The Worker is down: the page keeps its record, and the next sweep tries again.
  refuse = () => 422;
  await sweep();
  expect([mine(), (await f.page(page.pageId))!.files.length]).toEqual([5, 6]);
  refuse = () => undefined;
  await sweep();
  expect(mine()).toBe(5);
  vi.setSystemTime(Date.now() + PAGE_WRITE_WINDOW_MS + 1);
  await sweep();
  expect(mine()).toBe(0);
  expect(await f.page(page.pageId)).toMatchObject({ state: "revoked", files: [] });
  expect((await f.page(page.pageId))!.reclaimAfter).toBeUndefined();
  // The page beside it keeps everything.
  expect([...bucket.keys()].filter(name => name.startsWith(`pages/${other.pageId}/`))).toHaveLength(5);
  expect((await f.page(other.pageId))!.files).toHaveLength(6);

  // An upload that was given up waits until it cannot be running any more, and may be sent again before that.
  refuse = path => path.endsWith("index.html") ? 422 : undefined;
  expect((await f.publish(content(), "stopped")).code).toBe("PAGE_PUBLISH_UNKNOWN");
  const stopped = (await f.t.run(ctx => ctx.db.query("ticketPages").order("desc").first()))!;
  vi.setSystemTime(Date.now() + STAGING_TTL_MS + 1);
  await f.t.mutation(internal.pages.expireStaging, {});
  await sweep();
  expect([...bucket.keys()].filter(name => name.startsWith(stopped.folder!)).length).toBeGreaterThan(0);
  refuse = () => undefined;
  expect(await f.publish(content(), "stopped")).toMatchObject({ status: 201, pageId: stopped._id });
  vi.setSystemTime(Date.now() + 3 * PAGE_WRITE_WINDOW_MS);
  await sweep();
  expect([...bucket.keys()].filter(name => name.startsWith(stopped.folder!))).toHaveLength(5);
}, 30_000);

test("sharing tells the customer once, opens the page for them alone, and taking back closes it", async () => {
  const f = await fixture();
  const { pageId } = await f.publish();
  const share = (audience: "staff" | "customer" | "link", requestId: string = audience, extra: { message?: string; silent?: boolean } = {}, token = f.staff) =>
    f.t.mutation(api.pages.sharePage, { token, id: f.id, pageId, audience, requestId, ...extra });
  const thread = async (token: string) => (await f.t.query(api.conversations.page, { token, id: f.id, paginationOpts: { numItems: 30, cursor: null } })).page;
  const alerts = () => f.t.run(async ctx => (await ctx.db.query("customerInbox").withIndex("by_ticket", q => q.eq("ticketId", f.id)).collect()).filter(item => item.kind === "reply").length);

  // Nobody but staff before Share, and nobody but staff can share.
  expect(await f.open(pageId, f.alice)).toBeNull();
  await expect(share("customer", "no", {}, f.alice)).rejects.toThrow();
  const before = (await f.t.run(ctx => ctx.db.get(f.id)))!;
  expect(await share("customer", "go", { message: "  Here it is " })).toMatchObject({ changed: true, told: true,
    page: { audience: "customer", customerUrl: `${APP}/customer?project=${f.ticket.split("-")[0]}&ticket=${f.id}&page=${pageId}&openExternalBrowser=1` } });
  // A repeated call is a retry: nothing is sent or changed again, also with another key.
  expect(await share("customer", "go", { message: "Here it is" })).toMatchObject({ changed: false, told: false });
  await expect(share("customer", "go", { message: "Other words" })).rejects.toThrow("REQUEST_ID_CONFLICT");
  expect(await share("customer", "again")).toMatchObject({ changed: false, told: false });
  const [message, ...older] = await thread(f.alice);
  expect(message).toMatchObject({ role: "staff", body: "Here it is", requestReply: false, link: { kind: "page", pageId, title: "Deposits when booking", template: "result" } });
  const { preview } = message.link as { preview: string };
  expect(preview).toMatch(/^data:image\/webp;base64,/);
  expect(preview.length).toBeLessThan(6_000);
  expect(older.filter(item => item.link)).toEqual([]);
  expect(await alerts()).toBe(1);
  const after = (await f.t.run(ctx => ctx.db.get(f.id)))!;
  expect(after).toMatchObject({ status: before.status, version: before.version, latestReply: { role: "staff", awaitingCustomer: false, hasLink: true } });

  // The Ticket's own customer opens it. Another customer gets nothing.
  const opened = (await f.open(pageId, f.alice))!;
  expect((await f.ask(opened.url)).status).toBe(200);
  expect(await f.t.query(api.pages.newestPage, { token: f.alice, id: f.id })).toEqual({ pageId, template: "result", title: "Deposits when booking" });
  expect((await f.list(f.alice)).map(row => [row._id, row.audience, "appUrl" in row, "customerUrl" in row])).toEqual([[pageId, "customer", false, false]]);
  expect(await f.open(pageId, f.bob)).toBeNull();
  expect(await f.t.query(api.pages.newestPage, { token: f.bob, id: f.id })).toBeNull();
  expect(await f.list(f.bob)).toEqual([]);
  // Staff and the customer have an address each.
  const staffView = (await f.open(pageId))!;
  expect(new URL(staffView.url).pathname.split(".")[0]).not.toBe(new URL(opened.url).pathname.split(".")[0]);
  await expect(f.t.mutation(api.pages.revokeTicketPage, { token: f.alice, pageId })).rejects.toThrow("PAGE_UNAVAILABLE");

  // Taken back: no new address, and the Worker's next question about the open one is a no. Staff keep theirs.
  expect(await share("staff", "back")).toMatchObject({ changed: true, told: false });
  expect(await f.open(pageId, f.alice)).toBeNull();
  expect((await f.ask(opened.url)).status).toBe(404);
  expect((await f.ask(staffView.url)).status).toBe(200);
  expect((await thread(f.alice))[0].link).toEqual({ kind: "page", pageId, title: "" });
  expect((await thread(f.staff))[0].link).toMatchObject({ template: "result" });
  // Undo opens it again without a second message.
  expect(await share("customer", "undo", { silent: true })).toMatchObject({ changed: true, told: false });
  expect((await f.ask(opened.url)).status).toBe(200);
  expect(await alerts()).toBe(1);
  // An old retry of the first share after a take-back does not share again.
  await share("staff", "back 2");
  expect(await share("customer", "go", { message: "Here it is" })).toMatchObject({ changed: false, page: { audience: "staff" } });
});

test("a private address stops when the Ticket changes hands or its customer is turned off", async () => {
  const f = await fixture();
  const { pageId } = await f.publish();
  await f.t.mutation(api.pages.sharePage, { token: f.staff, id: f.id, pageId, audience: "customer", requestId: "go" });
  const { url } = (await f.open(pageId, f.alice))!;
  const owner = (await f.t.run(ctx => ctx.db.get(f.id)))!.ownerCustomerId!;
  const set = (change: object, id: Id<"tickets"> | Id<"customers"> = f.id) => f.t.run(ctx => ctx.db.patch(id as Id<"tickets">, change));
  expect((await f.ask(url)).status).toBe(200);
  const other = (await f.t.run(ctx => ctx.db.query("customers").collect())).find(item => item._id !== owner)!._id;
  await set({ ownerCustomerId: other });
  expect((await f.ask(url)).status).toBe(404);
  await set({ ownerCustomerId: owner });
  expect((await f.ask(url)).status).toBe(200);
  await set({ status: "disabled" }, owner);
  expect((await f.ask(url)).status).toBe(404);
});

test("a page open for two hours keeps its address, and one that is closed ends within the hour", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const f = await fixture();
  const { pageId } = await f.publish();
  await f.t.mutation(api.pages.sharePage, { token: f.staff, id: f.id, pageId, audience: "customer", requestId: "go" });
  const start = Date.now(), { url } = (await f.open(pageId, f.alice))!;
  const key = (address: string) => new URL(address).pathname.split("/")[2].split(".")[0];
  for (let minutes = 20; minutes <= 120; minutes += 20) {
    vi.setSystemTime(start + minutes * 60_000);
    expect(key((await f.open(pageId, f.alice))!.url)).toBe(key(url));
    expect((await f.ask(url)).status).toBe(200);
  }
  vi.setSystemTime(Date.now() + VIEW_TTL_MS + 1);
  expect((await f.ask(url)).status).toBe(404);
});

test("a link opens for anyone until it is changed, and a Ticket that is done can still get a page", async () => {
  const f = await fixture();
  const { pageId } = await f.publish();
  const share = (audience: "staff" | "customer" | "link", requestId: string) => f.t.mutation(api.pages.sharePage, { token: f.staff, id: f.id, pageId, audience, requestId });
  const row = (await f.t.run(ctx => ctx.db.get(f.id)))!;
  await f.t.mutation(api.tickets.updateTicketStatus, { token: f.staff, id: f.id, expectedVersion: row.version, status: "done" });
  const first = await share("link", "link");
  expect(first).toMatchObject({ told: true, page: { url: expect.stringMatching(new RegExp(`^${WORKER}/p/[\\w-]{43}/index\\.html$`)) as string } });
  expect((await f.t.run(ctx => ctx.db.get(f.id)))!.status).toBe("done");
  const askKey = async (url: string) => {
    const path = pageViewPath(new URL(url).pathname.split("/")[2]);
    const response = await f.t.raw.fetch(path, { headers: await signRequest(SECRET, { method: "GET", path }) });
    return [response.status, response.status === 200 ? (await response.json() as { frames: string[] }).frames : undefined];
  };
  // Nobody may frame it, and inside the app it opens with a private address like any other page.
  expect(await askKey(first.page.url!)).toEqual([200, []]);
  expect((await f.open(pageId, f.alice))!.url).not.toContain(new URL(first.page.url!).pathname.split("/")[2]);
  // To the customer only: the link ends at once, and nobody is told twice.
  expect(await share("customer", "customer")).toMatchObject({ changed: true, told: false });
  expect((await askKey(first.page.url!))[0]).toBe(404);
  const second = await share("link", "link 2");
  expect(second.page.url).not.toBe(first.page.url);
  await expect(f.t.mutation(api.pages.sharePage, { token: f.staff, id: f.other, pageId, audience: "staff", requestId: "other" })).rejects.toThrow("PAGE_UNAVAILABLE");
});

/** A Plan with its questions, and what the tests below need to know about them. */
async function planFixture() {
  const f = await fixture(), read = (name: string) => readFileSync(new URL(`../fixtures/page-plans/${name}`, import.meta.url), "utf8");
  const files = [...["n-1.png", "n-2.png", "n-3.png", "n-cover.png"].map(path => ({ path, blob: pictures[1].blob })), { path: "booking.html", blob: new Blob([read("booking.html")]) }];
  const plan = (key = "plan") => f.publish(read("booking.json"), key, files);
  const { pageId } = await plan();
  const share = (audience: "staff" | "customer" | "link", requestId: string, extra: { message?: string; silent?: boolean; withdrawnAt?: number } = {}) =>
    f.t.mutation(api.pages.sharePage, { token: f.staff, id: f.id, pageId, audience, requestId, ...extra });
  const asks = (token = f.staff) => f.t.query(api.asks.forTicket, { token, ticketId: f.id });
  const ownAsk = async () => (await f.t.run(ctx => ctx.db.query("customerAsks").collect())).filter(ask => ask.pageId === pageId);
  const thread = async (token = f.alice) => (await f.t.query(api.conversations.page, { token, id: f.id, paginationOpts: { numItems: 30, cursor: null } })).page.filter(item => item.ask || item.link);
  const alerts = async () => (await f.t.run(ctx => ctx.db.query("customerInbox").withIndex("by_ticket", q => q.eq("ticketId", f.id)).collect())).map(item => item.kind);
  const ticket = async () => (await f.t.run(ctx => ctx.db.get(f.id)))!;
  const answers = (extra: Array<{ questionId: string; choices: string[] }> = []) => [
    { questionId: "which", choices: ["all"] }, { questionId: "how", choices: ["qr"] }, { questionId: "much", choices: ["unsure"] }, { questionId: "look", choices: ["leaf"] }, ...extra,
  ];
  return { ...f, plan, pageId, share, asks, ownAsk, thread, alerts, ticket, answers };
}

test("a Plan brings its questions along: page and questions go out together, in one message", async () => {
  const f = await planFixture();
  const [draft, ...more] = await f.ownAsk();
  expect(more).toEqual([]);
  expect(draft).toMatchObject({ state: "draft", kind: "questions", title: "Take a deposit when customers book", questionCount: 5 });
  // The same publish again does not ask twice, and staff cannot send, change or remove the questions alone.
  expect(await f.plan()).toMatchObject({ created: false, pageId: f.pageId });
  expect(await f.ownAsk()).toHaveLength(1);
  const full = await f.t.query(api.asks.get, { token: f.staff, id: draft._id });
  expect(full).toMatchObject({ pageId: f.pageId, state: "draft" });
  expect(full.questions!.map(question => [question.id, question.answer, question.required])).toEqual([["which", "one", true], ["how", "one", true], ["much", "one", true], ["look", "one", true], ["extras", "many", false]]);
  expect(full.questions![4].options).toEqual([
    { id: "line", label: "LINE reminder", hint: "฿6,000 · The day before", recommended: true },
    { id: "qr", label: "QR payment", hint: "฿12,000 · Confirms by itself" },
    { id: "care", label: "Support", hint: "฿900/month · Any time you need it" },
  ]);
  for (const change of [
    () => f.t.mutation(api.asks.send, { token: f.staff, id: draft._id, expectedRevision: 1 }),
    () => f.t.mutation(api.asks.deleteDraft, { token: f.staff, id: draft._id }),
    () => f.t.mutation(api.asks.saveDraft, { token: f.staff, ticketId: f.id, id: draft._id, title: "Other", questions: [], expectedRevision: 1, requestId: "edit" }),
  ]) await expect(change()).rejects.toThrow("ASK_PAGE_PRIVATE");
  expect(await f.asks(f.alice)).toEqual([]);

  expect(await f.share("customer", "go", { message: "Please choose" })).toMatchObject({ changed: true, told: true, askId: draft._id });
  expect(await f.share("customer", "go", { message: "Please choose" })).toMatchObject({ changed: false, told: false });
  await expect(f.share("customer", "go", { message: "Other words" })).rejects.toThrow("REQUEST_ID_CONFLICT");
  expect(await f.share("link", "wider")).toMatchObject({ changed: true, told: false });
  expect(await f.thread()).toMatchObject([{ body: "Please choose", link: { kind: "page", pageId: f.pageId, template: "plan" }, ask: { id: draft._id, state: "open", questionCount: 5 } }]);
  expect(await f.thread()).toHaveLength(1);
  expect(await f.alerts()).toEqual(["ask"]);
  expect(await f.ticket()).toMatchObject({ status: "waiting", openAsks: [{ id: draft._id }] });
  expect(await f.open(f.pageId, f.alice)).toMatchObject({ askId: draft._id });
  expect(await f.asks(f.alice)).toMatchObject([{ id: draft._id, pageId: f.pageId, state: "open" }]);
}, 30_000);

test("when the questions cannot go out, the page stays with staff", async () => {
  const f = await planFixture();
  for (let index = 0; index < 5; index++) await f.t.mutation(api.asks.sendYesNo, { token: f.staff, ticketId: f.id, prompt: `Question ${index}?`, requestId: `open-${index}` });
  await expect(f.share("customer", "full")).rejects.toThrow("ASK_LIMIT");
  expect(await f.page(f.pageId)).toMatchObject({ audience: "staff" });
  expect(await f.open(f.pageId, f.alice)).toBeNull();
  expect(await f.ownAsk()).toMatchObject([{ state: "draft" }]);
  expect((await f.thread()).filter(item => item.link)).toEqual([]);
}, 30_000);

test("only the Ticket's customer answers a Plan, and after an answer it stays", async () => {
  const f = await planFixture(), id = (await f.ownAsk())[0]._id;
  await f.share("customer", "go");
  // Without words of their own the message is the title.
  expect((await f.thread())[0].body).toBe("Take a deposit when customers book");
  const answer = (token: string, requestId: string, extra?: Parameters<typeof f.answers>[0]) => f.t.mutation(api.asks.answer, { token, id, answers: f.answers(extra), requestId });
  await expect(answer(f.bob, "bob")).rejects.toThrow("ASK_UNAVAILABLE");
  await expect(f.t.query(api.asks.get, { token: f.bob, id })).rejects.toThrow("ASK_UNAVAILABLE");
  await expect(answer(f.alice, "price", [{ questionId: "extras", choices: ["base"] }])).rejects.toThrow("ASK_INVALID");
  await answer(f.alice, "alice", [{ questionId: "extras", choices: ["qr", "care"] }]);
  // Changed once more: Undo and Change belong to the customer until the work starts.
  await answer(f.alice, "alice 2", [{ questionId: "extras", choices: ["qr"] }]);
  const saved = (await f.asks())[0];
  expect(saved).toMatchObject({ state: "answered", pageId: f.pageId, changedAt: expect.any(Number) });
  expect(pageChoices(saved.questions!, saved.answers!)).toEqual({ answers: { which: "all", how: "qr", look: "leaf" }, extras: ["qr"] });
  await expect(f.share("staff", "back")).rejects.toThrow("PAGE_ANSWERED");
  await expect(f.t.mutation(api.pages.revokeTicketPage, { token: f.staff, pageId: f.pageId })).rejects.toThrow("PAGE_ANSWERED");
  expect(await f.page(f.pageId)).toMatchObject({ state: "published", audience: "customer" });
  expect(await f.open(f.pageId, f.alice)).toMatchObject({ askId: id });
}, 30_000);

test("taking a Plan back withdraws its questions; Undo opens the same ones, and a new share asks again", async () => {
  const f = await planFixture(), before = await f.ticket(), id = (await f.ownAsk())[0]._id;
  await f.share("customer", "go");
  const back = await f.share("staff", "back") as { withdrawnAt?: number };
  expect(back).toMatchObject({ changed: true, told: false, withdrawnAt: expect.any(Number) });
  expect(await f.ownAsk()).toMatchObject([{ state: "withdrawn" }]);
  expect(await f.ticket()).toMatchObject({ status: before.status });
  expect((await f.ticket()).openAsks).toBeUndefined();
  await expect(f.t.mutation(api.asks.answer, { token: f.alice, id, answers: f.answers(), requestId: "late" })).rejects.toThrow("ASK_WITHDRAWN");
  // The customer reads neither the page nor the wording of what was taken back.
  expect(JSON.stringify(await f.thread())).not.toContain("deposit");

  expect(await f.share("customer", "undo", { silent: true, withdrawnAt: back.withdrawnAt })).toMatchObject({ changed: true, told: false });
  expect(await f.ownAsk()).toMatchObject([{ state: "open" }]);
  expect(await f.ticket()).toMatchObject({ status: "waiting" });
  expect(await f.thread()).toHaveLength(1);

  await f.share("staff", "back 2");
  expect(await f.share("customer", "again")).toMatchObject({ told: true, askId: id });
  expect(await f.ownAsk()).toMatchObject([{ state: "open" }]);
  expect(await f.thread()).toHaveLength(2);
  // Removing a page that nobody answered removes its questions from the customer too.
  await f.t.mutation(api.pages.revokeTicketPage, { token: f.staff, pageId: f.pageId });
  expect(await f.ownAsk()).toMatchObject([{ state: "withdrawn" }]);
  expect(await f.asks(f.alice)).toEqual([expect.objectContaining({ state: "withdrawn", title: "" })]);
}, 30_000);

test("a Plan that nobody saw is removed together with its questions", async () => {
  const f = await planFixture();
  await f.t.mutation(api.pages.revokeTicketPage, { token: f.staff, pageId: f.pageId });
  expect(await f.ownAsk()).toEqual([]);
  expect(await f.t.run(async ctx => (await ctx.db.query("questionSets").collect()).filter(row => row.ticketId === f.id))).toEqual([]);
}, 30_000);

const replacing = (pageId: string) => ({ "X-Ticket-Page-Replace": pageId });
const retitled = (title: string) => content(page => { page.title = title; });

test("a new version keeps the page: same id, same readers, same link, and nobody is told", async () => {
  const f = await fixture(), { pageId } = await f.publish();
  const share = (audience: "staff" | "customer" | "link", requestId: string) => f.t.mutation(api.pages.sharePage, { token: f.staff, id: f.id, pageId, audience, requestId });
  await share("customer", "go");
  const link = (await share("link", "link")).page.url!, before = (await f.page(pageId))!;
  const messages = () => f.t.run(async ctx => (await ctx.db.query("ticketMessages").collect()).length), said = await messages();
  const update = (title = "Second", key = "two", id: string = pageId) => f.send(templateFormData(retitled(title), pictures), key, replacing(id));

  const second = await update();
  expect(second).toMatchObject({ status: 201, created: true, pageId, title: "Second", url: link });
  const after = (await f.page(pageId))!;
  expect(after).toMatchObject({ state: "published", title: "Second", shareKey: before.shareKey, createdAt: before.createdAt });
  expect(after.folder).not.toBe(before.folder);
  expect(await f.open(pageId)).toMatchObject({ version: after.publishedAt, title: "Second" });
  expect(after.files.map(file => file.path).filter(path => path !== PAGE_SOURCE).every(path => bucket.has(`${after.folder}/${path}`))).toBe(true);
  expect(await f.list(f.staff)).toHaveLength(1);
  expect(await messages()).toBe(said);
  // The link asks for the new files now.
  const key = new URL(link).pathname.split("/")[2], path = pageViewPath(key);
  expect(await (await f.t.raw.fetch(path, { headers: await signRequest(SECRET, { method: "GET", path }) })).json()).toMatchObject({ folder: after.folder });

  // The same command again changes nothing; the first publish still finds its page; other content or another page needs a new key.
  expect(await update()).toMatchObject({ status: 200, created: false, pageId, title: "Second" });
  expect(await f.publish()).toMatchObject({ status: 200, created: false, pageId });
  expect(await update("Third")).toMatchObject({ status: 409, code: "PAGE_REQUEST_CONFLICT" });
  expect(await f.send(templateFormData(retitled("Second"), pictures), "two")).toMatchObject({ status: 409, code: "PAGE_REQUEST_CONFLICT" });
  expect(await update("Third", "three")).toMatchObject({ status: 201, pageId, title: "Third" });
  expect((await f.page(pageId))!.folder).not.toBe(after.folder);
}, 30_000);

test("only the old files of a replaced page are removed", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout"] });
  const f = await fixture(), { pageId } = await f.publish(), old = (await f.page(pageId))!;
  await f.send(templateFormData(retitled("Second"), pictures), "two", replacing(pageId));
  const now = (await f.page(pageId))!, source = (row: typeof now) => row.files.find(file => file.path === PAGE_SOURCE)!.storageId!;
  vi.stubEnv("MEDIA_CLEANUP_ENABLED", "true");
  vi.advanceTimersByTime(PAGE_WRITE_WINDOW_MS + 1_000);
  await f.t.mutation(internal.pages.reclaim, {});
  await f.t.finishAllScheduledFunctions(vi.runAllTimers);
  await f.t.mutation(internal.pages.reclaim, {});
  await f.t.finishAllScheduledFunctions(vi.runAllTimers);
  expect([...bucket.keys()].filter(name => name.startsWith(old.folder!))).toEqual([]);
  expect([...bucket.keys()].filter(name => name.startsWith(now.folder!))).toHaveLength(now.files.length - 1);
  expect(await f.t.run(async ctx => [await ctx.db.system.get(source(old)), (await ctx.db.system.get(source(now)))?._id])).toEqual([null, source(now)]);
}, 30_000);

test("a new version is refused before anything is stored when it is not for this page", async () => {
  const f = await fixture(), { pageId } = await f.publish(), stored = puts.length;
  const update = (id: string, token = f.staff, body = templateFormData(retitled("Second"), pictures)) => f.send(body, crypto.randomUUID(), replacing(id), token);
  const html = pageFormData("index.html", [{ path: "index.html", blob: new Blob(["<h1>Mine</h1>"]) }]);
  const own = await f.send(pageFormData("index.html", [{ path: "index.html", blob: new Blob(["<h1>Mine</h1>"]) }]), "html");
  for (const [answer, code] of [
    [await update("nothing"), "PAGE_UNAVAILABLE"], [await update(own.pageId), "PAGE_UNAVAILABLE"], [await update(pageId, f.staff, html), "INVALID_INPUT"], [await update(pageId, f.alice), "TICKET_UNAVAILABLE"],
  ] as const) expect(answer.code).toBe(code);
  const plan = readFileSync(new URL("../fixtures/page-plans/booking.json", import.meta.url), "utf8"), design = readFileSync(new URL("../fixtures/page-plans/booking.html", import.meta.url));
  const files = [...["n-1.png", "n-2.png", "n-3.png", "n-cover.png"].map(path => ({ path, blob: pictures[1].blob })), { path: "booking.html", blob: new Blob([design]) }];
  expect(await update(pageId, f.staff, templateFormData(plan, files))).toMatchObject({ status: 409, code: "PAGE_REPLACE_KIND" });
  await f.t.mutation(api.pages.revokeTicketPage, { token: f.staff, pageId });
  expect(await update(pageId)).toMatchObject({ status: 404, code: "PAGE_UNAVAILABLE" });
  expect(puts).toHaveLength(stored);
}, 30_000);

test("a Plan is replaced with its questions until the customer has them", async () => {
  const f = await planFixture(), read = (name: string) => readFileSync(new URL(`../fixtures/page-plans/${name}`, import.meta.url), "utf8");
  const files = [...["n-1.png", "n-2.png", "n-3.png", "n-cover.png"].map(path => ({ path, blob: pictures[1].blob })), { path: "booking.html", blob: new Blob([read("booking.html")]) }];
  const update = (key: string, change: (text: string) => string = text => text) => f.send(templateFormData(change(read("booking.json")), files), key, replacing(f.pageId));
  const renamed = (text: string) => text.split("LINE reminder").join("Reminder by LINE");
  const [draft] = await f.ownAsk(), options = async () => (await f.t.query(api.asks.get, { token: f.staff, id: draft._id })).questions![4].options.map(option => option.label);
  expect(await update("two", renamed)).toMatchObject({ status: 201, pageId: f.pageId });
  expect(await f.ownAsk()).toMatchObject([{ _id: draft._id, state: "draft", revision: 2 }]);
  expect((await options())[0]).toBe("Reminder by LINE");

  await f.share("customer", "go");
  // Same questions, other pictures or words: fine. Other questions: the customer is reading them.
  expect(await update("three", text => renamed(text).replace("Take a deposit when customers book", "Take a deposit"))).toMatchObject({ status: 201 });
  expect(await update("four")).toMatchObject({ status: 409, code: "PAGE_ASK_OPEN" });
  expect((await options())[0]).toBe("Reminder by LINE");
  expect(await f.page(f.pageId)).toMatchObject({ audience: "customer", title: "Take a deposit" });

  // Taken back, changed and shared again: the new questions go out. The Undo of the take-back is over.
  const back = await f.share("staff", "back") as { withdrawnAt?: number };
  expect(await update("five")).toMatchObject({ status: 201 });
  await expect(f.share("customer", "undo", { silent: true, withdrawnAt: back.withdrawnAt })).rejects.toThrow("ASK_CONFLICT");
  expect(await f.share("customer", "again")).toMatchObject({ told: true, askId: draft._id });
  expect((await options())[0]).toBe("LINE reminder");
  await f.t.mutation(api.asks.answer, { token: f.alice, id: draft._id, answers: f.answers(), requestId: "answer" });
  expect(await update("six", renamed)).toMatchObject({ status: 409, code: "PAGE_ANSWERED" });
  expect(await update("seven")).toMatchObject({ status: 409, code: "PAGE_ANSWERED" });
}, 60_000);

test("staff get back what was sent, and nobody else does", async () => {
  const f = await fixture(), { pageId } = await f.publish();
  const source = async (token?: string, id: string = pageId, ticket = f.ticket) => {
    const response = await f.t.raw.withIdentity({ subject: token ?? f.staff }).fetch(`/v1/tickets/${ticket}/pages/${id}/source`, { headers: token === undefined ? {} : { Authorization: `Bearer ${token}` } });
    return { status: response.status, ...await response.json() as { content?: string; template?: string; pictures?: Record<string, string>; code?: string } };
  };
  const answer = await source(f.staff);
  expect(answer).toMatchObject({ status: 200, template: "result", content: content() });
  const row = (await f.page(pageId))!;
  expect(Object.keys(answer.pictures!).sort()).toEqual([...NAMES].sort());
  expect(Object.values(answer.pictures!).every(name => bucket.has(`${row.folder}/${name}`))).toBe(true);
  expect(await source()).toMatchObject({ status: 401 });
  await f.t.mutation(api.pages.sharePage, { token: f.staff, id: f.id, pageId, audience: "customer", requestId: "go" });
  for (const token of [f.alice, f.bob]) expect(await source(token)).toMatchObject({ status: 404, code: "TICKET_UNAVAILABLE" });
  expect(await source(f.staff, "nothing")).toMatchObject({ status: 404, code: "PAGE_UNAVAILABLE" });
}, 30_000);

const PARTS = [
  { type: "tasks", items: [{ id: "key", title: "Paste the key", who: ["Ann"], doneWhen: "It works", say: { to: "Ann", text: "Hello" } }, { gate: "Open the shop", stop: { idea: "One total is wrong" } }, { id: "first", title: "Send the first day" }] },
  { type: "help", items: [{ ask: "Paid in two ways", answer: "Type it in by hand", tested: false, steps: ["Press **Done**"], look: { picture: "pay.avif", spot: [10, 30, 50, 8] }, open: { ask: "Who?", who: "Ann" } }] },
  { type: "pairs", sides: ["Shop", "Books"], cases: [{ name: "Paid", tested: true, result: "One is one", facts: [{ label: "Total", here: { picture: "pay.avif", spot: [10, 30, 50, 8], shows: "60.00" }, there: { picture: "before.avif", spot: [10, 30, 50, 8], shows: "60" } }] }] },
  { type: "match", sides: ["Shop", "Books"], here: { file: "a.csv", key: "No", amount: "Total" }, there: { file: "b.csv", key: "Ref", amount: "Total" }, read: { date: "2026-12-24", skipped: [0, 0], rows: [["R-1", [6000], [6000]], ["R-2", [100], [150]]] } },
];
/** The words that only counting or drawing gives. */
const SHOWN = ["1 task and 3 answers left", "Waits for the yes", "Share the message for Ann", "Not tried yet", "The same", "1/2", "฿0.50"];

test("a Plan made of the parts that say what to do is drawn, stored and given back", async () => {
  const f = await fixture();
  const source = JSON.stringify({ template: "plan", version: 1, title: "Go live", summary: "What is left.", date: "2026-12-24", parts: PARTS });
  const page = await f.publish(source, "parts", pictures);
  expect(page).toMatchObject({ status: 201, template: "plan", audience: "staff" });
  // Rows that were changed on the way are refused; a total cannot be sent at all.
  expect(await f.publish(source.replace("[100]", "[1.5]"), "changed", pictures)).toMatchObject({ code: "PAGE_CONTENT_INVALID", problems: [expect.stringContaining("parts[3].read.rows[1]")] });
  const row = (await f.page(page.pageId))!, html = new TextDecoder().decode(bucket.get(`${row.folder}/index.html`)!.bytes);
  for (const words of SHOWN) expect(html).toContain(words);
  const response = await f.t.raw.withIdentity({ subject: f.staff }).fetch(`/v1/tickets/${f.ticket}/pages/${page.pageId}/source`, { headers: { Authorization: `Bearer ${f.staff}` } });
  expect(await response.json()).toMatchObject({ content: source, template: "plan" });
});
