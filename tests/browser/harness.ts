// Shared browser fixtures: local-only sessions, instrumented draft resources
// and blocked provider traffic. Used by the workflow suite and exploration.
import { chromium, type Browser, type BrowserContext, type BrowserContextOptions, type Locator, type Page } from "playwright";
import { readFileSync } from "node:fs";
import sharp from "sharp";
import { test as nodeTest } from "node:test";
import { ConvexHttpClient } from "convex/browser";
import { getFunctionName, type FunctionArgs, type FunctionReference, type FunctionReturnType } from "convex/server";
import { convexToJson, jsonToConvex, type JSONValue } from "convex/values";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { sendSamples } from "../../scripts/local-media";
import { loadPorts } from "../../scripts/worktree-ports.mjs";
import { translations, translate, type Audience } from "../../src/lib/i18n";
import { capture, newContext, recordChromium, redact } from "../../scripts/browser-evidence";

export const baseURL = process.env.BROWSER_BASE_URL!;
const fixture = JSON.parse(process.env.BROWSER_FIXTURE!) as { accessTokens: string[]; tickets: Id<"tickets">[]; projects: { id: Id<"projects">; key: string }[] };
// Seeded fixture sessions as access tokens (staff, Alice, Bob), for direct API checks.
export const seed = { sessions: fixture.accessTokens, tickets: fixture.tickets, projects: fixture.projects };
for (const session of seed.sessions) redact(session);
const convexUrl = `http://127.0.0.1:${loadPorts().CONVEX_CLOUD_PORT}`;
type WithToken<F extends FunctionReference<"query" | "mutation" | "action">> = FunctionArgs<F> & { token?: string };
/** A per-call client: the `token` field is removed and sent as the Convex Auth JWT. */
function client(token?: string) {
  const result = new ConvexHttpClient(convexUrl);
  if (token) result.setAuth(token);
  return result;
}
export const convex = {
  query: async <F extends FunctionReference<"query">>(ref: F, { token, ...args }: WithToken<F>) => await client(await fresh(token)).query(ref, args as FunctionArgs<F>),
  mutation: async <F extends FunctionReference<"mutation">>(ref: F, { token, ...args }: WithToken<F>) => await client(await fresh(token)).mutation(ref, args as FunctionArgs<F>),
  action: async <F extends FunctionReference<"action">>(ref: F, { token, ...args }: WithToken<F>) => await client(await fresh(token)).action(ref, args as FunctionArgs<F>),
};
const people = [{ email: "owner@local.test" }, { username: "alice" }, { username: "bob" }] as const;
/** Whose sign-in a token of `seed` is, also after it was replaced. */
const owners = new Map<string, number>();
const renewing = new Map<number, Promise<void>>();
/**
 * The library keeps the 100 newest sessions of a person, and a full suite opens more pages than that.
 * So each test file signs in for itself. Such a token lives for a minute, so one that is nearly over is replaced.
 */
async function renew(at: number) {
  const result = await client().mutation(api.auth.signInLocalFixture, people[at]);
  if (result.status !== "complete") throw new Error(`fixture sign-in failed: ${JSON.stringify(result)}`);
  const token = result.tokens.accessToken;
  redact(token);
  owners.set(token, at);
  seed.sessions[at] = token;
}
const expiresAt = (token: string) => (JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()) as { exp: number }).exp * 1000;
/** A token of `seed` that still works for a while, for whoever the given one belongs to. Any other token comes back as it is. */
export async function fresh<T extends string | undefined>(token: T) {
  const at = token === undefined ? undefined : owners.get(token);
  if (at === undefined) return token;
  if (expiresAt(seed.sessions[at]) < Date.now() + 30_000) {
    if (!renewing.has(at)) renewing.set(at, renew(at).finally(() => renewing.delete(at)));
    await renewing.get(at);
  }
  return seed.sessions[at];
}
for (const at of people.keys()) await renew(at);
/** A new fixture session for one page. */
export const signIn = (who: { email: string } | { username: string }) => client().mutation(api.auth.signInLocalFixture, who);
/**
 * `page check` and `pnpm speed:customer` keep a sample Project on a backend where they ran.
 * These tests count Projects, so its customer leaves it; the next run invites them again.
 */
for (const project of (await convex.query(api.projects.listProjects, { token: seed.sessions[0] })).filter(item => item.key === "SHOP" || item.key === "SPEED")) {
  for (const { customerId } of await convex.query(api.projects.listProjectMembers, { token: seed.sessions[0], projectId: project._id })) {
    await convex.mutation(api.projects.removeProjectMember, { token: seed.sessions[0], projectId: project._id, customerId });
  }
}
/** Only the local evidence runner can read synthetic proof email and prepare Google fixtures. */
export function localIdentityAdmin() {
  const file = new URL("../../.convex/local/default/config.json", import.meta.url);
  const config = JSON.parse(readFileSync(file, "utf8")) as { deploymentName: string; adminKey: string; ports: { cloud: number } };
  if (!/^anonymous-[a-z0-9-]+$/.test(config.deploymentName)
    || convexUrl !== `http://127.0.0.1:${config.ports.cloud}` || !config.adminKey) throw new Error("Local identity fixture required");
  return async <F extends FunctionReference<"query" | "mutation", "internal">>(ref: F, args: FunctionArgs<F>) => {
    const path = getFunctionName(ref);
    const response = await fetch(`${convexUrl}/api/function`, {
      method: "POST", redirect: "error",
      headers: { "Content-Type": "application/json", Authorization: `Convex ${config.adminKey}` },
      body: JSON.stringify({ path, args: convexToJson(args), format: "convex_encoded_json" }),
    });
    if (!response.ok) throw new Error(`Local fixture request failed for ${path}`);
    const result = await response.json() as { status: string; value?: JSONValue };
    if (result.status !== "success" || result.value === undefined) throw new Error(`Local fixture result failed for ${path}`);
    return jsonToConvex(result.value) as FunctionReturnType<F>;
  };
}
export const LOCAL_CUSTOMER_PASSWORD = "local customer passphrase";
/** Convex Auth's browser storage keys, namespaced by the deployment URL. */
export function authStorageKeys(url = convexUrl) {
  const suffix = url.replace(/[^a-zA-Z0-9]/g, "");
  return { jwt: `__convexAuthJWT_${suffix}`, refresh: `__convexAuthRefreshToken_${suffix}` };
}
export async function launch() {
  const browser = await chromium.launch({ headless: true, args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] });
  recordChromium(browser.version());
  return browser;
}
/**
 * One lazily launched browser per test file. Node's runner skips `after` hooks
 * when --test-name-pattern filters out every test in a file, so launching in
 * `before` would leave Chromium (and the run) hanging.
 */
export function suiteBrowser() {
  let browser: Promise<Browser> | undefined;
  return { get: () => browser ??= launch(), close: async () => { if (browser) await (await browser).close(); } };
}

/** A file on its way to the app Worker. `open` stops them; a test that needs one lets it through with its own route. */
export const isUpload = (url: URL) => url.pathname.startsWith("/u/");
export const picture = new File([new Uint8Array(await sharp({ create: { width: 320, height: 240, channels: 3, background: "#8ab" } }).png().toBuffer())], "picture.png", { type: "image/png" });
/** Stores real files on this computer's app Worker and gives back what a Ticket or message needs. */
export async function stored(token: string, files: File[]) {
  const upload = await convex.mutation(api.uploads.createUploadIntent, { token, idempotencyKey: crypto.randomUUID(), files: files.map(({ name, size, type }) => ({ name, size, type })) });
  return { media: await sendSamples(upload, files), uploadIntentId: upload.intentId, uploadIntentSecret: upload.secret };
}

export type Language = "en" | "th";
export type DraftStats = { created: string[]; revoked: string[]; streams: string[]; stops: string[]; aborts: number };
declare global { interface Window { draftStats: DraftStats } }
/** The heading of a shared Disclosure. Pass open: true to match only while it is unfolded. */
export function disclosure(scope: Page | Locator, title: string, { open = false } = {}) {
  return scope.locator(open ? "details[open] > summary" : "summary").filter({ hasText: new RegExp(`^\\s*${title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`) });
}
/** The details over the chat of a customer's issue; opens them when they are closed. */
export async function openDetails(page: Page) {
  const details = page.locator('[data-slot="chat-layer"]');
  if (!await details.count()) await page.locator("[data-issue-details]").click();
  await details.waitFor();
  return details;
}
/** Opens a part of those details by its title and returns it. */
export async function openDetailsPart(page: Page, title: string) {
  const details = await openDetails(page);
  const summary = disclosure(details, title);
  await summary.click();
  return summary.locator("xpath=..");
}
export async function closeDetails(page: Page) {
  const details = page.locator('[data-slot="chat-layer"]');
  await details.locator("button").first().click();
  await details.waitFor({ state: "detached" });
}
/** The window that shows the photos and videos of a customer's issue. */
export const photoDialog = (page: Page) => page.getByRole("dialog").filter({ has: page.locator("[data-photo-stage]") });
export async function closePhotos(page: Page) {
  await photoDialog(page).getByRole("button", { name: translate("en", "closeDialog") }).or(photoDialog(page).getByRole("button", { name: translate("th", "closeDialog") })).click();
  await photoDialog(page).waitFor({ state: "detached" });
}
/** Opens a part of a shared DisclosureRow by its title and returns what it shows. */
export async function openPart(scope: Page | Locator, title: string) {
  const button = scope.getByRole("button", { name: title, exact: true });
  await button.click();
  return scope.locator(`[id="${await button.getAttribute("aria-controls")}"]`);
}
/** Answers the app's own question. Cancel keeps the work; confirming presses the second button. */
export async function answer(page: Page, question: string | RegExp, choice: "confirm" | "cancel" | "Escape") {
  const prompt = page.getByRole("alertdialog").filter({ hasText: question });
  await prompt.waitFor();
  if (choice === "Escape") {
    // The question takes focus just after it appears. Until then Escape belongs to the form behind it.
    await page.waitForFunction(() => document.activeElement?.closest("[role=alertdialog]"));
    await page.keyboard.press("Escape");
  } else await prompt.getByRole("button").nth(choice === "confirm" ? 1 : 0).click();
  await prompt.waitFor({ state: "hidden" });
}
/** Customer pages pass their audience, so they are matched by the words customers read. */
export function copy(language: Language, key: keyof typeof translations.en, values?: Record<string, string | number>, audience?: Audience) { return translate(language, key, values, audience); }
export async function open(browser: Browser, role: "staff" | "customer", language: Language = "en", configure?: (context: BrowserContext) => Promise<void>, device: Pick<BrowserContextOptions, "hasTouch" | "isMobile" | "viewport" | "serviceWorkers" | "userAgent"> = {}, who = role === "staff" ? "owner@local.test" : "alice", project = "POS") {
  const context = await newContext(browser, { permissions: ["camera"], viewport: { width: 1280, height: 900 }, ...device });
  let uploads = 0;
  await context.route(isUpload, async route => { uploads++; await route.abort(); });
  const signedIn = role === "staff"
    ? await signIn({ email: who })
    // Password-free fixture session: the pinned component allows five password
    // verifications per minute per account, which a whole suite would exceed.
    : await signIn({ username: who });
  if (signedIn.status !== "complete") throw new Error(`fixture sign-in failed: ${JSON.stringify(signedIn)}`);
  const credentials = { token: signedIn.tokens.accessToken, refreshToken: signedIn.tokens.refreshToken };
  redact(credentials.token);
  redact(credentials.refreshToken);
  const keys = authStorageKeys();
  // tsx preserves nested function names with this helper when Playwright
  // serializes an evaluate callback; it exists only in the isolated test page.
  await context.addInitScript("globalThis.__name = (fn) => fn;");
  await context.addInitScript(({ token, refreshToken, keys, language, appOrigin }) => {
    // Instrument the app only; hosted Ticket pages run sandboxed without storage.
    if (location.origin !== appOrigin) return;
    // Let Convex Auth own rotation and sign-out across document navigations.
    if (!sessionStorage.getItem("browser-fixture-initialized")) {
      sessionStorage.setItem(keys.jwt, token);
      sessionStorage.setItem(keys.refresh, refreshToken);
      sessionStorage.setItem("browser-fixture-initialized", "1");
    }
    localStorage.setItem("ease-pos-tracking-language", language);
    const stats = { created: [] as string[], revoked: [] as string[], stops: [] as string[], streams: [] as string[], aborts: 0 };
    Object.assign(window, { draftStats: stats });
    const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = blob => { const url = create(blob); stats.created.push(url); return url; };
    URL.revokeObjectURL = url => { stats.revoked.push(url); revoke(url); };
    const getMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async constraints => {
      const stream = await getMedia(constraints);
      for (const track of stream.getTracks()) {
        stats.streams.push(track.id);
        const stop = track.stop.bind(track);
        track.stop = () => { stats.stops.push(track.id); stop(); };
      }
      return stream;
    };
    const abort = AbortController.prototype.abort;
    AbortController.prototype.abort = function (reason) { stats.aborts++; abort.call(this, reason); };
  }, { token: credentials.token, refreshToken: credentials.refreshToken, keys, language, appOrigin: new URL(baseURL).origin });
  await configure?.(context);
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  // Staff open on Today, so a test of the lists asks for the one its screen size had before.
  const view = role === "staff" ? `&view=${(device.viewport?.width ?? 1280) < 640 ? "queue" : "board"}` : "";
  await page.goto(`${baseURL}/${role}?project=${project}${view}`, { waitUntil: "domcontentloaded", timeout: 30_000 });
  try {
    await page.getByRole("button", { name: copy(language, "newTicket", {}, role), exact: true }).first().click({ timeout: 30_000 });
  } catch (error) {
    console.error("App startup failure", page.url(), (await page.locator("body").innerText()).slice(-3000), errors);
    await context.close(); throw error;
  }
  // The first field: the topic for staff, "What's wrong?" for a customer, whose first words become the topic.
  const title = page.locator(role === "staff" ? "#title" : "#customer-ticket-description");
  // The form loads when it is first asked for, which takes a fresh server a while.
  await title.waitFor({ state: "visible", timeout: 30_000 });
  try {
    await page.waitForFunction(id => document.activeElement?.id === id, role === "staff" ? "title" : "customer-ticket-description", { timeout: 5000 });
  } catch (error) {
    console.error("Focus failure", (await page.locator("body").innerText()).slice(-3000), await page.evaluate(() => document.activeElement?.outerHTML), errors);
    await context.close(); throw error;
  }
  return { context, page, title, errors, token: credentials.token, refreshToken: credentials.refreshToken, uploads: () => uploads };
}
/**
 * Page errors from a sandboxed hosted page, without the probe Playwright's
 * `serviceWorkers: "block"` injects (it cannot read `navigator.serviceWorker` there).
 */
export function hostedPageErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", error => { if (!/Service worker is disabled because the context is sandboxed/.test(error.message)) errors.push(error.message); });
  return errors;
}
export async function stats(page: Page) { return page.evaluate(() => window.draftStats); }
export async function files(page: Page, name = "draft.png", input = page.locator('[data-slot="ticket-draft-files"]')) {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement("canvas"); canvas.width = 320; canvas.height = 240;
    const ctx = canvas.getContext("2d")!; ctx.fillStyle = "#8ab"; ctx.fillRect(0, 0, 320, 240);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  await input.setInputFiles({ name, mimeType: "image/png", buffer: Buffer.from(base64, "base64") });
}
/** The names of the files in the tray of a draft, in their order. */
export async function draftFiles(page: Page, language: Language = "en") {
  const [before, after] = copy(language, "openMedia", { name: "|" }).split("|");
  const labels = await page.locator("[data-photo]").evaluateAll(pictures => pictures.map(picture => picture.getAttribute("aria-label") ?? ""));
  return labels.map(label => label.slice(before.length, label.length - after.length));
}
/** Opens a picture of a draft, and then the tools to draw on it. */
export async function editPicture(page: Page, name: string, language: Language = "en") {
  await page.getByRole("button", { name: copy(language, "openMedia", { name }), exact: true }).click();
  await page.getByRole("dialog", { name, exact: true }).getByRole("button", { name: copy(language, "editDraftImage"), exact: true }).click();
}
/** The multi-Project switcher trigger: a menu button named for the open Project. */
export function projectSwitcher(page: Page, language: Language = "en") {
  return page.getByRole("button", { name: new RegExp(`^${copy(language, "chooseProject")}:`) });
}
/** Opens the Project menu and selects the Project with this key as a radio choice. */
export async function chooseProject(page: Page, key: string, language: Language = "en") {
  await projectSwitcher(page, language).click();
  // While the menu is still opening, Playwright retries by scrolling the page. That moves the menu away mid-click.
  await page.getByRole("menu").evaluate(menu => Promise.all(menu.getAnimations({ subtree: true }).map(animation => animation.finished)));
  await page.getByRole("menuitemradio", { name: new RegExp(`\\(${key}\\)$`) }).click();
  await page.getByRole("menu").waitFor({ state: "hidden" });
}
/** Opens a named header menu (staff "More options", customer "Account and language"). */
export async function openHeaderMenu(page: Page, name: string, method: "click" | "Enter" = "click") {
  const trigger = page.locator("header").getByRole("button", { name, exact: true });
  if (method === "click") await trigger.click(); else await trigger.press("Enter");
  await page.getByRole("menu").waitFor();
}

// Every check runs in an evidence scope: failures keep a screenshot, the
// assertion, and (locally) a Playwright trace taken before teardown.
export function workflowTest(name: string, run: () => Promise<void>): void;
export function workflowTest(name: string, options: { timeout?: number; skip?: string | boolean }, run: () => Promise<void>): void;
export function workflowTest(name: string, optionsOrRun: { timeout?: number; skip?: string | boolean } | (() => Promise<void>), maybeRun?: () => Promise<void>) {
  if (typeof optionsOrRun === "function") nodeTest(name, () => capture("workflows", name, optionsOrRun));
  else nodeTest(name, optionsOrRun, () => capture("workflows", name, maybeRun!));
}

/** Holds the answer to one mutation until it is released, as a connection that is lost after sending does. */
export function holdAnswer(name: string) {
  let release!: () => void;
  const released = new Promise<void>(resolve => { release = resolve; });
  const requests: string[] = [];
  const configure = (context: BrowserContext) => context.routeWebSocket(url => url.pathname.endsWith("/sync"), socket => {
    const server = socket.connectToServer();
    const held = new Set<number>();
    socket.onMessage(raw => {
      const message = JSON.parse(String(raw));
      if (message.type === "Mutation" && message.udfPath === name) { held.add(message.requestId); requests.push(message.args[0]?.requestId); }
      server.send(raw);
    });
    // What follows the answer waits behind it, in the order the server sent it.
    let incoming = Promise.resolve();
    server.onMessage(raw => { incoming = incoming.then(async () => {
      const message = JSON.parse(String(raw));
      if (message.type === "MutationResponse" && held.has(message.requestId)) await released;
      socket.send(raw);
    }); });
  });
  return { configure, release, requests };
}
