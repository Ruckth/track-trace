import { fixtures, identityTest } from "./identity-harness";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { PAGE_WRITE_WINDOW_MS, retireTicketPages, STAGING_TTL_MS } from "../../convex/domain/pages";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { PAGE_LIMITS, pageFingerprintInput, pageFormData, sha256Hex } from "../../shared/ticket-pages";
import { modules } from "./modules";
import { askPageView, installPageWorker, pageWorker, SECRET, WORKER } from "./page-worker-fixture";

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

// A nested entry with relative CSS, script, image and font references.
const bundle = {
  "reports/summary.html": '<!doctype html><link rel="stylesheet" href="../assets/site.css"><img src="../assets/img/dot.png"><script src="../assets/app.js"></script>',
  "assets/site.css": '@font-face{font-family:F;src:url(fonts/f.woff2)} body{background:url(img/dot.png)}',
  "assets/app.js": 'document.body.dataset.ran = "yes";',
  "assets/img/dot.png": "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEUlEQVR4nGPQqDiBFTEMLQkAAtVaAcSRe60AAAAASUVORK5CYII=",
  "assets/fonts/f.woff2": "wOF2 fixture",
};
type Files = Record<string, string>;
const form = (files: Files = bundle, entry = "reports/summary.html") =>
  pageFormData(entry, Object.entries(files).map(([path, text]) => ({ path, blob: new Blob([path === "assets/img/dot.png" ? Uint8Array.from(atob(text),c=>c.charCodeAt(0)) : text]) })));

async function fixture() {
  const t = identityTest(modules);
  const seed = await t.mutation(internal.seed.install, {});
  const [staff, alice, bob] = seed.sessions;
  const tickets = await t.run(async ctx => Promise.all(seed.tickets.map(async id => (await ctx.db.get(id))!)));
  const ref = (index: number) => formatTicketNumber(tickets[index].ticketNumber, tickets[index].projectKey);
  const aliceTicket = { id: seed.tickets[1], ref: ref(1) };
  const publish = (token: string | null, ticket: string, body: BodyInit, key: string | null = crypto.randomUUID(), headers: Record<string, string> = {}) =>
    // convex-test delivers the verified JWT subject through withIdentity.
    (token ? t.raw.withIdentity({ subject: token }) : t.raw).fetch(`/v1/tickets/${ticket}/pages`, { method: "POST", body, headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(key ? { "Idempotency-Key": key } : {}), ...headers,
    } });
  const rows = () => t.run(ctx => ctx.db.query("ticketPages").collect());
  const blobs = () => t.run(ctx => ctx.db.system.query("_storage").collect());
  const as = (session: string) => t.raw.withIdentity({ subject: session });
  /** One published file as the Worker holds it, found by the page's address. */
  const stored = async (url: string, path: string) => {
    const shareKey = new URL(url).pathname.split("/")[2];
    const row = (await rows()).find(item => item.shareKey === shareKey)!;
    return pageWorker.bucket.get(`${row.folder}/${path}`)!;
  };
  const sweep = async () => { await t.mutation(internal.pages.reclaim, {}); await t.raw.finishAllScheduledFunctions(vi.runAllTimers); };
  return { t, seed, staff, alice, bob, aliceTicket, ref, publish, rows, blobs, stored, sweep, as };
}

test("authority is checked before the body is read; nothing is reserved or stored on rejection", async () => {
  const f = await fixture();
  const garbage = "not a multipart body";
  const cases: Array<[string | null, string, number, string]> = [
    [null, f.aliceTicket.ref, 401, "AUTH_REQUIRED"],
    ["missing-session", f.aliceTicket.ref, 401, "SESSION_EXPIRED"],
    [f.bob, f.aliceTicket.ref, 404, "TICKET_UNAVAILABLE"],
    [f.alice, f.aliceTicket.ref, 404, "TICKET_UNAVAILABLE"],
    [f.staff, "POS-9999", 404, "TICKET_UNAVAILABLE"],
    [f.staff, "not-a-ticket", 404, "TICKET_UNAVAILABLE"],
  ];
  for (const [token, ticket, status, code] of cases) {
    const response = await f.publish(token, ticket, garbage, crypto.randomUUID(), { "Content-Type": "multipart/form-data; boundary=x" });
    expect([response.status, (await response.json()).code], `${token} ${ticket}`).toEqual([status, code]);
  }
  const foreign = await f.publish(f.staff, f.aliceTicket.ref, form(), crypto.randomUUID(), { Origin: "https://elsewhere.example" });
  expect([foreign.status, (await foreign.json()).code]).toEqual([403, "ORIGIN_NOT_ALLOWED"]);
  const noKey = await f.publish(f.staff, f.aliceTicket.ref, form(), null);
  expect(noKey.status).toBe(400);
  const customer = await f.publish(f.alice, f.aliceTicket.ref, form());
  expect([customer.status, (await customer.json()).code]).toEqual([404, "TICKET_UNAVAILABLE"]);
  expect(await f.rows()).toEqual([]);
  expect(await f.blobs()).toEqual([]);
  expect(pageWorker.puts).toEqual([]);
});

test("repeated, unnamed and excess multipart fields are rejected before staging", async () => {
  const f = await fixture();
  const repeated = form(); repeated.append("f0", new Blob(["<p>unhashed</p>"]), "extra.html");
  const unnamed = form(); unnamed.append("f99", new Blob(["x"]), "x.css");
  const doubled = form(); doubled.append("entry", "reports/summary.html");
  for (const body of [repeated, unnamed, doubled]) {
    const response = await f.publish(f.staff, f.aliceTicket.ref, body);
    expect([response.status, (await response.json()).code]).toEqual([400, "PAGE_FORM_INVALID"]);
  }
  const unsafe = await f.publish(f.staff, f.aliceTicket.ref, form({ "../escape.html": "<p>x</p>" }, "../escape.html"));
  expect([unsafe.status, (await unsafe.json()).code]).toEqual([400, "PAGE_PATH_INVALID"]);
  const typed = await f.publish(f.staff, f.aliceTicket.ref, form({ "index.html": "", "tool.exe": "MZ" }, "index.html"));
  expect([typed.status, (await typed.json()).code]).toEqual([400, "PAGE_FILE_TYPE_UNSUPPORTED"]);
  expect(await f.rows()).toEqual([]);
});

test("staff publishes a nested folder; replay returns the original link; changed content conflicts", async () => {
  const f = await fixture();
  const key = crypto.randomUUID();
  const created = await f.publish(f.staff, f.aliceTicket.ref, form(), key, { Origin: APP });
  expect(created.status).toBe(201);
  expect(created.headers.get("access-control-allow-origin")).toBe(APP);
  const page = await created.json();
  expect(page).toMatchObject({ ok: true, ticket: f.aliceTicket.ref, entry: "reports/summary.html", fileCount: 5, created: true, requestId: key });
  expect(page.url).toMatch(new RegExp(`^${WORKER}/p/[A-Za-z0-9_-]{43}/reports/summary\\.html$`));

  const replay = await f.publish(f.staff, f.aliceTicket.ref, form(), key);
  expect(replay.status).toBe(200);
  expect(await replay.json()).toMatchObject({ url: page.url, pageId: page.pageId, created: false });
  const changed = await f.publish(f.staff, f.aliceTicket.ref, form({ ...bundle, "assets/app.js": "changed" }), key);
  expect([changed.status, (await changed.json()).code]).toEqual([409, "PAGE_REQUEST_CONFLICT"]);
  // Another actor learns nothing about a key it does not own.
  const foreign = await f.publish(f.alice, f.aliceTicket.ref, form(), key);
  expect([foreign.status, (await foreign.json()).code]).toEqual([404, "TICKET_UNAVAILABLE"]);
  expect((await f.rows()).length).toBe(1);
  expect(pageWorker.puts).toHaveLength(5);
  expect(pageWorker.bucket.size).toBe(5);

  // Staff and the owner list it; another customer cannot.
  expect((await f.t.query(api.pages.listTicketPages, { token: f.staff, id: f.aliceTicket.id })).map(row => row.url)).toEqual([page.url]);
  expect((await f.t.query(api.pages.listTicketPages, { token: f.alice, id: f.aliceTicket.id })).length).toBe(1);
  expect(await f.t.query(api.pages.listTicketPages, { token: f.bob, id: f.aliceTicket.id })).toEqual([]);
});

test("named staff publish; a replay belongs to that staff member only", async () => {
  const f = await fixture();
  const key = crypto.randomUUID();
  const created = await f.publish(f.staff, f.aliceTicket.ref, form(), key);
  expect(created.status).toBe(201);
  const [row] = await f.rows();
  expect([row.actorRole, row.actorCustomerId]).toEqual(["staff", undefined]);
  expect(row.actorStaffId).toBeDefined();
  expect((await f.publish(f.staff, f.aliceTicket.ref, form(), key)).status).toBe(200);
  const colleague = await f.t.mutation(fixtures.staff, { email: "colleague@local.test" });
  const foreign = await f.publish(colleague.session, f.aliceTicket.ref, form(), key);
  expect([foreign.status, (await foreign.json()).code]).toEqual([404, "TICKET_UNAVAILABLE"]);
});

test("an HTML page's files go to the Worker with their content types, and none stay in Convex", async () => {
  const f = await fixture();
  const response = await f.publish(f.staff, f.aliceTicket.ref, form());
  expect(response.status).toBe(201);
  const [row] = await f.rows();
  expect(row.folder).toMatch(new RegExp(`^pages/${row._id}/[0-9a-f]{16}$`));
  expect([...pageWorker.bucket.keys()].every(name => name.startsWith(`${row.folder}/`))).toBe(true);
  expect(Object.fromEntries(pageWorker.names(row.folder).map(path => [path, pageWorker.bucket.get(`${row.folder}/${path}`)!.type]))).toEqual({
    "assets/app.js": "text/javascript; charset=utf-8", "assets/fonts/f.woff2": "font/woff2", "assets/img/dot.png": "image/png",
    "assets/site.css": "text/css; charset=utf-8", "reports/summary.html": "text/html; charset=utf-8",
  });
  expect(pageWorker.text(`${row.folder}/reports/summary.html`)).toBe(bundle["reports/summary.html"]);
  expect(row.files.map(file => Object.keys(file).sort())).toEqual(Array(5).fill(["path", "sha256", "size"]));
  expect(await f.blobs()).toEqual([]);
  // Convex itself serves nothing.
  const { url } = await response.json();
  expect((await f.t.fetch(new URL(url).pathname)).status).toBe(404);
});

test("without the page Worker's address and secret nothing is reserved or sent", async () => {
  const f = await fixture();
  for (const [name, value, was] of [["PAGE_FILES_URL", "", WORKER], ["PAGE_FILES_SECRET", "", SECRET], ["PAGE_FILES_SECRET", "too-short", SECRET]]) {
    vi.stubEnv(name, value);
    const response = await f.publish(f.staff, f.aliceTicket.ref, form());
    expect([response.status, (await response.json()).code], `${name}=${value}`).toEqual([500, "PAGE_HOST_NOT_CONFIGURED"]);
    vi.stubEnv(name, was);
  }
  expect(await f.rows()).toEqual([]);
  expect(pageWorker.puts).toEqual([]);
  expect(await f.blobs()).toEqual([]);
});

test("the Worker's question rechecks publication, lifecycle and revocation", async () => {
  const f = await fixture();
  const page = await (await f.publish(f.staff, f.aliceTicket.ref, form())).json();
  const [{ folder }] = await f.rows();
  const view = () => askPageView(f.t, page.url);
  const open = await view();
  // Anybody with the link may open it, and nobody may frame it.
  expect([open.status, await open.json()]).toEqual([200, { folder, entry: "reports/summary.html", drawn: false, frames: [] }]);

  // Archive hides the page; restore brings the same link back.
  const ticket = (await f.t.query(api.tickets.getTicket, { token: f.alice, id: f.aliceTicket.id }))!;
  const archived = await f.t.mutation(api.tickets.archiveTicket, { token: f.alice, id: f.aliceTicket.id, expectedVersion: ticket.version });
  expect((await view()).status).toBe(404);
  const blocked = await f.publish(f.staff, f.aliceTicket.ref, form());
  expect([blocked.status, (await blocked.json()).code]).toEqual([404, "TICKET_UNAVAILABLE"]);
  await f.t.mutation(api.tickets.restoreTicket, { token: f.staff, id: f.aliceTicket.id, expectedVersion: archived.version });
  expect((await view()).status).toBe(200);

  // Another customer cannot revoke; the owner can, and the address stops opening.
  await expect(f.t.mutation(api.pages.revokeTicketPage, { token: f.bob, pageId: page.pageId })).rejects.toThrow("PAGE_UNAVAILABLE");
  expect(await f.t.mutation(api.pages.revokeTicketPage, { token: f.alice, pageId: page.pageId })).toEqual({ revoked: true });
  expect(await f.t.mutation(api.pages.revokeTicketPage, { token: f.staff, pageId: page.pageId })).toEqual({ revoked: false });
  expect((await view()).status).toBe(404);
  expect(await f.t.query(api.pages.listTicketPages, { token: f.alice, id: f.aliceTicket.id })).toEqual([]);
  const reused = await f.publish(f.staff, f.aliceTicket.ref, form(), page.requestId);
  expect([reused.status, (await reused.json()).code]).toEqual([409, "PAGE_REVOKED"]);
});

test("an unexpected storage failure is retryable; the same key stages only missing files", async () => {
  const f = await fixture();
  const files = { "index.html": "<p>retry</p>", "style.css": "x".repeat(777) };
  const key = crypto.randomUUID();
  pageWorker.refuse = path => path.endsWith("style.css") ? 422 : undefined;
  const failed = await f.publish(f.staff, f.aliceTicket.ref, form(files, "index.html"), key);
  expect([failed.status, failed.headers.get("retry-after")]).toEqual([503, "2"]);
  expect(await failed.json()).toEqual({ ok: false, code: "PAGE_PUBLISH_UNKNOWN", retryable: true });
  const [staged] = await f.rows();
  expect([staged.state, staged.files.map(file => file.path), staged.shareKey]).toEqual(["staging", ["index.html"], undefined]);
  pageWorker.working();
  pageWorker.puts.length = 0;

  const retried = await f.publish(f.staff, f.aliceTicket.ref, form(files, "index.html"), key);
  expect(retried.status).toBe(201);
  const [row] = await f.rows();
  expect([row.state, row.files.map(file => file.path).sort(), row.folder]).toEqual(["published", ["index.html", "style.css"], staged.folder]);
  expect(pageWorker.puts).toEqual([`${row.folder}/style.css`]);
  expect(pageWorker.names(row.folder)).toEqual(["index.html", "style.css"]);
});

test("an interrupted publish keeps what arrived and rejects drift for a missing file", async () => {
  const f = await fixture();
  const entry = "index.html";
  const original = { [entry]: '<img src="data:image/png;base64,' + bundle["assets/img/dot.png"] + '">' };
  const sourceManifest = await manifestOf(original);
  const sourceDigest = await sha256Hex(new TextEncoder().encode(pageFingerprintInput({
    ticketId: f.aliceTicket.id, entry, files: sourceManifest, imagePolicy: "server",
  })));
  // This row represents a prior encoder which preserved the original image
  // and serialized the img element differently from the current encoder.
  const prior = original[entry] + "\n";
  const manifest = await manifestOf({ [entry]: prior });
  const reserve = (requestId: string) => f.as(f.staff).mutation(internal.pages.reserve, {
    ticket: f.aliceTicket.ref, requestId, entry, manifest, sourceDigest,
  });

  const savedKey = crypto.randomUUID();
  const saved = await reserve(savedKey);
  if (saved.state !== "staging") throw new Error("expected staging");
  pageWorker.bucket.set(`${saved.folder}/${entry}`, { bytes: new TextEncoder().encode(prior), type: "text/html; charset=utf-8" });
  await f.t.mutation(internal.pages.recordStored, { pageId: saved.pageId, paths: [entry] });
  const success = await f.publish(f.staff, f.aliceTicket.ref, form(original, entry), savedKey);
  expect(success.status).toBe(201);
  expect(pageWorker.text(`${saved.folder}/${entry}`)).toBe(prior);
  expect(pageWorker.puts).toEqual([]);

  const missingKey = crypto.randomUUID();
  await reserve(missingKey);
  const conflict = await f.publish(f.staff, f.aliceTicket.ref, form(original, entry), missingKey);
  expect(conflict.status).toBe(409);
  expect(await conflict.json()).toEqual({ ok: false, code: "PAGE_REQUEST_CONFLICT" });
  expect(pageWorker.puts).toEqual([]);
});

test("a file that arrived but was never recorded is sent again to the same place; a late record changes nothing", async () => {
  const f = await fixture();
  const files = { "index.html": "<p>recovered</p>", "style.css": "body{}" };
  const key = crypto.randomUUID();
  const interrupted = await reserved(f, files, key);
  pageWorker.bucket.set(`${interrupted.folder}/index.html`, { bytes: new TextEncoder().encode(files["index.html"]), type: "text/html; charset=utf-8" });

  // The reservation was made for prepared files (no server image policy).
  const retried = await f.publish(f.staff, f.aliceTicket.ref, form(files, "index.html"), key, { "X-Ticket-Image-Policy": "v1" });
  expect(retried.status).toBe(201);
  expect(pageWorker.puts.sort()).toEqual([`${interrupted.folder}/index.html`, `${interrupted.folder}/style.css`]);
  const [published] = await f.rows();
  expect([published.folder, published.files.length]).toEqual([interrupted.folder, 2]);
  await f.t.mutation(internal.pages.recordStored, { pageId: published._id, paths: ["index.html", "style.css"] });
  expect((await f.rows())[0]).toEqual(published);
});

test("commit rechecks access; expiry records abandonment and only gated reclaim removes the files of ended pages", async () => {
  vi.useFakeTimers();
  const f = await fixture();
  const files = { "index.html": "<p>" };
  const first = await reserved(f, files, "commit-recheck");
  await expect(f.as(f.staff).mutation(internal.pages.commit, { pageId: first.pageId })).rejects.toThrow("PAGE_UPLOAD_INCOMPLETE");
  pageWorker.bucket.set(`${first.folder}/index.html`, { bytes: new TextEncoder().encode("<p>"), type: "text/html; charset=utf-8" });
  await f.t.mutation(internal.pages.recordStored, { pageId: first.pageId, paths: ["index.html"] });
  const ticket = (await f.t.query(api.tickets.getTicket, { token: f.staff, id: f.aliceTicket.id }))!;
  const archived = await f.t.mutation(api.tickets.archiveTicket, { token: f.staff, id: f.aliceTicket.id, expectedVersion: ticket.version });
  await expect(f.as(f.staff).mutation(internal.pages.commit, { pageId: first.pageId })).rejects.toThrow("TICKET_UNAVAILABLE");
  await f.t.mutation(api.tickets.restoreTicket, { token: f.staff, id: f.aliceTicket.id, expectedVersion: archived.version });

  vi.advanceTimersByTime(STAGING_TTL_MS + 1);
  expect(await f.t.mutation(internal.pages.expireStaging, {})).toBe(1);
  expect((await f.rows())[0].state).toBe("abandoned");
  // Cleanup disabled: nothing is removed.
  vi.advanceTimersByTime(PAGE_WRITE_WINDOW_MS);
  expect(await f.t.mutation(internal.pages.reclaim, {})).toBe(0);
  expect(pageWorker.bucket.size).toBe(1);
  // A same-key retry after expiry resumes with the recorded file and publishes.
  const resumed = await reserved(f, files, "commit-recheck");
  expect(resumed).toMatchObject({ pageId: first.pageId, folder: first.folder, staged: ["index.html"] });
  expect(await f.as(f.staff).mutation(internal.pages.commit, { pageId: resumed.pageId })).toMatchObject({ entryPath: "index.html" });

  // Purge retires pages; enabled reclaim removes only the files of retired pages, after any publish must have stopped.
  pageWorker.bucket.set("pages/other/0000000000000000/index.html", { bytes: new Uint8Array(1), type: "text/html; charset=utf-8" });
  await f.t.run(ctx => retireTicketPages(ctx, f.aliceTicket.id));
  expect((await f.rows())[0].state).toBe("revoked");
  vi.stubEnv("MEDIA_CLEANUP_ENABLED", "true");
  await f.sweep();
  expect(pageWorker.bucket.size).toBe(2);
  vi.advanceTimersByTime(PAGE_WRITE_WINDOW_MS + 1);
  await f.sweep();
  expect([...pageWorker.bucket.keys()]).toEqual(["pages/other/0000000000000000/index.html"]);
  expect((await f.rows())[0]).toMatchObject({ files: [] });
  expect((await f.rows())[0].reclaimAfter).toBeUndefined();
});

test("a file sent for an upload that was given up, and never recorded, is removed too", async () => {
  vi.useFakeTimers();
  const f = await fixture();
  const interrupted = await reserved(f, { "index.html": "<p>orphaned</p>", "style.css": "body{}" }, crypto.randomUUID());
  pageWorker.bucket.set(`${interrupted.folder}/index.html`, { bytes: new Uint8Array(1), type: "text/html; charset=utf-8" });
  await f.t.mutation(internal.pages.abandon, { pageId: interrupted.pageId });
  // A record that arrives after the end changes nothing.
  await f.t.mutation(internal.pages.recordStored, { pageId: interrupted.pageId, paths: ["index.html"] });
  expect((await f.rows())[0]).toMatchObject({ state: "abandoned", files: [] });
  vi.stubEnv("MEDIA_CLEANUP_ENABLED", "true");
  vi.advanceTimersByTime(PAGE_WRITE_WINDOW_MS + 1);
  await f.sweep();
  expect(pageWorker.bucket.size).toBe(0);
});

async function manifestOf(files: Files) {
  return Promise.all(Object.entries(files).map(async ([path, text]) => {
    const bytes = new TextEncoder().encode(text);
    return { path, size: bytes.byteLength, sha256: await sha256Hex(bytes) };
  }));
}

/** A reservation of which the publishing action has recorded nothing yet, or what it recorded before. */
async function reserved(f: Awaited<ReturnType<typeof fixture>>, files: Files, requestId: string) {
  const result = await f.as(f.staff).mutation(internal.pages.reserve, { ticket: f.aliceTicket.ref, requestId, entry: "index.html", manifest: await manifestOf(files) });
  if (result.state !== "staging") throw new Error("expected staging");
  return result;
}

test("raw API resizes image bytes, preserves the authored path, and rejects a forged prepared claim", async () => {
  const {default:sharp}=await import("sharp");
  const f=await fixture();
  const source=await sharp({create:{width:2500,height:500,channels:4,background:"#237c9a80"}}).png().toBuffer();
  const body=()=>pageFormData("index.html",[
    {path:"index.html",blob:new Blob(['<img src="picture.png">'])},
    {path:"picture.png",blob:new Blob([new Uint8Array(source)])},
  ]);
  const failed=await f.publish(f.staff,f.aliceTicket.ref,body(),crypto.randomUUID(),{"X-Ticket-Image-Policy":"v1"});
  expect(failed.status).toBe(400);
  const published=await f.publish(f.staff,f.aliceTicket.ref,body());
  expect(published.status).toBe(201);
  const {url}=await published.json();
  const asset=await f.stored(url,"picture.png");
  const out=Buffer.from(asset.bytes);
  const metadata=await sharp(out).metadata();
  expect([metadata.width,metadata.height,metadata.hasAlpha]).toEqual([1920,384,true]);
  expect(asset.type).toBe("image/"+metadata.format);
});

test("browser originals are converted once on the server; the image policy is part of the request identity", async () => {
  const { default: sharp } = await import("sharp");
  const f = await fixture();
  const [w, h] = [1200, 800];
  const raw = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set([x * 255 / w, y * 255 / h, 128], (y * w + x) * 3);
  const jpeg = await sharp(raw, { raw: { width: w, height: h, channels: 3 } }).jpeg({ quality: 95 }).toBuffer();
  const html = `<!doctype html><h1>สรุป</h1><img alt="shot" src="data:image/jpeg;base64,${jpeg.toString("base64")}">`;
  const body = () => pageFormData("report.html", [{ path: "report.html", blob: new Blob([html]) }]);
  const key = crypto.randomUUID();
  const created = await f.publish(f.staff, f.aliceTicket.ref, body(), key, { Origin: APP });
  expect(created.status).toBe(201);
  const page = await created.json();
  const served = new TextDecoder().decode((await f.stored(page.url, "report.html")).bytes);
  const [, type, base64] = /src="data:(image\/[a-z]+);base64,([^"]+)"/.exec(served)!;
  const stored = Buffer.from(base64, "base64");
  const meta = await sharp(stored).metadata();
  // Authored markup and text stay; the image changes format only when smaller.
  expect(served.startsWith("<!doctype html><h1>สรุป</h1><img alt=\"shot\" src=\"data:")).toBe(true);
  expect(type).not.toBe("image/jpeg");
  expect(type).toBe(meta.format === "heif" ? "image/avif" : "image/" + meta.format);
  expect([meta.width, meta.height]).toEqual([w, h]);
  expect(stored.length).toBeLessThan(jpeg.length);
  expect(page.totalBytes).toBe(new TextEncoder().encode(served).length);
  // The same originals declared as prepared are a different request under this key.
  const prepared = await f.publish(f.staff, f.aliceTicket.ref, body(), key, { "X-Ticket-Image-Policy": "v1" });
  expect([prepared.status, (await prepared.json()).code]).toEqual([409, "PAGE_REQUEST_CONFLICT"]);
  expect((await f.publish(f.staff, f.aliceTicket.ref, body(), key)).status).toBe(200);
});

test("a picture over 3 MiB travels through the Worker and leaves nothing behind", async () => {
  const { default: sharp } = await import("sharp");
  const f = await fixture();
  const [width, height] = [1200, 1200];
  const noise = Buffer.alloc(width * height * 3);
  for (let start = 0; start < noise.length; start += 65536) crypto.getRandomValues(noise.subarray(start, start + 65536));
  const png = await sharp(noise, { raw: { width, height, channels: 3 } }).png().toBuffer();
  expect(png.length).toBeGreaterThan(3 * 1024 * 1024);
  const response = await f.publish(f.staff, f.aliceTicket.ref, pageFormData("index.html", [
    { path: "index.html", blob: new Blob(['<img src="picture.png">']) }, { path: "picture.png", blob: new Blob([new Uint8Array(png)]) },
  ]));
  expect(response.status).toBe(201);
  expect(pageWorker.puts.filter(name => /^work\/[0-9a-f]{32}$/.test(name)).length).toBeGreaterThan(0);
  expect([...pageWorker.bucket.keys()].filter(name => name.startsWith("work/"))).toEqual([]);
  const [row] = await f.rows();
  expect(pageWorker.names(row.folder)).toEqual(["index.html", "picture.png"]);
  expect(await f.blobs()).toEqual([]);
}, 30_000);

test("an abandoned upload needs a free place to come back", async () => {
  const f = await fixture();
  const manifest = await manifestOf({ "index.html": "<p>late</p>" });
  const reserve = () => f.as(f.staff).mutation(internal.pages.reserve, { ticket: f.aliceTicket.ref, requestId: "abandoned-upload", entry: "index.html", manifest });
  const { pageId } = await reserve();
  // An upload still in progress keeps the place it has.
  const fill = (count: number) => f.t.run(async ctx => {
    const { _id, _creationTime, ...copy } = (await ctx.db.get(pageId))!;
    for (let index = 0; index < count; index++) await ctx.db.insert("ticketPages", { ...copy, requestId: `published-${crypto.randomUUID()}`, state: "published" });
  });
  await fill(PAGE_LIMITS.maxPagesPerTicket - 1);
  expect((await reserve()).state).toBe("staging");
  await f.t.mutation(internal.pages.abandon, { pageId });
  await fill(1);
  await expect(reserve()).rejects.toThrow("PAGE_LIMIT_REACHED");
});
