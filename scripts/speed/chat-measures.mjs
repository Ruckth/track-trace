// The customer's chat: a photo from the phone, the camera, a conversation of 300 messages, typing
// and memory. customer.mjs runs them; `long`, `typing` and `memory` only when SPEED_ONLY names them.
import { randomBytes } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { anyApi as api } from "convex/server";

const LONG_PROJECT = "LONG", LONG_TITLE = "A conversation of 300 messages", LONG_MESSAGES = 300;

/** Soft grain, which compresses about like a real scene. */
const scene = (width, height, quality, hue = 0) => sharp(randomBytes(width * height / 144 * 3), { raw: { width: width / 12, height: height / 12, channels: 3 } })
  .resize(width, height, { kernel: "cubic" }).blur(3).modulate({ hue }).jpeg({ quality }).toBuffer();

/** What the fake camera looks at. */
export const cameraFilm = async () => Buffer.concat(await Promise.all([0, 60, 120].map(hue => scene(1920, 1440, 88, hue))));

/** Shapes on a soft background with a camera's grain: it shrinks like a photo from a phone, held upright, 12 megapixels. */
async function likePhoto(width, height) {
  const shapes = Array.from({ length: 220 }, (_, index) => {
    const part = number => (Math.imul(index + 1, Math.imul(2654435761, number + 1)) >>> 0) % 100_000 / 100_000;
    const x = part(1) * width, y = part(2) * height;
    return `<rect x="${x}" y="${y}" width="${40 + part(3) * 700}" height="${20 + part(4) * 400}" rx="${part(5) * 60}" fill="hsl(${part(6) * 360},${20 + part(7) * 40}%,${25 + part(8) * 55}%)" transform="rotate(${part(9) * 40 - 20} ${x} ${y})"/>`;
  }).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#b5ab9a"/>${shapes}</svg>`;
  const noise = randomBytes(width * height);
  for (let index = 0; index < noise.length; index++) noise[index] = 108 + noise[index] % 40;
  const grain = await sharp(noise, { raw: { width, height, channels: 1 } }).blur(0.5).toColourspace("srgb").png().toBuffer();
  return sharp(Buffer.from(svg)).composite([{ input: grain, blend: "soft-light" }]).removeAlpha().jpeg({ quality: 92 }).toBuffer();
}
let photoFile;
async function phonePhoto() {
  if (!photoFile) {
    photoFile = join(mkdtempSync(join(tmpdir(), "speed-photo-")), "phone-photo.jpg");
    writeFileSync(photoFile, await likePhoto(3024, 4032));
  }
  return photoFile;
}

const messagesShown = () => document.querySelectorAll("#customer-ticket-detail [data-message-id]").length > 3;
const detailOpen = () => document.querySelector("#customer-ticket-detail form textarea") !== null && document.querySelector("#customer-ticket-detail [data-message-id]") !== null;
/** A live picture whose button takes photos. */
const cameraReady = () => { const shutter = document.querySelector("[data-slot=shutter]"); return shutter !== null && !shutter.hasAttribute("aria-disabled"); };

export function chatMeasures({ computer, open, until, tap, list, row, address, settle, note, line, issue, tt, convex, customerKey, staffKey, rows, cpu }) {
  const archive = async id => {
    const { token } = await tt.signIn(staffKey);
    const { version } = await tt.readTicket(token, id);
    await convex.mutation(api.tickets.archiveTicket, { token, id, expectedVersion: version });
  };
  async function start(where = address, options) {
    const made = await open(true, options);
    await made.page.goto(where, { waitUntil: "commit" });
    await until(made.page, where === address ? list : () => document.querySelectorAll("button[data-ticket-id]").length > 0);
    await settle(made.page);
    return made;
  }

  /** From a photo in the phone to a photo in the conversation. */
  async function photo() {
    const file = await phonePhoto();
    const id = await issue("Photo try", { status: "in_progress", replies: 1 });
    const { context, page } = await start();
    await until(page, detailOpen, () => tap(page, row(id)));
    await settle(page);
    // As a customer does it: a tap on the button for photos opens the phone's picker, and choosing there takes a moment.
    const picker = page.waitForEvent("filechooser");
    await tap(page, '#customer-ticket-detail form button:has(:is(svg.lucide-images, svg.lucide-paperclip))');
    const chooser = await picker;
    await page.waitForTimeout(2000);
    note("Photo: ready in the box after picking", await until(page, () => {
      const form = document.querySelector("#customer-ticket-detail form");
      return [...form.querySelectorAll("img")].some(image => image.complete && image.naturalWidth) && !form.querySelector("button[type=submit]").disabled;
    }, async () => {
      await page.evaluate(() => dispatchEvent(new Event("pointerdown")));
      await chooser.setFiles(file);
    }));
    await settle(page);
    const before = line.counts.toServer;
    const inChat = () => [...document.querySelectorAll("#customer-ticket-detail [data-message-id] img")].some(image => {
      const box = image.getBoundingClientRect();
      return image.complete && image.naturalWidth && box.width > 40 && box.top < innerHeight && box.bottom > 0;
    });
    const shown = await until(page, inChat, () => tap(page, "#customer-ticket-detail form button[type=submit]"));
    note("Photo: in the chat after Send", shown);
    // The button works when the finger lifts; a tap holds it down for 70 ms first.
    note("Photo: in the chat after the finger lifts", shown - await page.evaluate(() => Math.round(window.__lift - window.__touch)));
    note("Photo: sent after Send", await until(page, () => [...document.querySelectorAll('#customer-ticket-detail [data-message-id]:not([data-message-id^="sending:"]) img')].some(image => image.complete && image.naturalWidth), undefined, { since: "touch" }));
    note("Photo: KB sent", Math.round((line.counts.toServer - before) / 1024));
    await context.close();
    await archive(id);
  }

  /** The camera in the chat. A build without it has no such button: there the phone's own camera app takes over. */
  async function camera() {
    if (computer) return;
    const { context, page } = await start();
    await until(page, messagesShown, () => tap(page, row(rows.talk)));
    await settle(page);
    if (await page.locator("[data-camera-button]").count()) {
      note("Camera: ready after the tap", await until(page, cameraReady, () => tap(page, "[data-camera-button]")));
      await page.waitForTimeout(1500);
      note("Camera: one shot kept", await until(page, () => { const image = document.querySelector("[data-slot=camera-strip] img"); return image !== null && image.complete && image.naturalWidth > 0; }, () => tap(page, "[data-slot=shutter]")));
    }
    await context.close();
  }

  /** Made once, in its own Project, and used again by later runs. */
  let longIssue;
  async function long300() {
    if (longIssue) return longIssue;
    const signIns = () => Promise.all([tt.signIn(staffKey), tt.signIn(customerKey)]);
    let [staff, customer] = await signIns();
    const known = (await convex.query(api.projects.listProjects, { token: staff.token })).find(item => item.key === LONG_PROJECT);
    const { _id: projectId } = known ?? await convex.mutation(api.projects.createProject, { token: staff.token, name: "Long talk", key: LONG_PROJECT });
    if (!(await convex.query(api.projects.listProjects, { token: customer.token })).some(item => item._id === projectId)) {
      const invite = await convex.mutation(api.identity.createCustomerInvitation, { token: staff.token, projectId, eligibilityConfirmed: true });
      await convex.mutation(api.identity.joinWithInvitation, { token: customer.token, invitation: invite.secret });
    }
    const { page } = await convex.query(api.tickets.pageTickets, { token: staff.token, projectId, lifecycle: "active", paginationOpts: { numItems: 20, cursor: null } });
    for (const found of page.filter(item => item.title === LONG_TITLE)) {
      const newest = await convex.query(api.conversations.page, { token: staff.token, id: found._id, paginationOpts: { numItems: 1, cursor: null } });
      if (newest.page[0]?.body.startsWith(`Message ${LONG_MESSAGES} of`)) return longIssue = { id: found._id, projectId };
      await archive(found._id);
    }
    const id = await issue(LONG_TITLE, { status: "in_progress", projectId });
    const extra = [
      "", "", "", " It printed the first slip and then stopped in the middle of the second one, with the light blinking.",
      " We tried another cable and another roll of paper.\nThe same thing happens after about an hour of work, mostly at lunch when many orders come together. Turning it off and on helps for a while.",
    ];
    for (let number = 1; number <= LONG_MESSAGES; number++) {
      if (number % 60 === 0) [staff, customer] = await signIns();
      // Two or three from one side, then the other. The last one is the customer's.
      const from = Math.floor((LONG_MESSAGES - number) / 3) % 2 ? staff : customer;
      const send = async () => {
        const { version } = await tt.readTicket(staff.token, id);
        await convex.mutation(api.conversations.send, { token: from.token, id, body: `Message ${number} of the conversation about the printer.${extra[number * 7 % 11 % extra.length]}`, requestId: crypto.randomUUID(), expectedVersion: version, ...(from === staff ? { requestReply: false } : {}) });
      };
      await send().catch(async () => { await new Promise(done => setTimeout(done, 3000)); [staff, customer] = await signIns(); await send(); });
      if (number % 50 === 0) console.log(`Long conversation: ${number} messages`);
    }
    return longIssue = { id, projectId };
  }

  const longAddress = () => address.replace(/project=\w+/, `project=${LONG_PROJECT}`);
  const shownNewest = () => [...document.querySelectorAll("#customer-ticket-detail [data-message-id]")].some(item => item.textContent.includes("Message 300 of"));

  /** Collects garbage first, so only what is still held counts. */
  async function heap(page) {
    const session = await page.context().newCDPSession(page);
    for (let pass = 0; pass < 2; pass++) await session.send("HeapProfiler.collectGarbage");
    const { usedSize } = await session.send("Runtime.getHeapUsage");
    const counters = await session.send("Memory.getDOMCounters");
    await session.detach();
    return { MB: Math.round(usedSize / 1e5) / 10, nodes: counters.nodes, listeners: counters.jsEventListeners };
  }
  const elements = page => page.evaluate(() => document.getElementsByTagName("*").length);
  const messageCount = page => page.evaluate(() => document.querySelectorAll("#customer-ticket-detail [data-message-id]").length);

  /**
   * Scrolls up, 100 px a frame, until the first message is on the screen. A build that
   * waits for a press on "Load older messages" gets one as soon as the button can take it.
   */
  const scrollToOldest = page => page.evaluate(() => new Promise((resolve, reject) => {
    const gaps = [], tasks = [];
    const watch = new PerformanceObserver(entries => tasks.push(...entries.getEntries().map(entry => entry.duration)));
    watch.observe({ type: "longtask" });
    let presses = 0, last = performance.now();
    const began = last;
    const scroller = () => {
      for (let part = document.querySelector("#customer-ticket-detail [data-message-id]"); part; part = part.parentElement)
        if (/auto|scroll/.test(getComputedStyle(part).overflowY) && part.scrollHeight > part.clientHeight + 2) return part;
      return document.scrollingElement;
    };
    let box = scroller();
    const frame = now => {
      gaps.push(now - last);
      last = now;
      const first = [...document.querySelectorAll("#customer-ticket-detail [data-message-id]")].find(item => item.textContent.includes("Message 1 of"));
      const at = first?.getBoundingClientRect();
      if (at && at.bottom > 0 && at.top < innerHeight) {
        watch.disconnect();
        const sorted = [...gaps].sort((a, b) => a - b);
        return resolve({ ms: Math.round(now - began), frames: gaps.length, slow: gaps.filter(gap => gap > 25).length, worst: Math.round(sorted.at(-1)),
          tasks: tasks.length, taskMs: Math.round(tasks.reduce((sum, value) => sum + value, 0)), presses });
      }
      if (now - began > 180_000) return reject(new Error("Never reached the first message"));
      if (!box.isConnected || box === document.scrollingElement) box = scroller();
      const before = box.scrollTop;
      box.scrollBy(0, -100);
      if (Math.abs(box.scrollTop - before) < 1) {
        const button = [...document.querySelectorAll("#customer-ticket-detail button")].find(item => item.textContent.trim() === "Load older messages");
        if (button && !button.disabled && button.getAttribute("aria-busy") !== "true") { presses++; button.click(); }
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }));

  async function long() {
    const { id } = await long300();
    const { context, page } = await start(longAddress());
    note("Long chat: open", await until(page, shownNewest, () => tap(page, row(id))));
    await settle(page);
    note("Long chat: messages on the page after opening", await messageCount(page));
    note("Long chat: page elements after opening", await elements(page));
    note("Long chat: memory MB after opening", (await heap(page)).MB);
    const way = await scrollToOldest(page);
    note("Long chat: scroll to the first message", way.ms);
    note("Long chat: frames while scrolling", way.frames);
    note("Long chat: slow frames (over 25 ms)", way.slow);
    note("Long chat: slow frames, share %", Math.round(way.slow / way.frames * 100));
    note("Long chat: worst frame", way.worst);
    note("Long chat: long tasks", way.tasks);
    note("Long chat: long tasks, total ms", way.taskMs);
    note("Long chat: presses of Load older", way.presses);
    await settle(page);
    note("Long chat: messages on the page at the top", await messageCount(page));
    note("Long chat: page elements at the top", await elements(page));
    note("Long chat: memory MB at the top", (await heap(page)).MB);
    await context.close();
  }

  /** From a key press to the frame that follows it, for 60 letters. */
  async function letters(page, name) {
    const field = page.locator("#customer-ticket-detail form textarea");
    await field.focus();
    await page.waitForTimeout(1000);
    await page.evaluate(() => {
      window.__keys = [];
      if (window.__listening) return;
      window.__listening = true;
      addEventListener("keydown", event => requestAnimationFrame(() => {
        const after = new MessageChannel();
        after.port1.onmessage = () => window.__keys.push(performance.now() - event.timeStamp);
        after.port2.postMessage(0);
      }), true);
    });
    for (const letter of "the printer stops after the second slip and we restart it so ") {
      await page.keyboard.press(letter === " " ? "Space" : letter);
      await page.waitForTimeout(60);
    }
    await page.waitForTimeout(1000);
    const times = (await page.evaluate(() => window.__keys)).sort((a, b) => a - b);
    note(`Typing, ${name}: median`, Math.round(times[Math.floor(times.length / 2)]));
    note(`Typing, ${name}: worst`, Math.round(times.at(-1)));
    await field.fill("");
  }

  async function typing() {
    const { id } = await long300();
    for (const [name, where, target] of [["short chat", address, rows.talk], ["300 messages", longAddress(), id]]) {
      const { context, page } = await start(where, { slow: 1 });
      await until(page, messagesShown, () => tap(page, row(target)));
      await settle(page);
      if (target === id) {
        await scrollToOldest(page);
        await settle(page);
        // Back to the newest message, where somebody who writes is.
        await page.evaluate(() => {
          for (let part = document.querySelector("#customer-ticket-detail [data-message-id]"); part; part = part.parentElement)
            if (part.scrollTop < 0) part.scrollTop = 0;
          document.querySelector("#customer-ticket-detail form textarea").scrollIntoView({ block: "end" });
        });
      }
      const session = await context.newCDPSession(page);
      await session.send("Emulation.setCPUThrottlingRate", { rate: Math.max(cpu, 4) });
      await letters(page, name);
      await page.locator("#customer-ticket-detail form textarea").fill("The printer stops again. ".repeat(200));
      // letters() types behind the words that are there.
      await page.locator("#customer-ticket-detail form textarea").press("End");
      await page.evaluate(() => { window.__keys = []; });
      await letters(page, `${name}, 5,000 letters in the box`);
      await context.close();
    }
  }

  /** Ten issues, ten photos and the camera five times, twice over. What grows the second time too is kept for good. */
  async function memory() {
    const { context, page } = await open(true);
    await context.addInitScript(() => {
      // Kept weakly, so counting a camera track does not keep it.
      const urls = window.__urls = new Set(), tracks = window.__tracks = [];
      const make = URL.createObjectURL.bind(URL), drop = URL.revokeObjectURL.bind(URL);
      URL.createObjectURL = value => { const url = make(value); urls.add(url); return url; };
      URL.revokeObjectURL = url => { urls.delete(url); drop(url); };
      const ask = navigator.mediaDevices?.getUserMedia.bind(navigator.mediaDevices);
      if (ask) navigator.mediaDevices.getUserMedia = async options => { const stream = await ask(options); tracks.push(...stream.getTracks().map(track => new WeakRef(track))); return stream; };
    });
    await page.goto(address, { waitUntil: "commit" });
    await until(page, list);
    await settle(page);
    const record = async when => {
      await page.waitForTimeout(3000);
      const now = await heap(page);
      const held = await page.evaluate(() => ({ urls: window.__urls.size, tracks: window.__tracks.filter(track => track.deref()?.readyState === "live").length, elements: document.getElementsByTagName("*").length }));
      note(`Memory ${when}: MB`, now.MB);
      note(`Memory ${when}: page elements`, held.elements);
      note(`Memory ${when}: nodes`, now.nodes);
      note(`Memory ${when}: listeners`, now.listeners);
      note(`Memory ${when}: blob: addresses`, held.urls);
      note(`Memory ${when}: camera tracks running`, held.tracks);
    };
    const back = async () => {
      await page.goBack();
      await page.waitForFunction(() => !document.querySelector("#customer-ticket-detail") && document.querySelector("button[data-ticket-id]") !== null);
      await page.waitForTimeout(200);
    };
    const show = async id => {
      await tap(page, row(id));
      await page.locator("#customer-ticket-detail").first().waitFor();
      await page.waitForTimeout(800);
    };
    await record("1 at the start");
    for (let round = 1; round <= 2; round++) {
      for (const id of rows.opened) { await show(id); await back(); }
      await record(`${round + 1}a after 10 issues, round ${round}`);
      await show(rows.talk);
      for (let index = 0; index < 10; index++) {
        const tile = page.locator('#customer-ticket-detail :is([data-slot="pictures"] button, button:has([data-media-thumbs]))').first();
        await tile.scrollIntoViewIfNeeded();
        await tile.click();
        await page.waitForFunction(() => [...document.querySelectorAll("img[src$='/file']")].some(image => image.complete && image.naturalWidth && image.getBoundingClientRect().width > 300));
        await page.waitForTimeout(300);
        const over = page.locator('[data-slot="chat-layer"] button').first();
        if (await over.count()) await over.click();
        else if (await page.getByRole("dialog").count()) {
          await page.getByRole("dialog").getByRole("button", { name: /^Close( dialog)?$/ }).click();
          await page.getByRole("dialog").waitFor({ state: "detached" });
        } else {
          // A build that shows the photos inside the issue folds them away again.
          await page.getByRole("button", { name: /^Attachments/ }).click();
          await page.waitForTimeout(300);
        }
        await page.waitForTimeout(300);
      }
      await record(`${round + 1}b after 10 photos, round ${round}`);
      if (await page.locator("[data-camera-button]").count()) {
        for (let index = 0; index < 5; index++) {
          await tap(page, "[data-camera-button]");
          await page.waitForFunction(cameraReady);
          await page.waitForTimeout(400);
          await page.locator("[data-camera-close]").click();
          await page.locator("[data-slot=camera]").waitFor({ state: "detached" });
          await page.waitForTimeout(300);
        }
        await record(`${round + 1}c after the camera 5 times, round ${round}`);
      }
      await back();
      await record(`${round + 1}d back on the list, round ${round}`);
    }
    await context.close();
  }

  return { photo, camera, long, typing, memory };
}
