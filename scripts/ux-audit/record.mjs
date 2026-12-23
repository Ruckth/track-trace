// Records and checks the 10 audited user flows (docs/ux/flow-audit.md). Run: pnpm ux:audit
// Start pnpm dev with an empty UPLOADTHING_TOKEN; seed this checkout first.
// AUDIT_CASES=F1,F3 or F1-phone-th,F3-desktop-en selects cases. AUDIT_OUTPUT
// can point at a new round directory. AUDIT_TIMEOUT_MS is how long a step may take.
// This runner writes only loopback fixtures.
import { mkdir, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { ConvexHttpClient } from "convex/browser";
import { anyApi as api } from "convex/server";
import { readPortsFile } from "../worktree-ports.mjs";
import { pageFormData } from "../../shared/ticket-pages.ts";
import { parsePlanFile } from "../../shared/ticket-steps.ts";
import * as i18n from "../../src/lib/i18n.ts";
import * as questionWords from "../../src/features/questions/question-copy.ts";
import * as staffWords from "../../src/features/questions/staff-question-copy.ts";

const root = process.cwd();
const translate = i18n.translate ?? i18n.default.translate;
const { questionCopy } = questionWords.questionCopy ? questionWords : questionWords.default;
const { staffQuestionCopy } = staffWords.staffQuestionCopy ? staffWords : staffWords.default;
const ports = readPortsFile(root);
assert.ok(ports?.VITE_PORT && ports.CONVEX_CLOUD_PORT && ports.CONVEX_SITE_PORT && ports.UPLOAD_API_PORT,
  "Run pnpm agent:setup in an isolated worktree first");
const baseURL = "http://127.0.0.1:" + ports.VITE_PORT;
const convexURL = "http://127.0.0.1:" + ports.CONVEX_CLOUD_PORT;
function client(token) {
  const local = new ConvexHttpClient(convexURL);
  if (token) local.setAuth(token);
  return local;
}
const convex = {
  query: (fn, { token, ...args }) => client(token).query(fn, args),
  mutation: (fn, { token, ...args }) => client(token).mutation(fn, args),
};
const authSuffix = convexURL.replace(/[^a-zA-Z0-9]/g, "");
const allowedPorts = Object.values(ports).map(String);
const output = resolve(process.env.AUDIT_OUTPUT ?? join(root, "test-results/ux-audit"));
const only = (process.env.AUDIT_CASES ?? "").split(",").filter(Boolean);
const patience = Number(process.env.AUDIT_TIMEOUT_MS ?? 10_000);
const ATTEMPTS = 3;
/** The most activations a flow may need: [desktop, phone]. Raise one only when the flow really asks for more. */
const budgets = { F1: [3, 3], F2: [13, 13], F3: [3, 3], F4: [6, 6], F5: [7, 7], F6: [11, 11], F7: [9, 11], F8: [16, 16], F9: [15, 16], F10: [6, 6] };
const MIN_TARGET = 44;
async function session(identity) {
  const result = await convex.mutation(api.auth.signInLocalFixture, identity).catch(error => {
    throw new Error("Local fixture sign-in failed. Configure and seed this worktree first (docs/ux/flow-audit.md).", { cause: error });
  });
  assert.equal(result.status, "complete");
  return { token: result.tokens.accessToken, refresh: result.tokens.refreshToken };
}
let staff = await session({ email: "owner@local.test" });
let customer = await session({ username: "alice" });
const browser = await chromium.launch({ headless: true, args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
const photos = Object.fromEntries(await (async () => {
  const page = await browser.newPage();
  try {
    return await page.evaluate(() => [
      ["error-screen.png", "#122635", "#e86060", "CHECKOUT ERROR", "Payment terminal offline"],
      ["counter.png", "#233b37", "#4da58e", "SALES COUNTER", "Register 04 • Lobby"],
      ["extra.png", "#253353", "#6086dc", "EXTRA VIEW", "Receipt printer"],
    ].map(([name, bg, accent, heading, detail]) => {
      const canvas = document.createElement("canvas");
      canvas.width = 720;
      canvas.height = 480;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, 720, 480);
      ctx.fillStyle = "#f6f7f9";
      ctx.fillRect(80, 70, 560, 335);
      ctx.fillStyle = accent;
      ctx.fillRect(80, 70, 560, 30);
      ctx.fillRect(122, 275, 220, 54);
      ctx.fillStyle = "#222";
      ctx.font = "bold 38px sans-serif";
      ctx.fillText(heading, 122, 190);
      ctx.font = "26px sans-serif";
      ctx.fillText(detail, 122, 238);
      return [name, canvas.toDataURL("image/png").split(",")[1]];
    }));
  } finally { await page.close(); }
})());

const ref = row => row.projectKey + "-" + String(row.ticketNumber).padStart(4, "0");
const scan = page => page.evaluate(() => {
  const dialog = [...document.querySelectorAll('[role="dialog"],[role="alertdialog"]')].at(-1);
  const scope = dialog ?? document.body;
  // A notice stacked behind another one cannot be pressed until the stack opens.
  const visible = element => element.getBoundingClientRect().width > 0 && !element.closest('[inert], [data-sonner-toast][data-expanded="false"][data-front="false"]');
  const label = element => element?.getAttribute("aria-label") || element?.innerText?.trim().replace(/\s+/g, " ").slice(0, 100) || element?.id || element?.tagName;
  const box = element => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return [x, y, width, height].map(Math.round);
  };
  // What a finger can hit: a label around its field, or the area that a control's ::after adds around it.
  const target = element => {
    const label = element.matches("input, select, textarea") && element.closest("label");
    if (label) return box(label);
    const after = getComputedStyle(element, "::after");
    if (after.content === "none" || after.position !== "absolute" || after.pointerEvents === "none") return box(element);
    const own = element.getBoundingClientRect();
    // Offsets count from inside the border.
    const parent = getComputedStyle(element).position === "static" ? element.offsetParent ?? element : element;
    const around = parent.getBoundingClientRect(), edges = getComputedStyle(parent);
    const [top, right, bottom, left] = ["top", "right", "bottom", "left"]
      .map(side => (parseFloat(after[side]) || 0) + (parseFloat(edges[`border-${side}-width`]) || 0));
    const x = Math.min(own.left, around.left + left), y = Math.min(own.top, around.top + top);
    return [x, y, Math.max(own.right, around.right - right) - x, Math.max(own.bottom, around.bottom - bottom) - y].map(Math.round);
  };
  const focus = document.activeElement;
  return {
    text: scope.innerText.replace(/#invite=[^\s]+/g, "#invite=[redacted]").trim().slice(0, 8000),
    documentWidth: document.documentElement.scrollWidth,
    documentHeight: document.documentElement.scrollHeight,
    visibleDialogCount: [...document.querySelectorAll('[role="dialog"],[role="alertdialog"]')].filter(visible).length,
    dialogBox: dialog ? box(dialog) : null,
    focus: label(focus), focusVisible: focus?.matches(":focus-visible"),
    controls: [...scope.querySelectorAll("button, input:not([type=hidden]), textarea, select, summary, [role=tab]")]
      .filter(element => visible(element) && !element.closest('[aria-hidden="true"]')).slice(0, 75).map(element => [label(element), target(element)]),
    overflow: [...scope.querySelectorAll("div, section")].filter(element => {
      const { overflowX } = getComputedStyle(element);
      return visible(element) && ["scroll", "auto"].includes(overflowX) && element.scrollWidth - element.clientWidth > 2;
    }).slice(0, 10).map(element => [element.getAttribute("aria-label"), element.clientWidth, element.scrollWidth]),
  };
});
const read = id => convex.query(api.tickets.getTicket, { token: staff.token, id });
const searchTitle = (token, title) => convex.query(api.tickets.searchTickets, {
  token, projectId, search: title, lifecycle: "active",
}).then(result => result.matches.find(match => match.title === title));
const projects = await convex.query(api.projects.listProjects, { token: staff.token });
const projectId = projects.find(project => project.key === "POS")?._id;
assert.ok(projectId, "Seed POS fixtures before recording");

async function newStaffTicket(title) {
  const ticket = await convex.mutation(api.tickets.createTextTicket, {
    token: staff.token, projectKey: "POS", title, description: "The register disconnects from the printer after each restart.",
    requestId: crypto.randomUUID(),
  });
  return read(ticket.ticket._id);
}

async function newCustomerFixture(title, status, withMedia) {
  const requestId = crypto.randomUUID();
  const name = "error-screen.png";
  const data = Buffer.from(photos[name], "base64");
  const file = { name, size: data.length, type: "image/png" };
  const files = withMedia ? [file] : [];
  const intent = await convex.mutation(api.uploads.createUploadIntent, {
    token: customer.token, idempotencyKey: requestId, files,
  });
  const media = [];
  if (withMedia) {
    const recorded = { ...file, key: "ux-audit-" + crypto.randomUUID(), url: "https://fixture.invalid/" + name };
    await convex.mutation(api.uploads.recordUploadedFile, {
      callbackToken: "local-only-callback-fixture", intentId: intent.intentId, secret: intent.secret, file: recorded,
    });
    media.push({ key: recorded.key, url: recorded.url, name, type: file.type, size: file.size });
  }
  const ticket = await convex.mutation(api.tickets.createTicket, {
    token: customer.token, projectId, title, description: withMedia
      ? "The terminal stopped accepting payments after the update. The error message is shown in note [1]."
      : "The payment terminal disconnects when I try to pay. Is another screenshot needed?",
    media, annotations: withMedia ? [{ mediaIndex: 0, kind: "point", x: 0.42, y: 0.37, text: "This message appears after tapping Pay." }] : [],
    requestId, uploadIntentId: intent.intentId, uploadIntentSecret: intent.secret,
  });
  const row = await read(ticket);
  if (status !== "new") await convex.mutation(api.tickets.updateTicketStatus, {
    token: staff.token, id: row._id, status, expectedVersion: row.version,
  });
  return read(row._id);
}

async function network(context, useReceipts) {
  await context.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.hostname === "fixture.invalid") {
      const encoded = photos[url.pathname.slice(1)];
      return encoded ? route.fulfill({ contentType: "image/png", body: Buffer.from(encoded, "base64") }) : route.abort();
    }
    if (/^\/api\/uploadthing/.test(url.pathname)) return route.abort();
    if (url.hostname === "127.0.0.1" && allowedPorts.includes(url.port)) return route.continue();
    if (["data:", "blob:"].includes(url.protocol)) return route.continue();
    return route.abort();
  });
  await context.routeWebSocket("**/*", socket => {
    const url = new URL(socket.url());
    if (url.hostname !== "127.0.0.1" || url.port !== String(ports.CONVEX_CLOUD_PORT)) {
      socket.close();
      return;
    }
    const server = socket.connectToServer();
    if (!useReceipts || !url.pathname.endsWith("/sync")) return;
    const intents = new Map();
    socket.onMessage(raw => {
      const message = JSON.parse(String(raw));
      if (message.type === "Mutation" && message.udfPath === "uploads:createUploadIntent") {
        intents.set(message.requestId, message.args[0].files ?? []);
      }
      server.send(raw);
    });
    let incoming = Promise.resolve();
    server.onMessage(raw => {
      incoming = incoming.then(async () => {
        const message = JSON.parse(String(raw));
        const files = message.type === "MutationResponse" && intents.get(message.requestId);
        if (!message.success || !files || message.result.ticketId) return socket.send(raw);
        intents.delete(message.requestId);
        const uploadedFiles = [];
        for (const file of files) {
          const recorded = { ...file, key: "ux-audit-" + crypto.randomUUID(), url: "https://fixture.invalid/" + file.name };
          await convex.mutation(api.uploads.recordUploadedFile, {
            callbackToken: "local-only-callback-fixture", intentId: message.result.intentId, secret: message.result.secret, file: recorded,
          });
          uploadedFiles.push(recorded);
        }
        socket.send(JSON.stringify({ ...message, result: { ...message.result, uploadedFiles } }));
      }).catch(error => {
        console.error("Fixture callback:", error.message);
        socket.close();
      });
    });
  });
}

const short = crypto.randomUUID().slice(0, 6);
const fixtures = {};
async function fixtureFor(flow, key) {
  if (flow === "F3") {
    if (!fixtures.follow) {
      fixtures.follow = {
        active: await newCustomerFixture("Register installation " + short, "in_progress", false),
        resolved: await newCustomerFixture("Printer reconnected " + short, "done", false),
        waiting: await newCustomerFixture("Checkout terminal follow-up " + short, "waiting", true),
      };
    }
    return fixtures.follow;
  }
  if (flow === "F4") return {
    ticket: await newCustomerFixture("Payment terminal disconnect " + key + " " + short, "new", false),
    noQuestion: await newCustomerFixture("Waiting for an update " + key + " " + short, "waiting", false),
  };
  if (flow === "F9") return newCustomerFixture("Receipt prints twice " + key + " " + short, "in_progress", false);
  if (flow === "F5") return [await newStaffTicket("Next queue Ticket " + key + " " + short), await newStaffTicket("Checkout printer stalled " + key + " " + short)];
  if (flow === "F6" || flow === "F7") return newStaffTicket((flow === "F6" ? "Receipt printer needs triage " : "Archive rehearsal ") + key + " " + short);
  if (flow === "F10") {
    const ticket = await newStaffTicket("Split bills in the browser " + key + " " + short);
    await convex.mutation(api.steps.savePlan, { token: staff.token, ticket: ref(ticket),
      ...parsePlanFile({ screens: { parts: { Receipt: ["Design"], "Split bill": [] } }, server: { parts: ["Tax totals"] } }) });
    return ticket;
  }
  return null;
}

/** What an agent sends with `./ticket steps`: progress, a question, and a page to check. */
async function agentWorks(ticket) {
  const send = (target, state, more = {}) => convex.mutation(api.steps.update, { token: staff.token, ticket: ref(ticket), updates: [{ target, state }], ...more });
  const html = `<!doctype html><meta name="viewport" content="width=device-width"><style>body{margin:0;font:15px/1.5 system-ui;background:#eef1f5;color:#1c2430}main{max-width:320px;margin:20px auto;background:#fff;border-radius:12px;padding:20px}p{display:flex;justify-content:space-between;margin:0;padding:6px 8px}#total{font-size:24px;font-weight:700}</style>
    <main><p>Pad thai<span>80</span></p><p>Iced tea<span>35</span></p><p id="tax">Tax 7%<span>8.05</span></p><p id="total">Total<span>123.05</span></p></main>`;
  const response = await fetch(`http://127.0.0.1:${ports.CONVEX_SITE_PORT}/v1/tickets/${ref(ticket)}/pages`, { method: "POST", body: pageFormData("receipt.html", [{ path: "receipt.html", blob: new Blob([html]) }]),
    headers: { Authorization: "Bearer " + staff.token, "Idempotency-Key": crypto.randomUUID(), "X-Ticket-Image-Policy": "v1", "X-Ticket-Page-Audience": "staff" } });
  const { pageId } = await response.json();
  assert.ok(pageId, "The step page was not saved");
  const spot = name => ({ kind: "page", pageId, path: "receipt.html", spot: name });
  await send("screens.design", "done");
  await send("receipt.build", "done");
  await send("receipt.test", "check", { say: "Each guest gets their own total and tax.", links: [spot("total"), spot("tax")] });
  await send("tax-totals.build", "stuck", { question: "Is tax already inside the price?", choices: ["Inside", "On top"] });
}

async function record(flow, device, language, run, attempt) {
  const key = [flow, device, language].join("-");
  [staff, customer] = await Promise.all([
    session({ email: "owner@local.test" }), session({ username: "alice" }),
  ]);
  const fixture = await fixtureFor(flow, key);
  const folder = join(output, flow, device + "-" + language);
  await mkdir(folder, { recursive: true });
  for (const name of await readdir(folder)) {
    if (/^(?:\d\d-.*\.png|steps\.json|(?:flow|staff|invite)\.webm)$/.test(name)) await rm(join(folder, name));
  }
  const phone = device === "phone";
  const viewport = phone ? { width: 390, height: 844 } : { width: 1440, height: 900 };
  const role = Number(flow.slice(1)) < 4 ? "customer" : "staff";
  const context = await browser.newContext({
    viewport, hasTouch: phone, isMobile: phone, deviceScaleFactor: 1,
    locale: language === "th" ? "th-TH" : "en-US",
    recordVideo: { dir: folder, size: viewport },
    permissions: ["clipboard-read", "clipboard-write"],
  });
  await network(context, flow === "F2");
  await context.addInitScript("globalThis.__name = fn => fn");
  await context.addInitScript(({ tokens, language, authSuffix, baseURL }) => {
    if (location.origin !== baseURL) return;
    if (!sessionStorage.getItem("audit-fixture-initialized")) {
      const credentials = location.pathname.startsWith("/staff") ? tokens.staff : tokens.customer;
      sessionStorage.setItem("__convexAuthJWT_" + authSuffix, credentials.token);
      sessionStorage.setItem("__convexAuthRefreshToken_" + authSuffix, credentials.refresh);
      sessionStorage.setItem("audit-fixture-initialized", "1");
    }
    localStorage.setItem("ease-pos-tracking-language", language);
    document.addEventListener("pointerdown", event => {
      if (!document.body) return;
      const dot = document.createElement("div");
      Object.assign(dot.style, {
        position: "fixed", zIndex: "2147483647", pointerEvents: "none", width: "19px", height: "19px",
        border: "2px solid #ea580c", borderRadius: "50%", background: "#fff5", transform: "translate(-50%,-50%)",
        left: event.clientX + "px", top: event.clientY + "px",
      });
      document.body.append(dot);
      setTimeout(() => dot.remove(), 250);
    }, { capture: true, passive: true });
  }, { tokens: { staff, customer }, language, authSuffix, baseURL });
  const entryPage = await context.newPage();
  let page = entryPage;
  const videos = [[entryPage.video(), ["F4", "F9"].includes(flow) ? "staff.webm" : "flow.webm"]];
  function usePage(nextPage) {
    page = nextPage;
    page.setDefaultTimeout(patience);
    page.on("pageerror", error => obs.errors.push(error.message));
  }
  // Words follow the open workspace: customers read their own copy.
  const t = (name, params) => translate(language, name, params, new URL(page.url()).pathname.startsWith("/customer") ? "customer" : "staff");
  const b = (name, opts = {}) => page.getByRole("button", { name: t(name, opts), exact: true }).first();
  const byRef = reference => page.locator("button[data-ticket-id]").filter({
    has: page.getByText(reference, { exact: true }),
  }).or(page.getByRole("button", { name: new RegExp(t("viewTicket", { ticket: reference }) + "[,: ·]", "i") })).first();
  const projectPicker = () => page.getByRole("button", { name: new RegExp("^" + t("chooseProject") + ":") });
  const detailBack = () => b(flow === "F5" && page === entryPage ? "closeDialog" : "detailBack");
  const dialog = () => page.getByRole("dialog").last();
  const obs = { flow, device, language, viewport, attempt, activations: 0, steps: [], notes: {}, errors: [] };
  usePage(entryPage);
  let started = performance.now();
  let captureTime = 0;
  let stepCount = 0;
  function elapsed() { return Math.round(performance.now() - started - captureTime); }
  async function shot(label, note) {
    const time = performance.now();
    const filename = String(++stepCount).padStart(2, "0") + "-" + label + ".png";
    await page.waitForTimeout(Number(process.env.AUDIT_HOLD_MS ?? 600));
    await page.screenshot({ path: join(folder, filename), timeout: patience });
    const state = await scan(page);
    obs.steps.push({ label, filename, note, atMs: Math.round(time - started - captureTime), activations: obs.activations, ...state });
    captureTime += performance.now() - time;
  }
  async function hit(locator, options) {
    obs.activations++;
    if (phone) await locator.tap(options);
    else await locator.click(options);
  }
  async function field(locator, value) {
    if (!await locator.evaluate(element => element === document.activeElement)) await hit(locator);
    await locator.fill(value);
  }
  async function keypress(key) {
    if (["Enter", "Space", "Escape"].includes(key)) obs.activations++;
    await page.keyboard.press(key);
  }
  async function drag(source, target, touch = phone, intoCentre = true) {
    await source.scrollIntoViewIfNeeded();
    const from = await source.boundingBox(), to = await target.boundingBox();
    assert.ok(from && to);
    const x = Math.round(from.x + from.width / 2), y = Math.round(from.y + from.height / 2);
    const dx = Math.round(to.x + to.width / 2);
    const dy = Math.round(to.y + (intoCentre ? to.height / 2 : Math.min(150, to.height / 2)));
    obs.activations++;
    if (!touch) {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(dx, dy, { steps: 27 });
      await page.waitForTimeout(140);
      await page.mouse.up();
      return;
    }
    const cdp = await context.newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await page.waitForTimeout(320);
    for (let i = 1; i <= 20; i++) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: Math.round(x + (dx - x) * i / 20), y: Math.round(y + (dy - y) * i / 20) }] });
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await cdp.detach();
  }
  async function injectFile(name, type, target) {
    obs.activations++;
    await target.evaluate((element, { name, type, base64 }) => {
      const bytes = Uint8Array.from(atob(base64), character => character.charCodeAt(0));
      const data = new DataTransfer();
      data.items.add(new File([bytes], name, { type: "image/png" }));
      if (type === "paste") element.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }));
      else element.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: data }));
    }, { name, type, base64: photos[name] });
  }
  const scrollTo = locator => locator.scrollIntoViewIfNeeded();
  async function inspectFocus(label, locator) {
    if (locator && await locator.count()) await locator.focus();
    await page.keyboard.press("Tab");
    await shot(label, "Keyboard focus probe, outside primary activation and time totals.");
  }
  try {
    await page.goto(baseURL + "/" + role + "?project=POS" + (flow === "F5" ? "&view=board" : ""));
    await b("newTicket").waitFor({ timeout: patience * 2 });
    if (role === "customer") await page.locator("#customer-results-heading").waitFor({ state: "attached" });
    else if (flow === "F5") await page.getByRole(phone ? "button" : "heading", { name: new RegExp("^" + t("new") + "(?:,|$)") }).first().waitFor();
    started = performance.now();
    await shot("start", "Signed-in starting view. Account setup is outside the audited flows.");
    const finish = () => { obs.primary = { activations: obs.activations, milliseconds: elapsed() }; };
    await run({ page, context, videos, usePage, phone, language, t, b, byRef, dialog, fixture, obs, shot, hit, field, keypress, drag, injectFile, scrollTo, inspectFocus, finish, key, projectPicker, detailBack });
    if (!obs.primary) finish();
  } catch (error) {
    obs.failure = String(error.message).slice(0, 1700);
    obs.primary ??= { activations: obs.activations, milliseconds: elapsed() };
    await shot("interrupted", obs.failure).catch(() => {});
  } finally {
    await context.close();
    for (const [video, name] of videos) await rename(await video.path(), join(folder, name));
    await writeFile(join(folder, "steps.json"), JSON.stringify(obs, null, 2));
    console.log(key, JSON.stringify(obs.primary), obs.failure ? "INTERRUPTED " + obs.failure.split("\n")[0] : "", JSON.stringify(obs.notes));
  }
  return obs;
}

/** What the recording proves without anyone looking at it. */
function problems(obs) {
  const [desktop, phone] = budgets[obs.flow];
  const budget = obs.device === "phone" ? phone : desktop;
  const wide = obs.steps.filter(step => step.documentWidth > obs.viewport.width).map(step => step.label);
  const small = obs.device === "phone" ? [...new Set(obs.steps.flatMap(step => step.controls
    .filter(([, [, , width, height]]) => Math.min(width, height) < MIN_TARGET).map(([name, [, , width, height]]) => `${name} (${width}×${height})`)))] : [];
  return [
    obs.failure && "stopped: " + obs.failure.split("\n")[0],
    obs.primary.activations > budget && `${obs.primary.activations} activations, budget ${budget}`,
    obs.errors.length > 0 && "page errors: " + [...new Set(obs.errors)].join("; "),
    wide.length > 0 && "wider than the screen: " + wide.join(", "),
    small.length > 0 && `targets under ${MIN_TARGET}px: ` + small.join(", "),
  ].filter(Boolean);
}

/** Loads both workspaces once, so the first case does not pay for the dev server's cold start. */
async function warmUp() {
  for (const [role, credentials] of [["customer", customer], ["staff", staff]]) {
    const context = await browser.newContext();
    await network(context, false);
    await context.addInitScript(({ token, refresh, authSuffix }) => {
      sessionStorage.setItem("__convexAuthJWT_" + authSuffix, token);
      sessionStorage.setItem("__convexAuthRefreshToken_" + authSuffix, refresh);
      localStorage.setItem("ease-pos-tracking-language", "en");
    }, { ...credentials, authSuffix });
    const page = await context.newPage();
    await page.goto(`${baseURL}/${role}?project=POS`, { timeout: 60_000 });
    await page.getByRole("button", { name: translate("en", "newTicket", {}, role), exact: true }).first().waitFor({ timeout: 60_000 });
    await page.locator("button[data-ticket-id]").first().click({ timeout: 60_000 });
    await page.getByRole("heading", { level: 2 }).first().waitFor({ timeout: 60_000 });
    await context.close();
  }
}

const stepWords = {
  en: { approve: "Approve and start", needs: "Needs you", good: "Looks good", done: total => `All ${total} steps are done` },
  th: { approve: "อนุมัติและเริ่ม", needs: "รอคุณ", good: "ถูกต้อง", done: total => `เสร็จครบ ${total} ขั้นตอน` },
};

const flows = {
  async F1({ page, language, t, b, hit, field, shot, dialog, obs, finish, inspectFocus, key }) {
    const title = language === "th" ? (key.includes("-phone-") ? "เครื่องพิมพ์ใบเสร็จหน้าเคาน์เตอร์ไม่ทำงาน " : "เครื่องพิมพ์ใบเสร็จในร้านไม่ทำงาน ") + short : "Receipt printer unavailable " + key + " " + short;
    await hit(b("newTicket"));
    await shot("details-open", "The composer opens with Project and the Topic field focused.");
    await field(page.locator("#customer-ticket-title"), title);
    await field(page.locator("#customer-ticket-description"), language === "th"
      ? "ใบเสร็จไม่พิมพ์หลังจากปิดเครื่องและเปิดใหม่ในช่วงเช้า"
      : "No receipt prints after restarting the counter this morning.");
    await shot("details-entered", "Topic and description entered. Record the continuation controls.");
    await hit(b("submitTicket"));
    await dialog().waitFor({ state: "hidden" });
    await page.getByRole("heading", { name: title, exact: true }).waitFor();
    const reference = (await page.locator("#customer-ticket-detail nav").innerText()).match(/POS-\d+/)[0];
    finish();
    await shot("confirmation", "The created Ticket opens at once, and a notice says that it was sent.");
    obs.notes = { reference, decisionActivations: 2 };
    await hit(b("detailBack"));
    await page.locator("#customer-ticket-detail").waitFor({ state: "hidden" });
    await shot("return-to-list", "Back to the list, with focus on the new line.");
    obs.notes.focusAfterClose = (await scan(page)).focus;
  },

  async F2({ page, t, b, hit, field, shot, dialog, obs, finish, drag, injectFile, key, inspectFocus, keypress }) {
    const title = "Terminal photo evidence " + key + " " + short;
    await hit(b("newTicket"));
    await shot("details-open");
    await field(page.locator("#customer-ticket-title"), title);
    await b("chooseFiles").waitFor();
    await b("chooseFiles").scrollIntoViewIfNeeded();
    await shot("limits-before-selection", "Limits and choose, paste and drop instructions appear on the media step.");
    const chooser = page.waitForEvent("filechooser");
    await hit(b("chooseFiles"));
    await (await chooser).setFiles({ name: "error-screen.png", mimeType: "image/png", buffer: Buffer.from(photos["error-screen.png"], "base64") });
    await shot("file-chosen");
    await injectFile("counter.png", "paste", dialog().locator('[data-slot="media-upload-dropzone"]'));
    await b("openMedia", { name: "counter.png" }).waitFor();
    await shot("file-pasted", "A synthetic clipboard File event exercises the actual paste handler.");
    await injectFile("extra.png", "drop", dialog().locator('[data-slot="media-upload-dropzone"]'));
    await shot("file-dropped", "A synthetic file drop exercises the actual drop handler.");
    const sortable = page.locator('[data-slot="sortable"] [data-slot="sortable-item"]');
    const order = () => sortable.getByRole("button", { name: /Open .* to add a note/ }).evaluateAll(items => items.map(item => item.getAttribute("aria-label")));
    await b("openMedia", { name: "extra.png" }).waitFor();
    const before = await order();
    await hit(b("reorderFile", { name: "counter.png" }));
    await hit(page.getByRole("button", { name: /Make cover/ }).last());
    await shot("reordered", "The position chooser moves the second file to the cover position.");
    const after = await order();
    obs.notes.reordered = before[0] !== after[0];
    assert.ok(obs.notes.reordered);
    obs.notes.fileOrder = after;
    const grip = sortable.first().locator('[data-slot="sortable-item-handle"]');
    obs.notes.mediaGrip = await grip.evaluate(element => ({ tabIndex: element.tabIndex, role: element.getAttribute("role"), label: element.getAttribute("aria-label"), width: Math.round(element.getBoundingClientRect().width) }));
    await inspectFocus("reorder-keyboard-focus", grip);
    await hit(b("removeFile", { name: "extra.png" }));
    await b("removeFile", { name: "extra.png" }).waitFor({ state: "hidden" });
    await shot("extra-file-removed");
    await hit(b("openMedia", { name: "error-screen.png" }));
    await shot("editor-open", "An image-specific editor opens from the thumbnail.");
    const note = page.getByPlaceholder(t("describeIssue"));
    await hit(dialog().getByRole("button", { name: t("addPin"), exact: true }));
    await shot("pin-mode", "Add note opens the point-placement controls.");
    const surface = dialog().getByRole("button", { name: t("markPoint"), exact: true });
    if (key.includes("-desktop-")) {
      await surface.focus();
      await page.keyboard.press("ArrowRight");
      await shot("pin-keyboard-focus");
      await keypress("Enter");
    } else await hit(surface);
    await note.waitFor();
    await field(note, "This warning appears after tapping Pay.");
    await shot("note-entered");
    await hit(dialog().getByRole("button", { name: t("savePin"), exact: true }));
    await shot("note-saved");
    await hit(dialog().getByRole("button", { name: t("closeDialog"), exact: true }));
    await shot("returned-to-draft", "The media thumbnails return with the note count.");
    await hit(b("submitTicket"));
    await page.getByRole("heading", { name: title, exact: true }).waitFor();
    const created = await searchTitle(customer.token, title);
    assert.ok(created);
    finish();
    await shot("confirmation");
    const persisted = created && await read(created._id);
    assert.equal(persisted?.media.length, 2);
    assert.equal(persisted?.annotations.length, 1);
    obs.notes.reference = ref(created);
    obs.notes.persistedMedia = persisted.media.map(item => item.name);
    obs.notes.persistedNotes = persisted.annotations.map(item => item.text);
  },

  async F3({ page, t, b, byRef, hit, field, shot, fixture, obs, finish, scrollTo, inspectFocus, detailBack }) {
    // Every state is on the home list; an older one is one search away.
    const search = page.getByLabel(t("customerQueueSearch"), { exact: true });
    for (const [item, label] of [[fixture.active, "working"], [fixture.resolved, "fixed"]]) {
      if (!await byRef(ref(item)).isVisible()) await field(search, ref(item));
      await byRef(ref(item)).waitFor();
      await shot(label + "-issue");
    }
    if (await search.count() && await search.inputValue()) await field(search, "");
    const reference = ref(fixture.waiting);
    await byRef(reference).waitFor();
    await shot("your-turn");
    await hit(byRef(reference));
    await page.getByRole("heading", { name: fixture.waiting.title, exact: true }).waitFor();
    await shot("detail-top");
    const media = page.locator("summary").filter({ hasText: t("detailMedia", { count: 1 }) }).last();
    if (!await media.evaluate(summary => summary.parentElement.open)) await hit(media);
    const fileNote = page.getByText("This message appears after tapping Pay.", { exact: true }).last();
    if (!(await fileNote.isVisible())) {
      const notes = page.getByRole("button", { name: new RegExp("^" + t("commentsOnMedia")) }).last();
      if (await notes.count() && await notes.getAttribute("aria-expanded") === "false") await hit(notes);
    }
    await scrollTo(fileNote);
    await shot("description-and-file-note");
    const history = b("detailHistory");
    await hit(history);
    await scrollTo(page.locator(`[id="${await history.getAttribute("aria-controls")}"] li`).last());
    await shot("expanded-history");
    finish();
    await hit(detailBack());
    await byRef(reference).waitFor();
    await shot("close-focus-return");
    obs.notes = { reference, focusAfterClose: (await scan(page)).focus };
    await inspectFocus("keyboard-focus", byRef(reference));
  },

  async F4({ page, context, videos, usePage, t, b, byRef, fixture, hit, field, shot, obs, finish, scrollTo, detailBack }) {
    const reference = ref(fixture.ticket);
    const question = "What error code appears on the payment terminal after you tap Pay?";
    const reply = "The terminal shows E104 after I tap Pay. Restarting it did not help.";
    await hit(byRef(reference));
    await shot("staff-ticket-open");
    const requestField = page.getByLabel(t("replyLabel"), { exact: true });
    await field(requestField, question);
    await hit(page.getByLabel(t("threadRequestReply"), { exact: true }));
    await shot("staff-request-written");
    await hit(b("sendReply"));
    await shot("staff-request-held");
    // A staff reply waits five seconds before the customer reads it.
    await page.getByText(t("questionSent"), { exact: true }).waitFor({ timeout: 8000 });
    await shot("staff-request-sent");
    assert.equal((await read(fixture.ticket._id)).status, "waiting");

    const staffActivations = obs.activations;
    const customerPage = await context.newPage();
    videos.push([customerPage.video(), "flow.webm"]);
    usePage(customerPage);
    await customerPage.goto(baseURL + "/customer?project=POS");
    await byRef(reference).waitFor();
    await shot("customer-home");
    await hit(byRef(reference));
    await customerPage.locator("[data-message-id]").getByText(question, { exact: true }).first().waitFor();
    await shot("customer-request-visible");
    // The line opens the issue with the reply box ready.
    const replyField = customerPage.getByLabel(t("replyLabel"), { exact: true });
    await replyField.and(customerPage.locator(":focus")).waitFor();
    await field(replyField, reply);
    await shot("customer-reply-written");
    await hit(b("sendReply"));
    await customerPage.getByText(t("replySent"), { exact: true }).first().waitFor();
    await shot("customer-reply-sent");
    const customerActivations = obs.activations - staffActivations;

    usePage(page);
    await page.bringToFront();
    const staffReply = page.getByText(reply, { exact: true }).first();
    await staffReply.waitFor();
    await scrollTo(staffReply);
    await shot("staff-reply-in-conversation");
    finish();
    const persisted = await read(fixture.ticket._id);
    assert.ok(persisted.latestReply?.answeredCustomerRequest);
    obs.notes = { reference, staffActivations, customerActivations, finalStatus: persisted.status };
    usePage(customerPage);
    await hit(detailBack());
    // Out of "Your turn", and the row begins with the customer's own words.
    await customerPage.locator("[data-ticket-row]").filter({ hasText: reference }).getByText(t("feedLatestReply", { name: t("threadYou"), reply }), { exact: true }).waitFor();
    await shot("answered-ticket-status");
    const fallback = byRef(ref(fixture.noQuestion));
    await fallback.waitFor();
    await shot("waiting-without-question-list");
    await hit(fallback);
    await customerPage.getByRole("heading", { name: fixture.noQuestion.title, exact: true }).waitFor();
    await shot("waiting-without-question-detail");
    await replyField.and(customerPage.locator(":focus")).waitFor();
    const updateText = "The issue still happens after every restart. What else would help?";
    await field(replyField, updateText);
    await hit(b("sendReply"));
    await customerPage.getByText(t("replySent"), { exact: true }).first().waitFor();
    assert.ok((await read(fixture.noQuestion._id)).latestReply?.answeredCustomerRequest);
    await shot("waiting-update-sent");
  },

  async F5({ page, t, b, byRef, fixture, hit, shot, obs, finish, drag, phone, language, inspectFocus, detailBack }) {
    const [nextTicket, ticket] = fixture;
    const reference = ref(ticket), nextRef = ref(nextTicket);
    await byRef(reference).waitFor();
    await shot("board-with-target");
    await hit(byRef(reference));
    await shot("ticket-open");
    const primary = page.getByRole("dialog").getByRole("button", { name: t("queueAcknowledge") + " · " + reference, exact: true });
    await hit(primary);
    const undo = () => page.getByRole("button", { name: t("undo"), exact: true }).filter({ visible: true }).last();
    await undo().waitFor();
    assert.equal((await read(ticket._id)).status, "acknowledged");
    await shot("status-changed-button");
    const undoBox = await undo().boundingBox();
    obs.notes.undoTarget = [Math.round(undoBox.width), Math.round(undoBox.height)];
    await hit(undo());
    await shot("status-undone");
    assert.equal((await read(ticket._id)).status, "new");
    await hit(detailBack());
    await byRef(reference).waitFor();
    await shot("board-context-returned");
    obs.notes.focusAfterClose = (await scan(page)).focus;
    const grip = b("dragTicket", { ticket: reference });
    if (!phone && await grip.count()) {
      const lane = page.locator("[data-slot=kanban-column]").filter({ has: page.getByRole("heading", { name: t("inProgress"), exact: true }) });
      await drag(grip, lane, false, false);
      await undo().waitFor();
      assert.equal((await read(ticket._id)).status, "in_progress");
      await shot("drag-to-in-progress");
    } else {
      const direct = page.getByRole("button", { name: t("movedTo", { ticket: reference, status: t("inProgress") }), exact: true });
      if (await direct.count()) {
        await shot("phone-status-choices");
        await hit(direct);
        obs.notes.alternateStatusActivations = 1;
      } else {
        await hit(page.getByRole("button", { name: language === "th" ? "ย้าย " + reference + " ไปสถานะอื่น" : "Move " + reference + " to another status", exact: true }));
        await shot("phone-status-choices");
        await hit(page.getByRole("menuitemradio", { name: t("inProgress"), exact: true }));
        obs.notes.alternateStatusActivations = 2;
      }
      await undo().waitFor();
      assert.equal((await read(ticket._id)).status, "in_progress");
      await shot("phone-status-moved");
    }
    await hit(undo());
    await shot("alternate-move-undone");
    await hit(byRef(nextRef));
    await page.getByRole("heading", { name: nextTicket.title, exact: true }).waitFor();
    await shot("next-ticket");
    finish();
    obs.notes.reference = reference;
    obs.notes.nextReference = nextRef;
    if (phone) await hit(detailBack());
    await inspectFocus("keyboard-focus", phone ? page.getByRole("group", { name: t("boardStatusTabs") }).getByRole("button").first() : page.getByRole("dialog").getByRole("heading", { name: nextTicket.title, exact: true }));
  },

  async F6({ page, t, b, byRef, fixture, hit, field, shot, obs, finish }) {
    const reference = ref(fixture);
    await hit(byRef(reference));
    await shot("ticket-open");
    const editUrgency = page.getByRole("button", { name: /^Edit urgency/ });
    await hit(editUrgency);
    const input = page.getByRole("spinbutton", { name: t("urgencyScore"), exact: true });
    await field(input, "0");
    assert.equal(await b("saveUrgency").isDisabled(), true);
    await shot("zero-rejected-inline");
    assert.equal((await read(fixture._id)).urgencyScore, undefined);
    await field(input, "64");
    await hit(b("saveUrgency"));
    await input.waitFor({ state: "hidden" });
    await shot("urgency-saved");
    await hit(b("edit"));
    const desc = page.getByRole("textbox", { name: t("description"), exact: true });
    await field(desc, "Discard this test edit.");
    await hit(b("cancel"));
    await shot("discard-question");
    await hit(page.getByRole("alertdialog").getByRole("button", { name: t("discardChanges"), exact: true }));
    await desc.waitFor({ state: "hidden" });
    await shot("description-cancelled");
    assert.equal((await read(fixture._id)).description, fixture.description);
    await hit(b("edit"));
    const revised = "Disconnects every morning after the 8 a.m. restart. The second register still prints.";
    await field(desc, revised);
    await shot("description-edit-form");
    await hit(b("save"));
    await desc.waitFor({ state: "hidden" });
    await shot("description-saved");
    await hit(page.getByRole("button", { name: t("copy") + " " + reference, exact: true }));
    await page.getByRole("status").filter({ hasText: t("ticketCopied") }).waitFor();
    finish();
    await shot("number-copied");
    const persisted = await read(fixture._id);
    obs.notes = { reference, persistedUrgency: persisted.urgencyScore, clipboard: await page.evaluate(() => navigator.clipboard.readText()) };
    assert.equal(persisted.urgencyScore, 64);
    assert.equal(persisted.description, revised);
    assert.equal(obs.notes.clipboard, reference);
  },

  async F7({ page, t, b, byRef, fixture, hit, shot, obs, finish, phone }) {
    const reference = ref(fixture);
    await hit(byRef(reference));
    await shot("ticket-open");
    await hit(b("detailActions"));
    const archive = b("archiveAction");
    const confirm = page.getByRole("alertdialog");
    await hit(archive);
    await confirm.waitFor();
    obs.notes.confirmation = await confirm.getByText(t("archiveConfirm"), { exact: true }).innerText();
    await shot("archive-confirmation");
    await hit(confirm.getByRole("button", { name: t("cancel"), exact: true }));
    await confirm.waitFor({ state: "hidden" });
    await shot("archive-cancelled");
    await hit(archive);
    await hit(confirm.getByRole("button", { name: t("archiveAction"), exact: true }));
    await page.getByText(reference + " · " + t("ticketArchived"), { exact: true }).waitFor();
    if (await b("detailBack").isVisible()) {
      await shot("archived-detail-remains-open");
      await hit(b("detailBack"));
    }
    await page.waitForURL(url => !url.searchParams.has("ticket"));
    await byRef(reference).waitFor({ state: "hidden" });
    await shot("archived-active-list");
    if (phone) {
      await hit(b("queueMore"));
      await hit(page.getByRole("menuitemradio", { name: t("archive"), exact: true }));
    } else {
      await hit(page.getByRole("button", { name: "Show archived", exact: true }));
    }
    await page.getByRole("heading", { level: 1, name: t("archive"), exact: true }).waitFor();
    await byRef(reference).waitFor();
    await shot("archive-list");
    await hit(page.getByRole("button", { name: t("restore") + " · " + reference, exact: true }));
    await page.getByText(reference + " · " + t("ticketRestored"), { exact: true }).waitFor();
    await shot("restore-notice");
    if (phone) await hit(b("detailBack"));
    else await hit(page.getByRole("button", { name: "Show archived", exact: true }));
    await byRef(reference).waitFor();
    finish();
    await byRef(reference).scrollIntoViewIfNeeded();
    await shot("restored-active-list");
    obs.notes.reference = reference;
    obs.notes.restoredLifecycle = (await read(fixture._id)).lifecycle;
    assert.equal(obs.notes.restoredLifecycle, "active");
  },

  async F8({ page, context, videos, usePage, t, b, hit, field, shot, dialog, obs, finish, projectPicker, phone }) {
    const key = "UX" + crypto.randomUUID().slice(0, 5).toUpperCase();
    const projectName = "Airport kiosk " + key;
    await hit(projectPicker());
    await shot("project-menu");
    await hit(page.getByRole("menuitemradio", { name: /\(APP\)$/ }));
    await page.waitForURL(url => url.searchParams.get("project") === "APP");
    await shot("switched-project");
    const projectTools = () => phone ? projectPicker() : page.getByRole("button", { name: "Manage Project", exact: true });
    await hit(projectTools());
    await hit(page.getByRole("menuitem", { name: t("newProject"), exact: true }));
    await shot("create-project-form");
    await field(dialog().getByText(t("projectName"), { exact: true }).locator("..").locator("input"), projectName);
    const keyInput = dialog().getByText(t("projectKey"), { exact: true }).locator("..").locator("input");
    await field(keyInput, "POS");
    await hit(b("createProject"));
    await page.getByText(t("projectKeyTaken"), { exact: true }).waitFor();
    await shot("duplicate-key-error");
    await field(keyInput, key);
    await hit(b("createProject"));
    await dialog().waitFor({ state: "hidden" });
    await page.waitForURL(url => url.searchParams.get("project") === key);
    await shot("project-created-and-selected");
    await hit(projectTools());
    await hit(page.getByRole("menuitem", { name: t("projectMembers"), exact: true }));
    await dialog().getByText(t("noMembers"), { exact: true }).waitFor();
    await shot("members-empty");
    await hit(dialog().getByLabel(t("confirmCustomerEligibility"), { exact: true }));
    // The link contains a disposable credential. Mask it in video, screenshots and DOM evidence.
    await page.addStyleTag({ content: "output { font-size: 0 !important } output::before { content: 'Single-use invitation link'; font-size: 12px }" });
    await hit(b("createInviteLink"));
    const link = await dialog().locator("output").innerText();
    await shot("invite-link-created");
    const invite = await context.newPage();
    videos.push([invite.video(), "invite.webm"]);
    usePage(invite);
    await invite.goto(link);
    await b("joinAction").waitFor();
    await shot("customer-invitation");
    await invite.evaluate(message => {
      const observe = () => {
        if (document.body.innerText.includes(message)) document.documentElement.dataset.invitationUsed = "true";
      };
      new MutationObserver(observe).observe(document.body, { childList: true, characterData: true, subtree: true });
    }, t("inviteUsed"));
    await hit(b("joinAction"));
    await invite.waitForURL(url => url.pathname === "/customer" && url.searchParams.get("project") === key);
    await shot("customer-project-joined");
    const falseUsedNotice = await invite.locator("html").getAttribute("data-invitation-used") === "true";
    assert.equal(falseUsedNotice, false);
    usePage(page);
    await page.bringToFront();
    const remove = dialog().getByRole("button", { name: /Remove Alice/i });
    await remove.waitFor();
    await shot("member-added");
    await hit(remove);
    const confirm = page.getByRole("alertdialog");
    await confirm.waitFor();
    await shot("confirm-removal");
    await hit(confirm.getByRole("button", { name: "Remove member", exact: true }));
    await remove.waitFor({ state: "hidden" });
    finish();
    await shot("member-removed");
    obs.notes = { project: key, falseUsedNotice, addition: "Single-use invitation redeemed by the existing customer account." };
  },

  async F9({ page, context, videos, usePage, byRef, fixture, hit, field, shot, obs, finish, scrollTo, language, phone }) {
    const reference = ref(fixture);
    const staffCopy = staffQuestionCopy[language], copy = questionCopy[language];
    const named = (scope, role, name) => scope.getByRole(role, { name, exact: true });
    await hit(byRef(reference));
    await hit(named(page, "button", staffCopy.questions).first());
    const editor = named(page, "dialog", staffCopy.editorTitle(reference));
    await named(editor, "textbox", staffCopy.questionN(1)).waitFor();
    await shot("staff-editor-new");
    await field(named(editor, "textbox", staffCopy.questionN(1)), "What should the till print?");
    await field(named(editor, "textbox", staffCopy.optionN(1)), "One copy");
    await field(named(editor, "textbox", staffCopy.optionN(2)), "Ask first");
    await hit(named(editor, "button", staffCopy.recommendN(1)));
    await hit(named(editor, "button", staffCopy.exampleN(1)));
    await page.keyboard.type("Sale → Print → One copy");
    await hit(named(editor, "button", staffCopy.exampleN(2)));
    await page.keyboard.type("Sale → Ask → Print");
    await shot("staff-question-written");
    await hit(named(editor, "button", staffCopy.addQuestion));
    await field(named(editor, "textbox", staffCopy.questionN(2)), "Anything else on the receipt?");
    await hit(named(editor, "button", staffCopy.write));
    await hit(named(editor, "checkbox", staffCopy.required));
    await editor.getByRole("status").filter({ hasText: staffCopy.saved }).waitFor();
    if (phone) await hit(named(editor, "button", staffCopy.preview));
    await shot("staff-preview");
    await hit(named(editor, "button", staffCopy.send));
    await editor.waitFor({ state: "hidden" });
    await shot("staff-questions-sent");
    assert.equal((await read(fixture._id)).status, "waiting");
    const staffActivations = obs.activations;

    const customerPage = await context.newPage();
    videos.push([customerPage.video(), "flow.webm"]);
    usePage(customerPage);
    await customerPage.goto(baseURL + "/customer?project=POS");
    const turn = customerPage.locator(`[data-turn-row][data-ticket-row="${fixture._id}"]`);
    await turn.waitFor();
    await scrollTo(turn);
    await shot("customer-your-turn");
    await hit(turn.locator(`[data-ticket-id="${fixture._id}"]`));
    const view = customerPage.locator("[data-answer-view]");
    await view.getByRole("heading", { name: "What should the till print?", exact: true }).waitFor();
    await shot("customer-question");
    await hit(view.locator("label[data-slot=choice]").filter({ hasText: "One copy" }));
    await view.getByRole("heading", { name: "Anything else on the receipt?", exact: true }).waitFor();
    await field(view.getByRole("textbox"), "Add the tax ID.");
    await shot("customer-written-answer");
    await hit(named(view, "button", copy.send));
    await view.getByText(copy.sent, { exact: true }).waitFor();
    await shot("customer-sent");
    const customerActivations = obs.activations - staffActivations;

    usePage(page);
    await page.bringToFront();
    const answer = page.locator("[data-chosen]").first();
    await answer.waitFor();
    await scrollTo(answer);
    await shot("staff-answer-arrived");
    finish();
    assert.ok((await read(fixture._id)).latestReply?.answeredCustomerRequest);
    obs.notes = { reference, staffActivations, customerActivations };
  },

  async F10({ page, t, byRef, language, fixture, hit, shot, obs, finish }) {
    const words = stepWords[language];
    const steps = page.locator('[data-slot="ticket-steps"]');
    await byRef(ref(fixture)).waitFor();
    await shot("list-shows-the-plan");
    await hit(byRef(ref(fixture)));
    await steps.getByRole("button", { name: words.approve }).waitFor();
    await shot("plan-to-approve");
    await hit(steps.getByRole("button", { name: words.approve }));
    await agentWorks(fixture);
    const tab = steps.getByRole("button", { name: `2 ${words.needs}` });
    await tab.waitFor();
    await shot("map-and-two-things-wait");
    await hit(tab);
    await shot("question");
    await hit(steps.getByRole("button", { name: "On top", exact: true }));
    await steps.frameLocator("iframe").locator("#total:target").waitFor();
    await shot("page-to-check");
    await hit(steps.getByRole("button", { name: words.good }));
    await steps.locator("[data-cell]").first().waitFor();
    await shot("map-after-both");
    for (const target of ["screens", "server"]) await convex.mutation(api.steps.update, { token: staff.token, ticket: ref(fixture), updates: [{ target, state: "done" }] });
    await steps.getByText(words.done(14)).waitFor();
    await hit(page.getByRole("button", { name: `${t("queueResolve")} · ${ref(fixture)}` }).last());
    await page.getByRole("button", { name: `${t("detailStatus")} · ${t("done")} · ` }).first().waitFor();
    finish();
    await shot("resolved");
    obs.notes = { status: (await read(fixture._id)).status };
  },
};

const lines = ["| Case | Attempts | Activations | Seconds | Problems |", "|---|---:|---:|---:|---|"];
try {
  await warmUp();
  for (const [flow, run] of Object.entries(flows)) {
    for (const language of (["F1", "F3", "F5", "F9", "F10"].includes(flow) ? ["en", "th"] : ["en"])) {
      for (const device of ["desktop", "phone"]) {
        const key = [flow, device, language].join("-");
        if (only.length && !only.includes(key) && !only.includes(flow)) continue;
        let obs, found = [], attempt = 0;
        try {
          // A busy computer can stop any step, so only a time-out earns another try. The summary shows how many it took.
          do obs = await record(flow, device, language, run, ++attempt);
          while (/Timeout .* exceeded/.test(obs.failure ?? "") && attempt < ATTEMPTS);
          found = problems(obs);
        } catch (error) { found = ["stopped: " + error.message.split("\n")[0]]; }
        if (found.length) process.exitCode = 1;
        lines.push(`| ${key} | ${attempt} | ${obs?.primary.activations ?? "–"} | ${obs ? (obs.primary.milliseconds / 1000).toFixed(1) : "–"} | ${found.join("<br>").replaceAll("|", "\\|") || "none"} |`);
      }
    }
  }
} finally {
  await browser.close();
  await mkdir(output, { recursive: true });
  await writeFile(join(output, "summary.md"), lines.join("\n") + "\n");
  console.log("\n" + lines.join("\n"));
}
