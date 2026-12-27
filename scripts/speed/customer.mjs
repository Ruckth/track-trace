// How long a customer waits, on a phone with a slow connection. See docs/ux/customer-speed.md.
// pnpm speed:customer <build folder> [another build folder ...]
// Builds need VITE_CONVEX_URL=http://127.0.0.1:<SPEED_CONVEX_PORT>. Writes only to this checkout's local backend.
// SPEED_SCREEN=computer is a desk computer; SPEED_CPU=4 slows the processor four times.
// The long chat, typing and memory measures (chat-measures.mjs) run only when SPEED_ONLY names them.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { loadavg, tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { chromium } from "playwright";
import sharp from "sharp";
import { anyApi as api } from "convex/server";
import { readPortsFile } from "../worktree-ports.mjs";
import * as stageFile from "../pages/stage.ts";
import * as mediaFile from "../local-media.ts";
import { fileServer, slowLine } from "./slow-line.mjs";
import { cameraFilm, chatMeasures } from "./chat-measures.mjs";

const { trackTraceStage, STAGE_STAFF, STAGE_CUSTOMER } = stageFile.trackTraceStage ? stageFile : stageFile.default;
const { sendSamples } = mediaFile.sendSamples ? mediaFile : mediaFile.default;
const root = process.cwd();
const ports = readPortsFile(root);
assert.ok(ports?.CONVEX_CLOUD_PORT, "Run pnpm agent:setup in an isolated worktree first");
const builds = process.argv.slice(2).map(folder => resolve(folder));
assert.ok(builds.length, "Name at least one build folder");
const rtt = Number(process.env.SPEED_RTT_MS ?? 150), down = Number(process.env.SPEED_DOWN_BPS ?? 1_600_000), up = Number(process.env.SPEED_UP_BPS ?? 750_000);
const runs = Number(process.env.SPEED_RUNS ?? 5);
const only = (process.env.SPEED_ONLY ?? "").split(",").filter(Boolean);
const computer = process.env.SPEED_SCREEN === "computer";
const cpu = Number(process.env.SPEED_CPU ?? 1);
const timeout = Number(process.env.SPEED_TIMEOUT_MS ?? 60_000);
const convexPort = Number(process.env.SPEED_CONVEX_PORT ?? ports.CONVEX_CLOUD_PORT + 100), webPort = convexPort + 1;
const origin = `https://127.0.0.1:${webPort}`;
const convexKey = `http127001${convexPort}`;

const tt = trackTraceStage(root);
const { convex } = tt;
// Another key is a new Project with no past, to compare two backends.
const PROJECT = process.env.SPEED_PROJECT ?? "SPEED";

/** Noise over a gradient compresses like a phone photo, about 200 KB each. */
const photo = async seed => {
  const width = 1440, height = 1080, noise = randomBytes(width * height / 16 * 3);
  const grain = await sharp(noise, { raw: { width: width / 4, height: height / 4, channels: 3 } }).resize(width, height, { kernel: "cubic" }).blur(2).modulate({ hue: seed * 50 }).toBuffer();
  return sharp(grain, { raw: { width, height, channels: 3 } }).webp({ quality: 30 }).toBuffer();
};
const pictures = await Promise.all([1, 2, 3, 4].map(photo));
console.log(`Sample photos: ${pictures.map(picture => Math.round(picture.length / 1024) + " KB").join(", ")}`);
// Photos come from this checkout's own app Worker. Start it first: node scripts/local-worker.mjs app
const worker = `http://127.0.0.1:${ports.UPLOAD_API_PORT}`;
const files = fileServer(async (url, request) => {
  if (!/^\/[mu]\//.test(url.pathname)) return undefined;
  const headers = Object.fromEntries(["if-none-match", "range", "sec-fetch-dest", "sec-fetch-site", "content-type", "x-upload-grant"].flatMap(name => request.headers[name] ? [[name, request.headers[name]]] : []));
  // A photo on its way up.
  let body;
  // A page that closes takes what it was sending with it.
  try { body = ["GET", "HEAD"].includes(request.method) ? undefined : Buffer.concat(await request.toArray()); }
  catch { return { status: 499, headers: {}, body: Buffer.alloc(0) }; }
  const answer = await fetch(worker + url.pathname + url.search, { method: request.method, headers, body: body?.length ? body : undefined });
  // `fetch` has unpacked the answer already, so it must not say that it is packed.
  const kept = [...answer.headers].filter(([name]) => !["connection", "keep-alive", "transfer-encoding", "content-encoding", "content-length"].includes(name));
  return { status: answer.status, headers: Object.fromEntries(kept), body: Buffer.from(await answer.arrayBuffer()) };
});
const filePort = webPort + 1;
await files.listen(filePort);
const line = slowLine({ rtt, down, up });
// TLS adds its own round trip on the web port. The local backend has none, so its line waits for both.
await line.open(webPort, filePort, 1);
await line.open(convexPort, ports.CONVEX_CLOUD_PORT, 2);

let staff, customer, signedAt;
/** A session lasts minutes, and a slow run is longer than that. */
async function signedIn() {
  if (signedAt && Date.now() - signedAt < 60_000) return;
  [staff, customer] = await Promise.all([tt.signIn(STAGE_STAFF), tt.signIn(STAGE_CUSTOMER)]);
  signedAt = Date.now();
}
await signedIn();

async function project() {
  const known = (await convex.query(api.projects.listProjects, { token: staff.token })).find(item => item.key === PROJECT);
  const { _id } = known ?? await convex.mutation(api.projects.createProject, { token: staff.token, name: PROJECT === "SPEED" ? "Speed shop" : `Speed shop ${PROJECT}`, key: PROJECT });
  // A browser test takes the customer out again.
  if (!(await convex.query(api.projects.listProjects, { token: customer.token })).some(item => item._id === _id)) {
    const invite = await convex.mutation(api.identity.createCustomerInvitation, { token: staff.token, projectId: _id, eligibilityConfirmed: true });
    await convex.mutation(api.identity.joinWithInvitation, { token: customer.token, invitation: invite.secret });
  }
  return _id;
}
const projectId = await project();
async function issue(title, { photos = 0, status = "new", replies = 0, projectId: into = projectId } = {}) {
  await signedIn();
  const requestId = crypto.randomUUID();
  const list = Array.from({ length: photos }, (_, index) => new File([pictures[index]], `photo-${index + 1}.webp`, { type: "image/webp" }));
  const upload = list.length ? await convex.mutation(api.uploads.createUploadIntent, { token: customer.token, idempotencyKey: requestId, files: list.map(({ name, size, type }) => ({ name, size, type })) }) : undefined;
  const media = upload ? await sendSamples(upload, list) : [];
  const id = await convex.mutation(api.tickets.createTicket, { token: customer.token, projectId: into, title, description: "The receipt printer stops after the second slip. We restart it and it works for an hour.", media, annotations: [],
    requestId, ...(upload ? { uploadIntentId: upload.intentId, uploadIntentSecret: upload.secret } : {}) });
  for (let index = 0; index < replies; index++) {
    const from = index % 2 ? staff : customer;
    const { version } = await tt.readTicket(staff.token, id);
    await convex.mutation(api.conversations.send, { token: from.token, id, body: `Message ${index + 1} of the conversation about the printer.`, requestId: crypto.randomUUID(), expectedVersion: version, ...(from === staff ? { requestReply: false } : {}) });
  }
  if (status !== "new") {
    const { version } = await tt.readTicket(staff.token, id);
    await convex.mutation(api.tickets.updateTicketStatus, { token: staff.token, id, status, expectedVersion: version });
  }
  return id;
}
/** Archives what an earlier run left, so every run opens the same list. */
for (;;) {
  const { page } = await convex.query(api.tickets.pageTickets, { token: staff.token, projectId, lifecycle: "active", paginationOpts: { numItems: 50, cursor: null } });
  if (!page.length) break;
  for (const row of page) { const { version } = await tt.readTicket(staff.token, row._id); await convex.mutation(api.tickets.archiveTicket, { token: staff.token, id: row._id, expectedVersion: version }); }
}
const rows = {};
for (let index = 1; index <= 3; index++) await issue(`Older issue ${index}`, { status: "done" });
for (let index = 1; index <= 8; index++) await issue(`Cash drawer number ${index}`, { status: "in_progress", replies: 1, photos: index > 3 ? 1 : 0 });
const talk = await issue("Receipt printer stops", { photos: 4, status: "in_progress", replies: 9 });
const asked = await issue("Which printer do you use", { status: "in_progress" });
{
  const { page } = await convex.query(api.tickets.pageTickets, { token: (await tt.signIn(STAGE_STAFF)).token, projectId, lifecycle: "active", paginationOpts: { numItems: 50, cursor: null } });
  rows.talk = talk;
  rows.asked = asked;
  rows.other = page.find(item => item.title === "Cash drawer number 8")._id;
  rows.opened = [asked, talk, ...[8, 7, 6, 5, 4, 3, 2, 1].map(index => page.find(item => item.title === `Cash drawer number ${index}`)._id)];
}
{
  const draft = await convex.mutation(api.asks.saveDraft, { token: staff.token, ticketId: asked, title: "The printer", requestId: crypto.randomUUID(), questions: [
    { id: "q1", prompt: "Which model is it?", answer: "one", required: true, options: [{ id: "o1", label: "Epson TM-T82" }, { id: "o2", label: "Star TSP143" }] },
    { id: "q2", prompt: "When did it start?", answer: "one", required: true, options: [{ id: "o1", label: "Today" }, { id: "o2", label: "This week" }] } ] });
  await convex.mutation(api.asks.send, { token: staff.token, id: draft.id, expectedRevision: draft.revision });
}

// A still scene stands for the camera. It is as large as a phone's video.
const film = join(mkdtempSync(join(tmpdir(), "speed-camera-")), "scene.mjpeg");
writeFileSync(film, await cameraFilm());
const browser = await chromium.launch({ headless: true, args: ["--allow-insecure-localhost", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-video-capture=${film}`, "--enable-precise-memory-info"] });

/** Milliseconds until `ready` holds, counted in the page from the touch in `act`, or else from the page's start or `since` the last touch. */
async function until(page, ready, act, { since = "start" } = {}) {
  await page.evaluate(({ source, touch, since }) => {
    const ready = new Function(`return (${source})`)();
    window.__wait = new Promise(resolve => {
      const count = from => { const look = () => { if (ready()) resolve(performance.now() - from); else requestAnimationFrame(look); }; look(); };
      if (touch) {
        addEventListener("pointerdown", () => count(window.__touch = performance.now()), { once: true, capture: true });
        addEventListener("pointerup", () => { window.__lift = performance.now(); }, { once: true, capture: true });
      }
      else count(since === "touch" ? window.__touch : 0);
    });
  }, { source: String(ready), touch: Boolean(act), since });
  await act?.();
  return Math.round(await page.evaluate(timeout => Promise.race([window.__wait, new Promise((_, reject) => setTimeout(() => reject(new Error("Never ready")), timeout))]), timeout));
}
/** A finger stays down for a moment. */
async function tap(page, selector) {
  const target = page.locator(selector).first();
  await target.scrollIntoViewIfNeeded();
  if (computer) return target.click();
  const box = await target.boundingBox();
  const session = await page.context().newCDPSession(page);
  const point = { x: box.x + Math.min(box.width / 2, 120), y: box.y + box.height / 2 };
  await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
  await new Promise(done => setTimeout(done, 70));
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await session.detach();
}
const list = () => document.querySelectorAll("button[data-ticket-id]").length > 5;
const address = `${origin}/customer?project=${PROJECT}`;
const row = id => `button[data-ticket-id="${id}"]`;
const settle = page => page.waitForTimeout(2500);

async function measure(build, results) {
  files.use(build);
  const note = (name, value) => { (results[name] ??= []).push(value); };
  const wanted = name => !only.length || only.includes(name);
  const open = async (signedIn = true, { slow = cpu } = {}) => {
    // Each page renews its session, so none is shared.
    const session = signedIn ? await tt.signIn(STAGE_CUSTOMER) : null;
    const context = await browser.newContext({ ...computer ? { viewport: { width: 1440, height: 900 } } : { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }, locale: "en-US", ignoreHTTPSErrors: true, permissions: ["camera"] });
    await context.addInitScript(({ session, key }) => {
      localStorage.setItem("ease-pos-tracking-language", "en");
      if (!session || sessionStorage.getItem("speed")) return;
      sessionStorage.setItem(`__convexAuthJWT_${key}`, session.token);
      sessionStorage.setItem(`__convexAuthRefreshToken_${key}`, session.refresh);
      sessionStorage.setItem("speed", "1");
    }, { session, key: convexKey });
    const page = await context.newPage();
    page.setDefaultTimeout(timeout);
    if (slow > 1) await (await context.newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: slow });
    return { context, page };
  };
  const paint = page => page.evaluate(() => new Promise(resolve => {
    const now = performance.getEntriesByName("first-contentful-paint")[0];
    if (now) return resolve(Math.round(now.startTime));
    new PerformanceObserver((entries, observer) => { const entry = entries.getEntriesByName("first-contentful-paint")[0]; if (entry) { observer.disconnect(); resolve(Math.round(entry.startTime)); } }).observe({ type: "paint", buffered: true });
  }));

  if (wanted("sign-in")) {
    const { context, page } = await open(false);
    await page.goto(`${origin}/customer/login`, { waitUntil: "commit" });
    note("Sign-in page: something on screen", await paint(page));
    note("Sign-in page: form ready", await until(page, () => document.querySelector("main h1, main h2") !== null));
    await context.close();
  }
  if (wanted("open")) {
    const { context, page } = await open();
    const before = line.counts.toPhone;
    await page.goto(address, { waitUntil: "commit" });
    note("First visit: something on screen", await paint(page));
    note("First visit: list", await until(page, list));
    note("First visit: KB until the list", Math.round((line.counts.toPhone - before) / 1024));
    // Counted from the start of the page. A build whose rows only count the photos says so with an icon.
    const pictured = await until(page, () => { const seen = [...document.querySelectorAll("img")].filter(image => { const box = image.getBoundingClientRect(); return box.width >= 24 && box.top < innerHeight && box.bottom > 0; }); return seen.length > 0 ? seen.every(image => image.complete && image.naturalWidth) : document.querySelector("li svg.lucide-images") !== null; });
    if (await page.locator("img").count()) note("First visit: pictures in the list", pictured);
    await settle(page);
    await page.reload({ waitUntil: "commit" });
    note("Coming back: something on screen", await paint(page));
    note("Coming back: list", await until(page, list));
    await settle(page);
    await page.goto(`${address}&ticket=${talk}`, { waitUntil: "commit" });
    note("From a link: messages", await until(page, () => document.querySelectorAll("#customer-ticket-detail [data-message-id]").length > 3));
    await context.close();
  }
  if (wanted("issue")) await issueSteps();
  async function issueSteps() {
    const { context, page } = await open();
    await page.goto(address, { waitUntil: "commit" });
    await until(page, list);
    await settle(page);
    const before = line.counts.toPhone;
    note("Open an issue: messages", await until(page, () => document.querySelectorAll("#customer-ticket-detail [data-message-id]").length > 3, () => tap(page, row(talk))));
    note("Open an issue: small pictures", await until(page, () => { const all = [...document.querySelectorAll(`#customer-ticket-detail :is([data-slot="pictures"], [data-media-thumbs]) img`)]; return all.length > 3 && all.every(image => image.complete && image.naturalWidth); }, undefined, { since: "touch" }));
    await settle(page);
    note("Open an issue: KB", Math.round((line.counts.toPhone - before) / 1024));
    // Builds before the photo window show the photos inside the issue.
    const tile = '#customer-ticket-detail :is([data-slot="pictures"] button, button:has([data-media-thumbs]))';
    const chatTop = () => page.evaluate(() => { const box = document.querySelector("#customer-ticket-detail [data-message-id]").getBoundingClientRect(); return box.top; });
    await page.locator(tile).first().scrollIntoViewIfNeeded();
    const top = await chatTop();
    if (computer) {
      // Another row is beside the open issue.
      const other = rows.other;
      await page.evaluate(() => { window.__text = "Cash drawer number 8"; });
      note("Switch to another issue: messages", await until(page, () => document.querySelector("#customer-ticket-detail h2")?.textContent.includes(window.__text) && document.querySelector("#customer-ticket-detail [data-message-id]") !== null, () => tap(page, row(other))));
      await settle(page);
      await page.evaluate(() => { window.__text = "Receipt printer stops"; });
      note("Switch back: messages", await until(page, () => document.querySelector("#customer-ticket-detail h2")?.textContent.includes(window.__text) && document.querySelectorAll("#customer-ticket-detail [data-message-id]").length > 3, () => tap(page, row(talk))));
      await context.close();
      return;
    }
    const large = image => image.complete && image.naturalWidth && image.getBoundingClientRect().width > 300;
    await page.evaluate(source => { window.__large = new Function(`return (${source})`)(); }, String(large));
    note("Open a photo: something to see", await until(page, () => [...document.querySelectorAll("img")].some(window.__large), () => tap(page, tile)));
    note("Open a photo: sharp", await until(page, () => [...document.querySelectorAll("img[src$='/file']")].some(window.__large), undefined, { since: "touch" }));
    // Photos lie over the chat; the box to write in is below them.
    const over = page.locator('[data-slot="chat-layer"] button').first();
    if (await over.count()) await over.tap();
    else if (await page.getByRole("dialog").count()) {
      await page.getByRole("dialog").getByRole("button", { name: /^Close( dialog)?$/ }).tap();
      await page.getByRole("dialog").waitFor({ state: "detached" });
    }
    note("Open and close a photo: px the chat moved", Math.round(Math.abs(await chatTop() - top)));
    const text = `Reply ${randomBytes(4).toString("hex")}`;
    await page.locator("#customer-ticket-detail form textarea").fill(text);
    await page.evaluate(text => { window.__text = text; }, text);
    note("Send a reply: shown", await until(page, () => [...document.querySelectorAll("[data-message-id]")].some(item => item.textContent.includes(window.__text)), () => tap(page, "#customer-ticket-detail form button[type=submit]")));
    await context.close();
    // The reply would push this issue's messages along from run to run.
  }
  if (wanted("questions")) {
    const { context, page } = await open();
    await page.goto(address, { waitUntil: "commit" });
    await until(page, list);
    await settle(page);
    note("Open questions: first one", await until(page, () => document.querySelector("[data-answer-view]")?.textContent.includes("Which model is it?"), () => tap(page, row(asked))));
    await context.close();
  }
  if (wanted("search")) {
    const { context, page } = await open();
    await page.goto(address, { waitUntil: "commit" });
    await until(page, list);
    await settle(page);
    await page.locator("input[type=search], section input").first().focus();
    await page.evaluate(() => addEventListener("keydown", () => dispatchEvent(new Event("pointerdown")), { once: true, capture: true }));
    note("Search: results", await until(page, () => { const rows = [...document.querySelectorAll("button[data-ticket-id]")]; return rows.length > 0 && rows.length < 4 && rows.every(item => /older/i.test(item.textContent)); }, () => page.keyboard.type("older")));
    await context.close();
  }
  const chat = chatMeasures({ computer, open, until, tap, list, row, address, settle, note, line, issue, tt, convex, customerKey: STAGE_CUSTOMER, staffKey: STAGE_STAFF, rows, cpu, only });
  if (wanted("photo")) await chat.photo();
  if (wanted("camera")) await chat.camera();
  for (const name of ["long", "typing", "memory"]) if (only.includes(name)) await chat[name]();
  if (wanted("create")) {
    const { context, page } = await open();
    await page.goto(address, { waitUntil: "commit" });
    await until(page, list);
    await settle(page);
    note("New issue: form", await until(page, () => document.querySelector("#customer-ticket-title, #customer-ticket-description"), () => tap(page, "#customer-new-ticket")));
    const title = `New problem ${randomBytes(4).toString("hex")}`;
    // An older build has a topic field above the words.
    const topic = page.locator("#customer-ticket-title");
    if (await topic.count()) await topic.fill(title);
    await page.locator("#customer-ticket-description").fill(`${title}\nIt started this morning.`);
    await page.waitForTimeout(500);
    await page.evaluate(text => { window.__text = text; }, title);
    note("New issue: sent and open", await until(page, () => document.querySelector("#customer-ticket-detail h2")?.textContent.includes(window.__text), () => tap(page, ".composer-footer button:not([type=button])")));
    note("New issue: ready to add more", await until(page, () => document.querySelector("#customer-ticket-detail form textarea"), undefined, { since: "touch" }));
    await context.close();
    // The first session lasts only minutes.
    const { token } = await tt.signIn(STAGE_STAFF);
    const { page: rows } = await convex.query(api.tickets.pageTickets, { token, projectId, lifecycle: "active", status: "new", paginationOpts: { numItems: 5, cursor: null } });
    for (const made of rows) if (made.title === title) await convex.mutation(api.tickets.archiveTicket, { token, id: made._id, expectedVersion: made.version });
  }
}

const all = builds.map(() => ({})), loads = [];
// Builds take turns, so a busy computer slows them alike. Each goes first as often as the other.
for (let run = 0; run < runs; run++) for (const index of builds.map((_, at) => (at + run) % builds.length)) {
  const build = builds[index];
  loads.push({ run, build: basename(build), load: loadavg()[0], at: new Date().toISOString() });
  try { await measure(build, all[index]); }
  catch (error) { if (process.env.SPEED_DEBUG) await browser.contexts().at(-1)?.pages()[0]?.screenshot({ path: process.env.SPEED_DEBUG }); console.error(`${basename(build)} run ${run + 1}: ${process.env.SPEED_DEBUG ? error.stack.slice(0, 1500) : error.message.split("\n")[0]}`); }
}
await browser.close();
const median = values => {
  if (!values?.length) return undefined;
  const sorted = [...values].sort((a, b) => a - b), half = sorted.length / 2;
  return sorted.length % 2 ? sorted[Math.floor(half)] : Math.round((sorted[half - 1] + sorted[half]) / 2);
};
const names = [...new Set(all.flatMap(result => Object.keys(result)))];
const spread = values => values?.length ? `${Math.min(...values)}–${Math.max(...values)} (${values.length})` : undefined;
const table = names.map(name => ({ name, ...Object.fromEntries(builds.flatMap((build, index) => [[basename(build), median(all[index][name])], [`${basename(build)} spread`, spread(all[index][name])]])) }));
console.log(`Median of ${runs} runs. ${computer ? "Computer" : "Phone"}, processor ${cpu}× slower. Round trip ${rtt} ms, ${down / 1e6} Mbps. Times in ms.`);
console.table(table);
if (process.env.SPEED_OUTPUT) writeFileSync(process.env.SPEED_OUTPUT, JSON.stringify({ date: new Date().toISOString(), screen: computer ? "computer" : "phone", cpu, rtt, down, up, runs, loads, table, all: builds.map((build, index) => ({ build: basename(build), results: all[index] })) }, null, 1));
process.exit(0);
