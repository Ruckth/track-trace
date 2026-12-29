// Notifications on a staff phone: one switch in the inbox settings, a push for what is new,
// and a tap that opens the Ticket. The push service is a server on this computer, and the
// browser's own subscribing is played by the page. STAFF_SHOTS=<folder> keeps pictures.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { after } from "node:test";
import { chromium, type Browser, type BrowserContext, type BrowserContextOptions, type Page } from "playwright";
import { api } from "../../convex/_generated/api";
import { pushCopy } from "../../src/features/tickets/push-copy";
import type { Language } from "../../src/lib/language";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { pushPhone } from "../fixtures/push-phone";
import { expectAccessible } from "./a11y";
import { baseURL, convex, copy, open, openHeaderMenu, seed, suiteBrowser, workflowTest as test } from "./harness";

const browsers = suiteBrowser();
// The small headless shell refuses notifications altogether, so the first test takes the full browser.
let full: Promise<Browser> | undefined;
after(async () => { await browsers.close(); if (full) await (await full).close(); });

/** The push service of the test: it keeps what it is sent. */
async function pushService() {
  const received: Buffer[] = [];
  const server = createServer((request, response) => {
    const parts: Buffer[] = [];
    request.on("data", part => parts.push(part));
    request.on("end", () => { received.push(Buffer.concat(parts)); response.writeHead(201).end(); });
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  return { received, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/push/${crypto.randomUUID()}`,
    // The backend keeps its connection open for a next push, which would hold the server open for good.
    close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }) };
}

/** A headless browser has no push service, so the page plays the browser's part of subscribing. */
const subscribing = (subscription: ReturnType<typeof pushPhone>["subscription"]) => async (context: BrowserContext) => {
  await context.grantPermissions(["camera", "notifications"]);
  await context.addInitScript(({ endpoint, p256dh, auth }) => {
    if (!("PushManager" in window)) return;
    const made = () => ({ endpoint, options: { applicationServerKey: null }, toJSON: () => ({ endpoint, keys: { p256dh, auth } }),
      unsubscribe: async () => { localStorage.removeItem("test-push"); return true; } });
    PushManager.prototype.getSubscription = async () => localStorage.getItem("test-push") ? made() as unknown as PushSubscription : null;
    PushManager.prototype.subscribe = async () => { localStorage.setItem("test-push", "1"); return made() as unknown as PushSubscription; };
  }, subscription);
};

async function shot(page: Page, name: string) {
  const directory = process.env.STAFF_SHOTS;
  if (!directory) return;
  mkdirSync(directory, { recursive: true });
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(directory, `${name}.png`) });
}
const until = async (what: string, done: () => boolean | Promise<boolean>, ms = 30_000) => {
  const end = Date.now() + ms;
  while (!await done()) {
    if (Date.now() > end) assert.fail(`${what} did not happen`);
    await new Promise(resolve => setTimeout(resolve, 200));
  }
};

async function openSettings(page: Page, language: Language) {
  await page.getByRole("button", { name: new RegExp(`^${copy(language, "ticketInbox")}`) }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("summary").filter({ hasText: copy(language, "inboxSettings") }).click();
  return dialog;
}

test("a staff phone is turned on, gets a push for what is new, and a tap opens the Ticket", async () => {
  const service = await pushService(), phone = pushPhone(service.url);
  const staff = await open(await (full ??= chromium.launch({ channel: "chromium", headless: true })), "staff", "en", subscribing(phone.subscription),
    { serviceWorkers: "allow", viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const { page, context } = staff;
  const words = pushCopy.en;
  let ticket: { _id: Awaited<ReturnType<typeof raise>>["_id"]; ticketNumber: number } | undefined;
  async function raise(title: string) {
    return (await convex.mutation(api.tickets.createTextTicket, { token: seed.sessions[1], projectKey: "POS", title, description: "Since this morning", requestId: crypto.randomUUID() })).ticket;
  }
  // A run that stopped half way may have left a device behind.
  const forgetAll = async () => {
    for (const device of (await convex.query(api.push.state, { token: seed.sessions[0] }))?.devices ?? []) await convex.mutation(api.push.remove, { token: seed.sessions[0], id: device.id });
  };
  await forgetAll();
  try {
    await page.goto(`${baseURL}/staff?project=POS&view=queue`);
    const dialog = await openSettings(page, "en");
    const toggle = dialog.getByRole("switch", { name: words.title });
    await toggle.waitFor();
    assert.equal(await toggle.isChecked(), false);
    await toggle.click();
    await dialog.getByText(words.on).waitFor();
    await dialog.getByRole("listitem").filter({ hasText: words.thisDevice }).waitFor();
    await toggle.scrollIntoViewIfNeeded();
    await expectAccessible(page, "notification settings");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "wider than the window");
    await shot(page, "push-phone-en");
    await page.keyboard.press("Escape");

    // Alice writes about a Ticket of hers that is given to this person.
    ticket = await raise("Receipt prints blank at Café Nine");
    const staffId = (await convex.query(api.identity.viewer, { token: seed.sessions[0] }));
    assert.equal(staffId?.kind, "staff");
    const { version } = (await convex.query(api.tickets.getTicket, { token: seed.sessions[0], id: ticket._id }))!;
    await convex.mutation(api.ticket_routing.assign, { token: seed.sessions[0], ticketId: ticket._id, assignee: staffId!.kind === "staff" ? staffId!.staffId : undefined, held: false, expectedVersion: version });
    await until("a push", () => service.received.length > 0);
    const reference = formatTicketNumber(ticket.ticketNumber, "POS");
    const message = phone.read(service.received.at(-1)!);
    assert.equal(message.title, `${reference} · Receipt prints blank at Café Nine`);
    assert.equal(message.body, "Assigned to you");

    // The real worker shows it, as if the push service had delivered it.
    const worker = context.serviceWorkers()[0] ?? await context.waitForEvent("serviceworker");
    const session = await context.newCDPSession(page);
    const registrations: string[] = [];
    session.on("ServiceWorker.workerRegistrationUpdated", event => registrations.push(...event.registrations.map(item => item.registrationId)));
    await session.send("ServiceWorker.enable");
    await until("the worker's registration", () => registrations.length > 0);
    await session.send("ServiceWorker.deliverPushMessage", { origin: new URL(baseURL).origin, registrationId: registrations[0], data: JSON.stringify(message) });
    const shown = () => worker.evaluate(async () => (await (self as unknown as { registration: ServiceWorkerRegistration }).registration.getNotifications())
      .map(item => ({ title: item.title, body: item.body, url: (item.data as { url: string }).url })));
    await until("the notification", async () => (await shown()).length > 0);
    assert.deepEqual(await shown(), [{ title: message.title, body: message.body, url: message.url }]);

    // A tap: the open tab goes to the Ticket, without loading again.
    await page.evaluate(() => Object.assign(window, { stayed: true }));
    // A tap the test makes has no user press behind it, so the browser refuses only the focus.
    await worker.evaluate(url => (self as unknown as { openTicket(url: string): Promise<unknown> }).openTicket(url).then(() => undefined, () => undefined), message.url);
    await page.waitForURL(url => url.searchParams.get("ticket") === ticket!._id);
    await page.getByRole("heading", { name: "Receipt prints blank at Café Nine" }).first().waitFor();
    assert.equal(await page.evaluate(() => (window as unknown as { stayed?: boolean }).stayed), true);
    assert.equal(context.pages().length, 1);

    // Removing the device turns it off.
    await page.goto(`${baseURL}/staff?project=POS&view=queue`);
    const again = await openSettings(page, "en");
    await again.getByRole("listitem").filter({ hasText: words.thisDevice }).getByRole("button").click();
    await again.getByText(words.off).waitFor();
    assert.equal(await again.getByRole("switch", { name: words.title }).isChecked(), false);
    assert.deepEqual((await convex.query(api.push.state, { token: seed.sessions[0] }))?.devices, []);
    assert.deepEqual(staff.errors, []);
  } finally {
    if (ticket) {
      const { version } = (await convex.query(api.tickets.getTicket, { token: seed.sessions[0], id: ticket._id }))!;
      await convex.mutation(api.tickets.archiveTicket, { token: seed.sessions[0], id: ticket._id, expectedVersion: version });
    }
    await forgetAll();
    await context.close();
    await service.close();
  }
});

test("signing out ends notifications in this browser, also those an earlier sign-in turned on", async () => {
  const phone = pushPhone(`https://fcm.googleapis.com/fcm/send/${crypto.randomUUID()}`);
  // Turned on under another sign-in of the same person, as after the app was closed and opened again.
  const earlier = seed.sessions[0];
  await convex.mutation(api.push.register, { token: earlier, ...phone.subscription, label: "Android · Chrome", language: "en" });
  const state = async () => (await convex.query(api.push.state, { token: earlier, endpoint: phone.subscription.endpoint }))!;
  assert.equal((await state()).devices.find(device => device.current)?.live, true);
  const staff = await open(await (full ??= chromium.launch({ channel: "chromium", headless: true })), "staff", "en", async context => {
    await subscribing(phone.subscription)(context);
    await context.addInitScript(() => { if (!sessionStorage.getItem("test-push-set")) { localStorage.setItem("test-push", "1"); sessionStorage.setItem("test-push-set", "1"); } });
  }, { serviceWorkers: "allow" });
  try {
    const { page } = staff;
    await page.evaluate(() => navigator.serviceWorker.register("/sw.js").then(() => navigator.serviceWorker.ready).then(() => undefined));
    // Loading the workspace is enough for the server to hear who is at this browser; the inbox stays closed.
    let renewed = false;
    page.on("websocket", socket => socket.on("framesent", frame => { if (String(frame.payload).includes("push:renew")) renewed = true; }));
    await page.goto(`${baseURL}/staff?project=POS&view=queue`);
    await until("the server hearing who is at this browser", () => renewed);
    await openHeaderMenu(page, copy("en", "queueMore"));
    await page.getByRole("menuitem", { name: copy("en", "signOut") }).click();
    await page.waitForURL(url => url.pathname === "/staff/login");
    assert.equal(await page.evaluate(() => localStorage.getItem("test-push")), null);
    assert.deepEqual((await state()).devices, []);
  } finally {
    for (const device of (await state()).devices) await convex.mutation(api.push.remove, { token: seed.sessions[0], id: device.id });
    await staff.context.close();
  }
});

test("the switch says what to do on an iPhone and when the browser blocked it, in Thai on a computer", async () => {
  const device: BrowserContextOptions = { viewport: { width: 1280, height: 900 } };
  const iphone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
  for (const [name, expected, configure, extra] of [
    ["blocked", pushCopy.th.blocked, async (context: BrowserContext) => { await context.addInitScript(() => Object.defineProperty(Notification, "permission", { get: () => "denied" })); }, {}],
    ["iphone", pushCopy.th.homeScreen, undefined, { userAgent: iphone }],
  ] as const) {
    const staff = await open(await browsers.get(), "staff", "th", configure, { ...device, ...extra } as BrowserContextOptions & { viewport: { width: number; height: number } });
    try {
      await staff.page.goto(`${baseURL}/staff?project=POS&view=queue`);
      const dialog = await openSettings(staff.page, "th");
      await dialog.getByText(expected).waitFor();
      assert.equal(await dialog.getByRole("switch", { name: pushCopy.th.title }).isDisabled(), true);
      await dialog.getByText(expected).scrollIntoViewIfNeeded();
      await shot(staff.page, `push-${name}-th`);
    } finally { await staff.context.close(); }
  }
});
