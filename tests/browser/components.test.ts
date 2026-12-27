// Mounted production components with in-memory data (tests/browser/components.html):
// Project switcher choices across a three-to-two change, menu viewport bounds,
// one-dot Ticket rows and independently bound Undo notifications.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { after, test as nodeTest } from "node:test";
import AxeBuilder from "@axe-core/playwright";
import type { BrowserContextOptions, Locator, Page } from "playwright";
import { capture, EVIDENCE_DIR, newContext } from "../../scripts/browser-evidence";
import { baseURL, copy, open as openWith, suiteBrowser, type Language } from "./harness";
import { cameraCopy } from "../../src/lib/camera-copy";
import { mediaUxCopy } from "../../src/lib/media-ux-copy";
import { touchBox } from "./touch";

const browsers = suiteBrowser();
after(() => browsers.close());
const test = (name: string, run: () => Promise<void>) => nodeTest(name, () => capture("components", name, run));
const shotDir = path.join(EVIDENCE_DIR, "public", "screenshots");
const shot = async (page: Page, name: string) => { mkdirSync(shotDir, { recursive: true }); await page.screenshot({ path: path.join(shotDir, `components-${name}.png`), animations: "disabled" }); };

async function harness(query: string, viewport = { width: 1280, height: 900 }, language: Language = "en", options: BrowserContextOptions = {}) {
  const context = await newContext(await browsers.get(), { reducedMotion: "reduce", ...options, viewport });
  await context.addInitScript(value => localStorage.setItem("ease-pos-tracking-language", value), language);
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(`${baseURL}/tests/browser/components.html?${query}`);
  return { context, page, errors };
}
const trigger = (page: Page, language: Language = "en") => page.getByRole("button", { name: new RegExp(`^${copy(language, "chooseProject")}`) });
const choices = (page: Page) => page.getByRole("menuitemradio");

/** Every menu popup stays inside the visual viewport with the 8 px collision inset. */
async function assertInViewport(page: Page, label: string) {
  const box = await page.getByRole("menu").evaluate(element => {
    const rect = element.getBoundingClientRect();
    const viewport = window.visualViewport!;
    return { left: rect.left - viewport.offsetLeft, right: rect.right - viewport.offsetLeft, top: rect.top - viewport.offsetTop,
      bottom: rect.bottom - viewport.offsetTop, width: viewport.width, height: viewport.height, layoutWidth: window.innerWidth, scroll: document.documentElement.scrollWidth };
  });
  assert.ok(box.left >= 7.5 && box.right <= box.width - 7.5, `${label}: menu x ${box.left}–${box.right} outside ${box.width}`);
  assert.ok(box.top >= 7.5 && box.bottom <= box.height - 7.5, `${label}: menu y ${box.top}–${box.bottom} outside ${box.height}`);
  assert.ok(box.scroll <= box.layoutWidth, `${label}: page-wide overflow ${box.scroll} > ${box.layoutWidth}`);
}

for (const change of ["Remove note remotely", "Archive remotely"] as const) {
  test(`${change} preserves unsaved note text and lets the viewer return to attachments`, async () => {
    const { context, page, errors } = await harness("case=removed-note", { width: 390, height: 664 }, "en", { isMobile: true, hasTouch: true });
    try {
      await page.getByRole("button", { name: "Note 1: Original note", exact: true }).tap();
      const editLabel = copy("en", "editComment", { label: 1 });
      await page.getByRole("button", { name: editLabel, exact: true }).tap();
      await page.getByRole("textbox", { name: editLabel }).fill("My unsaved note text");
      await page.getByRole("button", { name: change }).click();
      const recovered = page.getByRole("textbox", { name: copy("en", "unsavedNoteText") });
      assert.equal(await recovered.inputValue(), "My unsaved note text");
      await page.getByRole("button", { name: copy("en", "closeNote") }).tap();
      await page.getByRole("alertdialog").getByRole("button", { name: copy("en", "discardChanges") }).tap();
      await recovered.waitFor({ state: "hidden" });
      const addNote = page.getByRole("button", { name: copy("en", "addPin"), exact: true });
      await addNote.waitFor({ state: change === "Remove note remotely" ? "visible" : "hidden" });
      await page.getByRole("button", { name: copy("en", "mediaNumber", { number: 2 }), exact: true }).tap();
      await page.getByRole("img", { name: "Attachment 2.png", exact: true }).waitFor();
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}

test("Ticket note list controls have 44 px touch targets", async () => {
  const { context, page, errors } = await harness("case=note-list", { width: 390, height: 664 }, "en", { isMobile: true, hasTouch: true });
  try {
    const list = page.getByRole("region", { name: "Note list" });
    for (const name of [`${copy("en", "showComment", { label: 1 })} · Listed note`, copy("en", "editComment", { label: 1 }), copy("en", "deleteComment", { label: 1 })]) {
      const bounds = await touchBox(list.getByRole("button", { name, exact: true }));
      assert.ok(bounds && bounds.width >= 44 && bounds.height >= 44, `${name} has a 44 px touch target`);
    }
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("discarding an unsaved note resets the viewer when a Ticket stays open after archive", async () => {
  const { context, page, errors } = await harness("case=removed-note");
  try {
    await page.getByRole("button", { name: "Note 1: Original note", exact: true }).click();
    const editLabel = copy("en", "editComment", { label: 1 });
    await page.getByRole("button", { name: editLabel, exact: true }).click();
    const field = page.getByRole("textbox", { name: editLabel });
    await field.fill("Do not keep this change");
    const archive = page.getByRole("button", { name: "Archive in place" });
    const confirm = page.getByRole("alertdialog", { name: copy("en", "discardNoteTitle") });
    await archive.click();
    await confirm.getByRole("button", { name: copy("en", "keepEditing"), exact: true }).click();
    assert.equal(await field.inputValue(), "Do not keep this change");
    await archive.click();
    await confirm.getByRole("button", { name: copy("en", "discardChanges"), exact: true }).click();
    await page.getByText("Archived", { exact: true }).waitFor();
    await field.waitFor({ state: "hidden" });
    await page.getByRole("button", { name: copy("en", "mediaNumber", { number: 2 }), exact: true }).click();
    await page.getByRole("img", { name: "Attachment 2.png", exact: true }).waitFor();
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("Project menu supports touch selection and stays visible at 200% pinch zoom", async () => {
  const { context, page } = await harness("case=switcher&long&align=right", { width: 390, height: 700 }, "en", { isMobile: true, hasTouch: true });
  try {
    await trigger(page).tap();
    await choices(page).first().waitFor();
    await page.touchscreen.tap(14, 400);
    await page.getByRole("menu").waitFor({ state: "hidden" });
    await trigger(page).tap();
    await choices(page).nth(1).tap();
    await page.locator("#selected").filter({ hasText: "APP" }).waitFor();
    const session = await context.newCDPSession(page);
    await session.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2 });
    await trigger(page).focus();
    await page.keyboard.press("Enter");
    await choices(page).first().waitFor();
    await assertInViewport(page, "200% zoom");
  } finally { await context.close(); }
});

test("Project switcher: three Projects to two keeps the mounted menu accurate", async () => {
  const { context, page, errors } = await harness("case=switcher");
  try {
    await trigger(page).click();
    await choices(page).nth(2).waitFor();
    assert.deepEqual(await choices(page).allInnerTexts(), ["Point of Sale (POS)", "Customer App (APP)", "Field Service (FLD)"]);
    assert.equal(await page.getByRole("menuitemradio", { name: "Point of Sale (POS)" }).getAttribute("aria-checked"), "true");
    await page.keyboard.press("Escape");
    await page.getByRole("menu").waitFor({ state: "hidden" });
    assert.equal(await trigger(page).evaluate(element => element === document.activeElement), true, "Escape restores focus to the trigger");
    await trigger(page).click();
    // Simulate a reactive permission update while the popup still owns focus.
    await page.getByRole("button", { name: "Revoke POS", includeHidden: true }).evaluate(element => (element as HTMLButtonElement).click());
    await page.getByRole("menuitemradio", { name: "Point of Sale (POS)" }).waitFor({ state: "detached" });
    await choices(page).nth(1).waitFor();
    assert.deepEqual(await choices(page).allInnerTexts(), ["Customer App (APP)", "Field Service (FLD)"]);
    assert.equal(await page.getByRole("menuitemradio", { name: "Customer App (APP)" }).getAttribute("aria-checked"), "true");
    assert.equal(await page.getByRole("menuitemradio", { name: "Point of Sale (POS)" }).count(), 0);
    // Keyboard selection: ArrowDown moves to the third Project, Enter selects it.
    await page.getByRole("menuitemradio", { name: "Customer App (APP)" }).focus();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await page.locator("#selected").filter({ hasText: "FLD" }).waitFor();
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("Project switcher: Create Project stays a distinct action", async () => {
  const { context, page } = await harness("case=switcher&create");
  try {
    await trigger(page).click();
    const create = page.getByRole("menuitem", { name: `${copy("en", "newProject")}…`, exact: true });
    await create.focus();
    await page.keyboard.press("Enter");
    await page.locator("#created").filter({ hasText: "1" }).waitFor();
    assert.equal(await page.locator("#selected").innerText(), "");
    await create.waitFor({ state: "hidden" });
    await trigger(page).click();
    await choices(page).last().waitFor();
    assert.equal(await choices(page).count(), 3);
    assert.equal(await choices(page).first().getAttribute("aria-checked"), "true");
  } finally { await context.close(); }
});

for (const width of [320, 375, 390, 768, 1280]) for (const align of ["left", "right"] as const) {
  test(`Project menu stays inside the viewport at ${width} px from the ${align} edge with a long Thai name`, async () => {
    const { context, page } = await harness(`case=switcher&long&align=${align}`, { width, height: 700 }, "th");
    try {
      await trigger(page, "th").click();
      await choices(page).first().waitFor();
      await assertInViewport(page, `${width}/${align}`);
      // Reduced motion: the popup is fully opaque at once (no fade-in).
      assert.equal(await page.getByRole("menu").evaluate(element => getComputedStyle(element).opacity), "1");
      if (width === 320 || width === 1280) await shot(page, `project-menu-${width}-${align}`);
    } finally { await context.close(); }
  });
}

for (const theme of ["light", "dark"] as const) for (const width of [320, 390, 639, 640]) {
  test(`Ticket rows ${theme} ${width} px: every row shows its status mark, written status and one excerpt`, async () => {
    const { context, page, errors } = await harness(`case=rows&theme=${theme}`, { width, height: 900 });
    try {
      const rows = page.locator("[data-ticket-row]");
      assert.equal(await rows.count(), 5);
      for (const [index, status] of (["new", "acknowledged", "inProgress", "waiting", "done"] as const).entries()) {
        const row = rows.nth(index);
        const name = await row.locator("button[data-ticket-id]").getAttribute("aria-label");
        // Customers read the state of their issue, not the team's workflow step.
        const written = copy("en", ({ new: "customerStateSent", acknowledged: "customerStateWorking", inProgress: "customerStateWorking",
          waiting: "customerStateYourTurn", done: "customerStateFixed" } as const)[status]);
        assert.ok(name?.endsWith(`, ${written}`), `accessible name carries the status: ${name}`);
        const dots = await row.locator("[data-status-dot]").evaluateAll(marks => marks.filter(mark => mark.getClientRects().length > 0).length);
        const label = await row.locator("[data-status-label]").evaluateAll(marks => marks.filter(mark => mark.getClientRects().length > 0).length);
        const excerpt = await row.locator("[data-ticket-excerpt]").evaluateAll(marks => marks.filter(mark => mark.getClientRects().length > 0).length);
        const activity = await row.locator("[data-ticket-activity]").evaluateAll(marks => marks.filter(mark => mark.getClientRects().length > 0).length);
        assert.equal(activity, 1, `row ${index} shows when it last moved at ${width}`);
        // One name per state: nothing else on the row says it in other words.
        assert.equal(await row.getByText(written, { exact: true }).count(), 1, `the state is written once (row ${index})`);
        assert.deepEqual({ dots, label, excerpt }, { dots: 1, label: 1, excerpt: 1 }, `row ${index} at ${width}`);
      }
      // Five distinct shapes: each mark's drawing differs from the others.
      const shapes = await page.locator("svg[data-status-dot]").evaluateAll(marks => [...new Set(marks.map(mark => mark.innerHTML))].length);
      assert.equal(shapes, 5);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 0, `no page-wide overflow (${overflow})`);
      if (width === 390 || width === 640) await shot(page, `rows-${theme}-${width}`);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}

test("Ticket rows: forced colors and grayscale keep every mark visible and focus returns to the row", async () => {
  const { context, page } = await harness("case=rows", { width: 390, height: 900 });
  try {
    await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
    const marks = page.locator("svg[data-status-dot]");
    for (let index = 0; index < 5; index++) {
      const painted = await marks.nth(index).evaluate(svg => [...svg.querySelectorAll("circle,path")].some(shape => {
        const style = getComputedStyle(shape);
        return (style.stroke !== "none" && style.stroke !== "rgba(0, 0, 0, 0)") || (style.fill !== "none" && style.fill !== "rgba(0, 0, 0, 0)");
      }));
      assert.ok(painted, `mark ${index} paints in forced colors`);
    }
    await shot(page, "rows-forced-colors-390");
    await page.emulateMedia({ forcedColors: "none" });
    await page.addStyleTag({ content: "html{filter:grayscale(1)}" });
    await shot(page, "rows-grayscale-390");
    const row = page.locator("button[data-ticket-id]").nth(3);
    await row.focus();
    await page.keyboard.press("Enter");
    assert.equal(await row.getAttribute("aria-current"), "true");
    assert.equal(await row.evaluate(element => element === document.activeElement), true);
    await page.emulateMedia({ forcedColors: "active" });
    const outlines = await page.locator("[data-ticket-row]").evaluateAll(rows => rows.map(row => getComputedStyle(row).outlineStyle));
    assert.deepEqual(outlines.map(style => style !== "none"), [false, false, false, true, false], "only the open Ticket is outlined in forced colors");
  } finally { await context.close(); }
});

for (const theme of ["light", "dark"] as const) test(`notifications ${theme}: two status updates keep independently bound Undo actions`, async () => {
  const { context, page, errors } = await harness(`case=notices&theme=${theme}`, { width: 390, height: 800 }, "en", {
    hasTouch: true, isMobile: true, reducedMotion: "no-preference",
  });
  try {
    await page.getByRole("button", { name: "Update two Tickets", exact: true }).click();
    const notices = page.locator("[data-sonner-toast]");
    const undoFor = (ticket: string) => notices.filter({ hasText: ticket }).getByRole("button", { name: copy("en", "undo"), exact: true });
    const undo = undoFor("POS-0002");
    await page.waitForFunction(() => document.querySelectorAll("[data-sonner-toast]").length === 2);
    const undoBox = await touchBox(undo.first());
    assert.ok(undoBox && undoBox.width >= 44 && undoBox.height >= 44, "Undo has a 44 px touch target");
    const transition = await undo.first().evaluate(element => getComputedStyle(element.closest("[data-sonner-toast]")!).transitionProperty);
    assert.doesNotMatch(transition, /opacity|\ball\b/, "Undo stays at full contrast while its notice moves");
    // The toast surface is neutral: no rich-colour background for success.
    const surface = await page.locator("[data-sonner-toast]").first().evaluate(element => getComputedStyle(element).backgroundColor);
    assert.doesNotMatch(surface, /rgb\(236, 253, 243\)/);
    await shot(page, `notices-${theme}-390`);
    // The newest toast is first; each Undo calls only its own Ticket's event.
    await undoFor("POS-0002").click();
    await page.locator("#undone").filter({ hasText: /^event-B-\d+$/ }).waitFor();
    await undoFor("POS-0001").click();
    await page.locator("#undone").filter({ hasText: /^event-B-\d+,event-A-\d+$/ }).waitFor();
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("Project menu flips above a trigger near the bottom of a short viewport", async () => {
  const { context, page } = await harness("case=switcher&align=right", { width: 390, height: 300 });
  try {
    await page.getByRole("region", { name: "Switcher harness" }).evaluate(element => {
      Object.assign(element.style, { position: "fixed", bottom: "8px", right: "8px", width: "auto" });
    });
    await trigger(page).click();
    const popup = page.getByRole("menu");
    await popup.waitFor();
    await assertInViewport(page, "bottom edge");
    const anchor = await trigger(page).boundingBox();
    const menu = await popup.boundingBox();
    assert.ok(anchor && menu && menu.y + menu.height <= anchor.y, "menu opens above the trigger");
  } finally { await context.close(); }
});

test("staff phone menu returns focus after Team and detail actions have touch targets", async () => {
  const device = { hasTouch: true, isMobile: true, viewport: { width: 390, height: 700 } };
  const { context, page } = await openWith(await browsers.get(), "staff", "en", undefined, device);
  try {
    const close = page.getByRole("button", { name: copy("en", "closeDialog"), exact: true });
    await close.tap();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    const more = page.getByRole("button", { name: copy("en", "queueMore"), exact: true });
    await more.tap();
    await page.getByRole("menuitem", { name: copy("en", "teamTitle"), exact: true }).tap();
    const team = page.getByRole("dialog", { name: copy("en", "teamTitle"), exact: true });
    await team.waitFor();
    await close.tap();
    await team.waitFor({ state: "hidden" });
    await page.waitForFunction(element => element === document.activeElement, await more.elementHandle());
    await page.getByRole("button", { name: copy("en", "queueLabel"), exact: true }).tap();
    await page.locator("button[data-ticket-id]:visible").first().tap();
    const edit = page.getByRole("button", { name: copy("en", "edit"), exact: true });
    await edit.waitFor();
    const detail = page.locator("#staff-ticket-detail");
    for (const button of [edit, detail.getByRole("button", { name: new RegExp(`^${copy("en", "detailStatus")} · .* · [A-Z]+-\\d+$`) })]) {
      const bounds = await touchBox(button);
      assert.ok(bounds && bounds.width >= 44 && bounds.height >= 44, "detail action has a 44 px touch target");
    }
  } finally { await context.close(); }
});

test("a drag from the desktop keeps its sign while it crosses the form, and loses it when it leaves or drops", async () => {
  const { context, page, errors } = await harness("case=media-upload-drag");
  try {
    const sign = page.locator('[data-slot="drop-sign"]'), words = mediaUxCopy("en");
    await page.locator('[data-slot="file-drop"]').waitFor({ state: "attached" });
    /** One step of a drag over the page, as a browser tells it. Safari and Firefox often leave out where the pointer came from. */
    const drag = (selector: string, type: string, files: [string, string][] = [["photo.png", "image/png"]]) => page.evaluate(({ selector, type, files }) => {
      const dataTransfer = new DataTransfer();
      for (const [name, type] of files) dataTransfer.items.add(new File([new Uint8Array([137, 80, 78, 71])], name, { type }));
      return document.querySelector(selector)!.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
    }, { selector, type, files });
    const form = '[data-slot="media-upload-dropzone"]', picture = form + " [data-photo]", outside = "#outside-drop-peer";
    await page.locator(picture + " img").first().waitFor();
    // Every change of the sign from here on.
    await page.evaluate(() => {
      Object.assign(window, { signs: [] });
      new MutationObserver(changes => {
        for (const { addedNodes, removedNodes } of changes) {
          for (const node of addedNodes) if (node instanceof HTMLElement && node.dataset.slot === "drop-sign") (window as never as { signs: string[] }).signs.push("on");
          for (const node of removedNodes) if (node instanceof HTMLElement && node.dataset.slot === "drop-sign") (window as never as { signs: string[] }).signs.push("off");
        }
      }).observe(document.body, { childList: true, subtree: true });
    });
    const signs = () => page.evaluate(() => (window as never as { signs: string[] }).signs);

    for (const [target, type] of [[form, "dragenter"], [picture, "dragenter"], [form, "dragleave"], [picture + " img", "dragenter"], [picture, "dragleave"], [form, "dragover"], [outside, "dragover"], [form, "dragover"]]) await drag(target, type);
    await sign.getByText("Drop them for a new issue", { exact: true }).waitFor();
    assert.equal(await sign.getAttribute("data-aimed"), "true");
    assert.deepEqual(await signs(), ["on"], "it never flickers");
    await shot(page, "media-drag-cue-active");
    // Beside the form it only shows where to drop.
    await drag(outside, "dragover");
    await page.waitForFunction(() => document.querySelector('[data-slot="drop-sign"]:not([data-aimed])'));
    // The files left the window without a word.
    await sign.waitFor({ state: "detached", timeout: 2_000 });

    // Nothing here can be added, and the sign says why before the drop.
    await drag(form, "dragover", [["bill.pdf", "application/pdf"]]);
    await sign.getByText(words.dropProblem.type, { exact: true }).waitFor();
    await drag(outside, "drop");
    await sign.waitFor({ state: "detached" });
    assert.equal(await page.locator("#upload-count").innerText(), "2");

    await drag(form, "dragover");
    assert.equal(await drag(picture, "drop"), false, "the browser does not open the file itself");
    await sign.waitFor({ state: "detached" });
    await page.locator("#upload-count").filter({ hasText: "3" }).waitFor();
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

/** A page with a camera whose canvases, pictures and streams are counted. */
async function cameraPage(viewport = { width: 390, height: 844 }, language: "en" | "th" = "en", { refuse, userAgent, permission = "denied" }: { refuse?: string; userAgent?: string; permission?: string } = {}) {
  const phone = viewport.width < 768;
  const context = await newContext(await browsers.get(), { reducedMotion: "reduce", permissions: ["camera"], viewport, hasTouch: phone, isMobile: phone, ...(userAgent ? { userAgent } : {}) });
  await context.addInitScript(({ language, refuse, permission }) => {
    localStorage.setItem("ease-pos-tracking-language", language);
    const stats = { canvases: 0, jpegs: 0, asked: 0, created: [] as string[], revoked: [] as string[], tracks: [] as MediaStreamTrack[] };
    Object.assign(window, { cameraStats: stats });
    const toBlob = HTMLCanvasElement.prototype.toBlob, large = new Set<HTMLCanvasElement>();
    HTMLCanvasElement.prototype.toBlob = function (callback, type, quality) {
      if (type === "image/jpeg") { stats.jpegs += 1; large.add(this); stats.canvases = large.size; }
      return toBlob.call(this, callback, type, quality);
    };
    const create = URL.createObjectURL.bind(URL), revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = blob => { const url = create(blob); stats.created.push(url); return url; };
    URL.revokeObjectURL = url => { stats.revoked.push(url); revoke(url); };
    const ask = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async constraints => {
      stats.asked += 1;
      if (refuse) throw new DOMException("no", refuse);
      const stream = await ask(constraints);
      stats.tracks.push(...stream.getTracks());
      return stream;
    };
    if (refuse) navigator.permissions.query = async () => ({ state: permission }) as PermissionStatus;
  }, { language, refuse, permission });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(`${baseURL}/tests/browser/components.html?case=camera-capture`);
  await page.getByRole("button", { name: "Open camera", exact: true }).click();
  const camera = page.getByRole("dialog", { name: copy(language, "camera"), exact: true });
  const stats = () => page.evaluate(() => {
    const { tracks, ...rest } = (window as unknown as { cameraStats: { canvases: number; jpegs: number; asked: number; created: string[]; revoked: string[]; tracks: MediaStreamTrack[] } }).cameraStats;
    return { ...rest, running: tracks.filter(track => track.readyState === "live").length };
  });
  return { context, page, camera, stats, errors, words: cameraCopy[language], shutter: camera.locator('[data-slot="shutter"]'), files: page.locator("#captured-files") };
}
const readyShutter = (camera: Locator) => camera.locator('[data-slot="shutter"]:not([aria-disabled])').waitFor();

test("the camera takes photos in a row on one canvas, one per tap, and deleting frees every picture", async () => {
  const { context, page, camera, stats, errors, words, shutter, files } = await cameraPage();
  try {
    await readyShutter(camera);
    assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute("data-camera-close")), true, "the focus starts on Close");
    // Without asking for a size the browser gives 640 × 480.
    assert.deepEqual(await camera.locator("video").evaluate(video => [(video as HTMLVideoElement).videoWidth, (video as HTMLVideoElement).videoHeight]), [1920, 1440]);
    // Two taps in the same moment make one photo.
    await shutter.evaluate(element => { (element as HTMLButtonElement).click(); (element as HTMLButtonElement).click(); });
    await camera.getByRole("button", { name: words.use(1), exact: true }).waitFor();
    assert.equal((await stats()).jpegs, 1);
    for (let count = 2; count <= 10; count++) {
      await shutter.click();
      await camera.getByRole("button", { name: words.use(count), exact: true }).waitFor();
    }
    await camera.getByText(words.of(10, 10), { exact: true }).waitFor();
    await camera.getByText(words.full, { exact: true }).waitFor();
    // It says that it is full, and keeps the focus.
    assert.deepEqual([await shutter.getAttribute("aria-disabled"), await shutter.evaluate(element => element === document.activeElement)], ["true", true]);
    await shutter.click({ force: true });
    assert.deepEqual([(await stats()).jpegs, (await stats()).canvases, (await stats()).asked], [10, 1, 1]);
    await camera.locator('[data-slot="camera-strip"] img').nth(9).waitFor();
    await shot(page, "camera-ten-photos");
    // One goes, the others stay.
    await camera.getByRole("button", { name: words.removePhoto(1), exact: true }).click();
    await camera.getByRole("button", { name: words.use(9), exact: true }).waitFor();
    await readyShutter(camera);
    // Close asks first, with the focus on Keep.
    await camera.getByRole("button", { name: copy("en", "closeDialog"), exact: true }).click();
    await camera.getByRole("group", { name: words.keep(9) }).waitFor();
    await page.waitForFunction(label => document.activeElement?.textContent === label, words.keepThem);
    await page.keyboard.press("Escape");
    await camera.getByRole("group", { name: words.keep(9) }).waitFor({ state: "detached" });
    assert.equal((await stats()).running, 1);
    await camera.getByRole("button", { name: copy("en", "closeDialog"), exact: true }).click();
    await camera.getByRole("button", { name: words.remove, exact: true }).click();
    await camera.waitFor({ state: "detached" });
    assert.equal(await files.textContent(), "");
    const after = await stats();
    assert.deepEqual([after.running, [...after.revoked].sort()], [0, [...after.created].sort()]);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("Use keeps the photos and closes the camera, and without photos it closes at once", async () => {
  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 735 }]) {
    const { context, page, camera, stats, errors, words, shutter, files } = await cameraPage(viewport);
    try {
      await readyShutter(camera);
      await shutter.click();
      await camera.getByRole("button", { name: words.use(1), exact: true }).click();
      await camera.waitFor({ state: "detached" });
      assert.equal(await files.textContent(), "image/jpeg:true");
      assert.equal((await stats()).running, 0);
      await page.getByRole("button", { name: "Open camera", exact: true }).click();
      await readyShutter(camera);
      assert.equal(await camera.getByRole("button", { name: words.use(1), exact: true }).count(), 0, "the strip starts empty");
      // Tab stays inside.
      for (let press = 0; press < 6; press++) {
        await page.keyboard.press("Tab");
        await page.waitForFunction(() => document.activeElement?.closest('[role="dialog"]'));
      }
      await page.keyboard.press("Escape");
      await camera.waitFor({ state: "detached" });
      assert.deepEqual([(await stats()).running, await files.textContent()], [0, "image/jpeg:true"]);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
});

test("a photo that is not ready yet when the camera closes is kept", async () => {
  const { context, page, camera, stats, errors, words, shutter, files } = await cameraPage();
  try {
    await readyShutter(camera);
    await page.evaluate(() => {
      const { toBlob } = HTMLCanvasElement.prototype;
      HTMLCanvasElement.prototype.toBlob = function (done, ...rest) { toBlob.call(this, blob => setTimeout(() => done(blob), 600), ...rest); };
    });
    await shutter.click();
    await camera.getByRole("button", { name: words.use(1), exact: true }).waitFor();
    await shutter.click();
    await camera.getByRole("button", { name: words.use(1), exact: true }).click();
    await camera.waitFor({ state: "detached" });
    await files.getByText("image/jpeg:true image/jpeg:true").waitFor();
    assert.equal((await stats()).running, 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("the camera fits small phones in both languages, and passes the accessibility scan", async () => {
  for (const language of ["en", "th"] as const) for (const width of [320, 390]) {
    const { context, page, camera, shutter, words } = await cameraPage({ width, height: 700 }, language);
    try {
      await readyShutter(camera);
      for (let count = 1; count <= 3; count++) { await shutter.click(); await camera.getByRole("button", { name: words.use(count), exact: true }).waitFor(); }
      await camera.locator('[data-slot="camera-strip"] img').nth(2).waitFor();
      assert.deepEqual(await page.evaluate(() => [document.documentElement.scrollWidth <= innerWidth, [...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].filter(button => {
        const box = button.getBoundingClientRect();
        return box.left < 0 || box.right > innerWidth || box.bottom > innerHeight || Boolean(button.textContent) && button.scrollWidth > button.clientWidth + 1;
      }).map(button => button.textContent || button.ariaLabel)]), [true, []], `${language} ${width}`);
      const { violations } = await new AxeBuilder({ page }).include('[role="dialog"]').analyze();
      assert.deepEqual(violations.map(({ id, nodes }) => [id, nodes.map(node => node.html)]), []);
      await shot(page, `camera-${width}-${language}`);
    } finally { await context.close(); }
  }
});

const PHONE_NAMES = {
  chrome: "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
  safari: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1",
  line: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/15.12.0",
};
test("a blocked camera shows the way for this browser, and the phone's own camera still adds a photo", async () => {
  for (const language of ["en", "th"] as const) for (const [name, userAgent] of Object.entries(PHONE_NAMES)) {
    const { context, page, camera, stats, words, files } = await cameraPage({ width: 390, height: 844 }, language, { refuse: "NotAllowedError", userAgent });
    try {
      const help = camera.getByRole("alert");
      await help.getByRole("heading", { name: name === "line" ? words.insideApp : words.blocked, exact: true }).waitFor();
      assert.deepEqual(await help.getByRole("listitem").allTextContents(), name === "line" ? [] : [`1${name === "chrome" ? words.menuStep : words.iconStep}`, `2${words.turnOn}`]);
      // The filled button is the one that helps most.
      assert.equal(await help.locator("button.bg-primary").textContent(), name === "line" ? words.phone : words.tryAgain);
      assert.equal(await help.getByRole("link", { name: words.openOutside }).count(), Number(name === "line"));
      if (name === "line") assert.match((await help.getByRole("link").getAttribute("href"))!, /[?&]openExternalBrowser=1$/);
      if (language === "en") await shot(page, `camera-blocked-${name}`);
      // Try again asks once more.
      await help.getByRole("button", { name: words.tryAgain, exact: true }).click();
      await page.waitForFunction(() => (window as unknown as { cameraStats: { asked: number } }).cameraStats.asked === 2);
      await help.getByRole("heading", { level: 3 }).waitFor();
      const chooser = page.waitForEvent("filechooser");
      await help.getByRole("button", { name: words.phone, exact: true }).click();
      const input = await chooser;
      assert.equal(await input.element().getAttribute("capture"), "environment");
      await input.setFiles({ name: "IMG_1.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") });
      await files.filter({ hasText: "image/png:true" }).waitFor();
      await camera.waitFor({ state: "detached" });
      assert.equal((await stats()).running, 0);
    } finally { await context.close(); }
  }
});

test("a question that was only closed can come again, and a computer without a camera offers files", async () => {
  const closed = await cameraPage(undefined, "en", { refuse: "NotAllowedError", permission: "prompt" });
  try {
    await closed.camera.getByText(closed.words.notAllowedYet, { exact: true }).waitFor();
    assert.equal(await closed.camera.getByRole("listitem").count(), 0);
  } finally { await closed.context.close(); }
  const none = await cameraPage({ width: 1280, height: 735 }, "en", { refuse: "NotFoundError" });
  try {
    await none.camera.getByRole("heading", { name: none.words.none, exact: true }).waitFor();
    assert.deepEqual(await none.camera.getByRole("alert").getByRole("button").allTextContents(), [none.words.tryAgain, none.words.choose]);
  } finally { await none.context.close(); }
});

test("grouped timeline note close and Escape restore focus to the originating group trigger even for timestamp-only entries after rerender", async () => {
  const { context, page, errors } = await harness("case=viewer-grouped-video", { width: 320, height: 740 }, "en", { hasTouch: true });
  try {
    const groupTrigger = page.locator("button[data-pin-group]").first();
    await groupTrigger.waitFor();
    await groupTrigger.focus();
    await page.keyboard.press("Enter");

    // Pick timestamp-only entry (no x/y overlay PinMarker) via keyboard.
    const group = page.getByRole("region", { name: /3 notes near/ });
    const timeOnlyBtn = group.getByRole("button", { name: /Timestamp-only grouped note/ });
    await timeOnlyBtn.waitFor();
    assert.equal(await group.getByRole("listitem").count(), 3);
    await shot(page, "media-timeline-expanded-320");
    for (let tab = 0; tab < 10 && !await timeOnlyBtn.evaluate(el => el === document.activeElement); tab++) {
      await page.keyboard.press("Tab");
    }
    assert.equal(await timeOnlyBtn.evaluate(el => el === document.activeElement), true);
    await page.keyboard.press("Enter");

    const details = page.locator("[data-note-details]");
    await details.getByText("Timestamp-only grouped note", { exact: true }).waitFor();
    assert.equal(await page.locator('button[data-pin-id="grp-time-only"]').count(), 0);
    await page.waitForFunction(() => Boolean(document.activeElement?.closest("[data-note-details]")));

    // Force a parent rerender with cloned annotations before closing with Escape.
    await page.evaluate(() => (window as unknown as { __bumpMediaHarness?: () => void }).__bumpMediaHarness?.());
    await page.locator("#harness-revision").filter({ hasText: "1" }).waitFor();
    await page.keyboard.press("Escape");
    await details.waitFor({ state: "hidden" });
    await page.waitForFunction(() => document.activeElement?.hasAttribute("data-pin-group") === true);

    // Repeat with pinned grouped note and explicit Close note button after another rerender.
    await page.keyboard.press("Enter");
    const pinnedBtn = group.getByRole("button", { name: /Pinned video note/ });
    await pinnedBtn.waitFor();
    await pinnedBtn.tap();
    await details.getByText("Pinned video note", { exact: true }).waitFor();
    await page.evaluate(() => (window as unknown as { __bumpMediaHarness?: () => void }).__bumpMediaHarness?.());
    await page.locator("#harness-revision").filter({ hasText: "2" }).waitFor();
    await details.getByRole("button", { name: copy("en", "closeNote"), exact: true }).click();
    await details.waitFor({ state: "hidden" });
    await page.waitForFunction(() => document.activeElement?.hasAttribute("data-pin-group") === true);
    await page.keyboard.press("Enter");
    await group.getByRole("button", { name: /Third grouped note/ }).tap();
    await details.getByText("Third grouped note", { exact: true }).waitFor();
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("a video keeps the time picked since a note was shown or its move began", async () => {
  const { context, page, errors } = await harness("case=viewer-grouped-video");
  try {
    const video = page.locator("video");
    const time = () => video.evaluate((element: HTMLVideoElement) => element.currentTime);
    const at = (seconds: number) => page.waitForFunction(value => Math.abs(document.querySelector("video")!.currentTime - value) < .05, seconds);
    await video.evaluate((element: HTMLVideoElement) => element.readyState >= 1 || new Promise(ready => element.addEventListener("loadedmetadata", ready, { once: true })));
    const show = page.getByRole("button", { name: "Show separate note" });
    await show.click();
    await at(.9);

    // A live change to the notes while the note is still highlighted.
    await video.evaluate((element: HTMLVideoElement) => { element.currentTime = .1; });
    await page.evaluate(() => (window as unknown as { __bumpMediaHarness?: () => void }).__bumpMediaHarness?.());
    await page.locator("#harness-revision").filter({ hasText: "1" }).waitFor();
    assert.ok(await time() < .2, "a live change pulled the video back to the note");

    await show.click();
    await at(.9);
    await page.getByRole("button", { name: copy("en", "repositionPin"), exact: true }).click();
    const slider = page.getByRole("slider").first();
    await slider.focus();
    await page.keyboard.press("Home");
    await at(0);
    // The highlight ends three seconds after the note was shown.
    await page.waitForTimeout(3_300);
    assert.ok(await time() < .2, "the end of the highlight pulled the video back to the note");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("a relative time keeps counting on an open page", async () => {
  const { context, page, errors } = await harness("case=updated-time");
  try {
    await page.clock.install();
    await page.reload();
    const shown = page.locator("#updated-time [aria-hidden]");
    await shown.filter({ hasText: "now" }).waitFor();
    await page.clock.fastForward(5 * 60_000);
    await shown.filter({ hasText: /^5m/ }).waitFor();
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("offscreen thumbnails are inert and excluded from keyboard while visible thumbnails and main next/prev stay accessible", async () => {
  const { context, page, errors } = await harness("case=viewer-thumbnails", { width: 320, height: 640 });
  try {
    // Wait for Embla IntersectionObserver to mark offscreen slides inert.
    await page.waitForFunction(() => {
      const thumbButtons = [...document.querySelectorAll<HTMLButtonElement>('button[aria-label^="Show media "]')];
      return thumbButtons.length === 8 && thumbButtons.some(btn => btn.closest("[inert]")) && thumbButtons.some(btn => !btn.closest("[inert]"));
    });

    const thumb1 = page.getByRole("button", { name: copy("en", "mediaNumber", { number: 1 }), exact: true });
    const thumb8 = page.locator(`button[aria-label="${copy("en", "mediaNumber", { number: 8 })}"]`);
    assert.equal(await thumb1.evaluate(el => Boolean(el.closest("[inert]"))), false);
    assert.equal(await thumb8.evaluate(el => Boolean(el.closest("[inert]"))), true);
    assert.equal(await thumb8.evaluate(el => el.closest('[aria-roledescription="slide"]')?.getAttribute("aria-hidden")), "true");

    // Visible thumbnail accepts keyboard focus; offscreen thumbnail refuses focus because it is inert.
    await thumb1.focus();
    assert.equal(await thumb1.evaluate(el => document.activeElement === el), true);
    await shot(page, "media-thumbnails-focus-320");
    assert.equal(await thumb8.evaluate(el => { (el as HTMLButtonElement).focus(); return document.activeElement === el; }), false);
    const thumbnailButtons = page.locator('button[aria-label^="Show media "]');
    let thumbnailTabs = 0;
    for (let tab = 0; tab < 8; tab++) {
      // Allow Embla SlideFocus scrolls and IntersectionObserver updates from the previous Tab to commit.
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const visibleBefore = await thumbnailButtons.evaluateAll(buttons => buttons
        .filter(button => !button.closest("[inert]"))
        .map(button => button.getAttribute("aria-label")));
      await page.keyboard.press("Tab");
      const focusedThumbnail = await page.evaluate(() => document.activeElement?.matches('button[aria-label^="Show media "]')
        ? document.activeElement.getAttribute("aria-label") : null);
      if (focusedThumbnail) {
        thumbnailTabs++;
        assert.ok(visibleBefore.includes(focusedThumbnail), `${focusedThumbnail} was visible before receiving focus`);
      }
    }
    assert.ok(thumbnailTabs > 0);


    // Main carousel Next control remains accessible and advances through slides to reveal offscreen thumbnails.
    const next = page.getByRole("button", { name: copy("en", "nextSlide"), exact: true });
    assert.equal(await next.evaluate(el => Boolean(el.closest("[inert]"))), false);
    await next.focus();
    assert.equal(await next.evaluate(el => document.activeElement === el), true);
    for (let step = 0; step < 7; step++) {
      await next.click();
    }
    await page.getByText("8 / 8", { exact: true }).waitFor();
    await page.waitForFunction((label8) => {
      const el = document.querySelector<HTMLButtonElement>(`button[aria-label="${label8}"]`);
      return Boolean(el && !el.closest("[inert]"));
    }, copy("en", "mediaNumber", { number: 8 }));
    assert.equal(await thumb8.evaluate(el => { (el as HTMLButtonElement).focus(); return document.activeElement === el; }), true);
    assert.equal(await page.locator(`button[aria-label="${copy("en", "mediaNumber", { number: 1 })}"]`).evaluate(el => Boolean(el.closest("[inert]"))), true);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

const photoState = (page: Page) => page.evaluate(() => {
  const photo = document.querySelector<HTMLImageElement>('[aria-roledescription="slide"]:not([inert]) img[alt^="Attachment"]')!;
  const view = photo.closest("[data-zoomed]");
  const pin = document.querySelector("[data-pin-id]")?.getBoundingClientRect(), box = photo.getBoundingClientRect();
  return { name: photo.alt, width: Math.round(box.width), zoomed: view !== null, left: view?.scrollLeft ?? 0, top: view?.scrollTop ?? 0,
    pin: pin && [(pin.x + pin.width / 2 - box.x) / box.width, (pin.y + pin.height / 2 - box.y) / box.height].map(value => Math.round(value * 100)) };
});

test("a photo zooms by button, keys, double click and trackpad, and the mouse moves it", async () => {
  const { context, page, errors } = await harness("case=removed-note", { width: 560, height: 600 });
  try {
    await page.waitForFunction(() => document.querySelector<HTMLImageElement>('img[alt="Attachment 1.png"]')?.complete);
    const whole = await photoState(page), words = mediaUxCopy("en");
    assert.equal(whole.zoomed, false);
    await page.getByRole("button", { name: words.zoomIn, exact: true }).click();
    const near = await photoState(page);
    assert.ok(near.zoomed && near.width >= whole.width * 1.9, `the button makes it ${near.width} from ${whole.width}`);
    assert.ok(near.pin!.every((at, axis) => Math.abs(at - whole.pin![axis]) <= 1), `a note stays on its spot: ${near.pin} from ${whole.pin}`);
    // The keys work from any button of the viewer.
    await page.keyboard.press("+");
    const nearer = await photoState(page);
    assert.ok(nearer.width > near.width);
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowDown");
    const moved = await photoState(page);
    assert.ok(moved.name === whole.name && moved.left > nearer.left && moved.top > nearer.top, "arrow keys move the photo");
    await page.keyboard.press("-");
    assert.equal((await photoState(page)).width, near.width);
    await page.keyboard.press("0");
    assert.deepEqual(await photoState(page), whole);

    const photo = page.getByRole("img", { name: "Attachment 1.png" }), box = (await photo.boundingBox())!;
    const spot = { x: box.x + box.width * .25, y: box.y + box.height * .25 };
    await page.mouse.dblclick(spot.x, spot.y);
    const close = await photoState(page), after = (await photo.boundingBox())!;
    assert.ok(close.zoomed);
    // The photo ends at its own edge, so a spot near a corner may move a little.
    assert.ok(Math.abs((spot.x - after.x) / after.width - .25) < .13 && Math.abs((spot.y - after.y) / after.height - .25) < .13, "it grows around the spot");
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(at.x - 60, at.y - 30, { steps: 4 });
    await page.mouse.up();
    const dragged = await photoState(page);
    assert.deepEqual([dragged.left - close.left, dragged.top - close.top, dragged.name], [60, 30, whole.name]);
    await page.mouse.dblclick(at.x, at.y);
    assert.equal((await photoState(page)).zoomed, false);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -60);
    await page.keyboard.up("Control");
    await page.waitForFunction(() => document.querySelector("[data-zoomed]"));
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("two fingers zoom a photo and one finger then moves it, instead of going to the next one", async () => {
  const { context, page, errors } = await harness("case=removed-note", { width: 390, height: 664 }, "en", { isMobile: true, hasTouch: true });
  try {
    await page.waitForFunction(() => document.querySelector<HTMLImageElement>('img[alt="Attachment 1.png"]')?.complete);
    const session = await context.newCDPSession(page), whole = await photoState(page);
    const box = (await page.getByRole("img", { name: "Attachment 1.png" }).boundingBox())!, y = box.y + box.height / 2, middle = box.x + box.width / 2;
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", ...points: [number, number][]) => session.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
    const swipe = async (by: number) => {
      const from = middle - by / 2;
      await touch("touchStart", [from, y]);
      for (let step = 1; step <= 8; step++) await touch("touchMove", [from + by * step / 8, y]);
      await touch("touchEnd");
      await page.waitForTimeout(500);
    };
    await touch("touchStart", [middle - 30, y], [middle + 30, y]);
    for (let step = 1; step <= 6; step++) await touch("touchMove", [middle - 30 - step * 10, y], [middle + 30 + step * 10, y]);
    await touch("touchEnd");
    const near = await photoState(page);
    assert.ok(near.zoomed && Math.abs(near.width / whole.width - 3) < .1, `three times as far apart: ${near.width} from ${whole.width}`);
    assert.equal(await page.evaluate(() => window.visualViewport!.scale), 1, "the page keeps its size");
    await swipe(-90);
    const moved = await photoState(page);
    assert.equal(moved.name, "Attachment 1.png");
    assert.ok(moved.left > near.left + 40, `the photo moved from ${near.left} to ${moved.left}`);

    // A double tap shows all of it again, and then a swipe goes on.
    for (let tap = 0; tap < 2; tap++) await page.touchscreen.tap(middle, y);
    await page.waitForFunction(() => !document.querySelector("[data-zoomed]"));
    // More than half of the width, so it counts without being fast.
    await swipe(-230);
    await page.locator('[aria-roledescription="slide"]:not([inert]) img[alt="Attachment 2.png"]').waitFor();
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("corner pin overlays stay unclipped inside carousel bounds at 320 px and 200% zoom", async () => {
  const { context, page, errors } = await harness("case=viewer-corner-pins", { width: 320, height: 568 });
  try {
    await page.locator('button[data-pin-id="corner-br"]').waitFor();
    async function assertCornerPinsUnclipped(label: string) {
      const check = await page.evaluate(() => {
        const clip = document.querySelector('[aria-roledescription="carousel"] > div')!.getBoundingClientRect();
        const pins = [...document.querySelectorAll<HTMLElement>("button[data-pin-id]")].map(el => {
          const r = el.getBoundingClientRect();
          return { id: el.dataset.pinId, left: r.left, right: r.right, top: r.top, bottom: r.bottom };
        });
        return {
          clip: { left: clip.left, right: clip.right, top: clip.top, bottom: clip.bottom },
          pins,
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth,
        };
      });
      assert.ok(check.scrollWidth <= check.innerWidth, `${label}: horizontal overflow ${check.scrollWidth} > ${check.innerWidth}`);
      assert.equal(check.pins.length, 4);
      for (const pin of check.pins) {
        assert.ok(pin.left >= check.clip.left - 0.5, `${label} ${pin.id}: left ${pin.left} < ${check.clip.left}`);
        assert.ok(pin.right <= check.clip.right + 0.5, `${label} ${pin.id}: right ${pin.right} > ${check.clip.right}`);
        assert.ok(pin.top >= check.clip.top - 0.5, `${label} ${pin.id}: top ${pin.top} < ${check.clip.top}`);
        assert.ok(pin.bottom <= check.clip.bottom + 0.5, `${label} ${pin.id}: bottom ${pin.bottom} > ${check.clip.bottom}`);
      }
    }

    const cornerPins = [
      ["tl", "Top-left"],
      ["tr", "Top-right"],
      ["bl", "Bottom-left"],
      ["br", "Bottom-right"],
    ];
    const session = await context.newCDPSession(page);
    for (const zoom of [1, 2]) {
      await session.send("Emulation.setPageScaleFactor", { pageScaleFactor: zoom });
      await page.waitForFunction(scale => window.visualViewport?.scale === scale, zoom);
      for (const [id, name] of cornerPins) {
        const marker = page.locator(`button[data-pin-id="corner-${id}"]`);
        await marker.press("Enter");
        const details = page.locator("[data-note-details]");
        await details.getByText(`${name} corner note`, { exact: true }).waitFor();
        const label = `320px ${zoom * 100}% ${name}`;
        await assertCornerPinsUnclipped(label);
        const actions = await details.getByRole("button").evaluateAll(buttons => buttons.map(button => {
          const rect = button.getBoundingClientRect();
          return rect.left >= 0 && rect.right <= window.innerWidth + 0.5
            && rect.top >= 0 && rect.bottom <= window.innerHeight + 0.5;
        }));
        assert.equal(actions.length, 4, `${label}: all note actions rendered`);
        assert.ok(actions.every(Boolean), `${label}: every note action lies inside the layout viewport`);
        const close = details.getByRole("button", { name: copy("en", "closeNote"), exact: true });
        if (id === "tl") {
          await close.focus();
          await shot(page, `media-corner-note-320-zoom-${zoom * 100}`);
        }
        await close.press("Enter");
        await details.waitFor({ state: "hidden" });
        // Closing a note returns focus on the next frame. Let that finish before activating another pin.
        await page.waitForFunction(button => document.activeElement === button, await marker.elementHandle());
      }
    }
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("delayed note save prevents duplicate submissions and preserves draft text for inline retry after failure", async () => {
  const { context, page, errors } = await harness("case=viewer-delayed-save");
  try {
    await page.getByRole("button", { name: copy("en", "addPin"), exact: true }).click();
    await page.locator("img[data-pin-surface]").click({ position: { x: 40, y: 40 } });
    const textarea = page.getByPlaceholder(copy("en", "describeIssue"));
    await textarea.fill("Delayed note survives failure");

    const saveBtn = page.getByRole("button", { name: copy("en", "savePin"), exact: true });
    await saveBtn.click();
    // Attempt a rapid second click while in-flight; button must be disabled and only 1 call dispatched.
    assert.equal(await saveBtn.isDisabled(), true);
    await saveBtn.evaluate(el => (el as HTMLButtonElement).click());
    await page.locator("#save-calls").filter({ hasText: "1" }).waitFor();

    // Fail the first attempt: error renders inline and draft text remains intact.
    await page.evaluate(() => (window as unknown as { __mediaSaveControl?: { rejectNext: (m: string) => void } }).__mediaSaveControl?.rejectNext("Temporary save failure"));
    await page.getByRole("alert").filter({ hasText: copy("en", "genericError") }).waitFor();
    assert.equal(await textarea.inputValue(), "Delayed note survives failure");
    assert.equal(await saveBtn.isDisabled(), false);
    await shot(page, "media-note-save-retry");

    // Retry succeeds and creates the pin.
    await saveBtn.click();
    await page.locator("#save-calls").filter({ hasText: "2" }).waitFor();
    await page.evaluate(() => (window as unknown as { __mediaSaveControl?: { resolveNext: () => void } }).__mediaSaveControl?.resolveNext());
    await textarea.waitFor({ state: "hidden" });
    await page.locator('button[data-pin-id="saved-1"]').waitFor();
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("saving a note returns keyboard focus to Add note, even when the next frame comes first", async () => {
  const { context, page, errors } = await harness("case=viewer-delayed-save");
  try {
    const addNote = page.getByRole("button", { name: copy("en", "addPin"), exact: true });
    await addNote.click();
    await page.keyboard.press("Enter");
    await page.getByPlaceholder(copy("en", "describeIssue")).fill("Keep my place");
    await page.getByRole("button", { name: copy("en", "savePin"), exact: true }).click();
    await page.locator("#save-calls").filter({ hasText: "1" }).waitFor();
    // The browser may draw a frame before React has put Add note back. Force that order.
    await page.evaluate(() => {
      const schedule = window.requestAnimationFrame;
      window.requestAnimationFrame = callback => { window.requestAnimationFrame = schedule; callback(performance.now()); return 0; };
      (window as unknown as { __mediaSaveControl: { resolveNext: () => void } }).__mediaSaveControl.resolveNext();
    });
    await page.locator('button[data-pin-id="saved-1"]').waitFor();
    await page.waitForFunction(button => button === document.activeElement, await addNote.elementHandle());
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("the photo stays on screen while a new note's pin is moved on a phone", async () => {
  const { context, page, errors } = await harness("case=viewer-phone-workspace", { width: 320, height: 568 }, "en", { isMobile: true, hasTouch: true });
  try {
    const photo = page.getByRole("dialog").locator('img[alt="Phone photo.png"]');
    const tapPhoto = async (x: number, y: number) => {
      const box = (await photo.boundingBox())!;
      await photo.tap({ position: { x: box.width * x, y: box.height * y } });
    };
    // The photo fits its area, whatever the note form leaves for it.
    const assertShown = async (step: string) => {
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      const { width, height, room } = await photo.evaluate(element => {
        const { width, height } = element.getBoundingClientRect();
        return { width, height, room: element.parentElement!.parentElement!.getBoundingClientRect().height };
      });
      assert.ok(width > 0 && height > 0 && height <= room, `${step}: photo is ${width}×${height} in ${room}px`);
    };
    await page.getByRole("button", { name: copy("en", "addPin"), exact: true }).tap();
    await tapPhoto(.4, .4);
    await page.getByRole("textbox", { name: copy("en", "describeIssue") }).fill("Payment error");
    await assertShown("first spot");
    for (const [x, y] of [[.6, .5], [.3, .6]]) {
      await page.getByRole("button", { name: copy("en", "repositionPin"), exact: true }).tap();
      await assertShown("choosing a new spot");
      await tapPhoto(x, y);
      await assertShown("new spot chosen");
    }
    await page.setViewportSize({ width: 320, height: 320 });
    await assertShown("keyboard open");
    await page.setViewportSize({ width: 320, height: 568 });
    await assertShown("keyboard closed");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});
