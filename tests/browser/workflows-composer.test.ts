// Ticket creation, draft lifecycle, and attachment editing.
import { markupLabels } from "../../src/lib/markup-labels";
import { cameraCopy } from "../../src/lib/camera-copy";
import { mediaUxCopy } from "../../src/lib/media-ux-copy";
import { routingFieldCopy } from "../../src/features/routing/routing-field-copy";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { after } from "node:test";
import type { BrowserContext, Locator, Page } from "playwright";
import { api } from "../../convex/_generated/api";
import { EVIDENCE_DIR } from "../../scripts/browser-evidence";
import type { Id } from "../../convex/_generated/dataModel";
import { chatCopy } from "../../src/features/tickets/chat/chat-copy";
import { answer, chooseProject, convex, copy, draftFiles, editPicture, files, holdAnswer, isUpload, openDetails, openPart, projectSwitcher, suiteBrowser, workflowTest as test, open as openWith, seed, stats, type Language } from "./harness";
import { touchBox } from "./touch";

const browsers = suiteBrowser();
after(() => browsers.close());
const open = async (role: "staff" | "customer", language?: Language, configure?: (context: BrowserContext) => Promise<void>) => openWith(await browsers.get(), role, language, configure);

async function placeOnSurface(surface: Locator, x: number, y: number, input: "tap" | "click" = "tap") {
  await surface.scrollIntoViewIfNeeded();
  // The target can move during a keyboard resize or after changing tools.
  const settled = await surface.evaluate(async element => {
    const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    let previous = element.getBoundingClientRect();
    let stable = 0;
    for (let frame = 0; frame < 20 && stable < 2; frame++) {
      await nextFrame();
      const current = element.getBoundingClientRect();
      stable = current.width === previous.width && current.height === previous.height
        && current.x === previous.x && current.y === previous.y ? stable + 1 : 0;
      previous = current;
    }
    return stable === 2;
  });
  assert.ok(settled, "The editing surface should settle before placing a mark");
  const box = await surface.boundingBox();
  assert.ok(box);
  const position = { x: box.width * x, y: box.height * y };
  if (input === "tap") await surface.tap({ position });
  else await surface.click({ position });
}

async function attachLongReceipt(page: Page, name: string) {
  const data = await page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 1080; c.height = 6000;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = "#111"; ctx.font = "32px sans-serif";
    for (let y = 60; y < c.height; y += 100) ctx.fillText(`Receipt line ${y}`, 32, y);
    return c.toDataURL("image/png").split(",")[1];
  });
  await page.locator('[data-slot="ticket-draft-files"]').setInputFiles({ name, mimeType: "image/png", buffer: Buffer.from(data, "base64") });
}

test("mobile screenshot markup pans a long receipt and reviews the mask at its source position", async () => {
  const { context, page, errors, uploads } = await openWith(await browsers.get(), "customer", "en", undefined, {
    viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true,
  });
  try {
    const labels = markupLabels.en;
    const name = "long-receipt.png";
    await attachLongReceipt(page, name);
    await editPicture(page, name);
    const editor = page.getByRole("dialog", { name: copy("en", "editDraftImage"), exact: true });
    const button = (name: string) => editor.getByRole("button", { name, exact: true });
    const surface = editor.getByRole("application");
    const viewport = surface.locator("../..");
    // Phones open the zoom and fit controls from the zoom level beside Undo/Redo.
    await editor.getByRole("button", { name: new RegExp(`^${labels.zoomLevel} \\d+%$`) }).tap();
    await page.locator("[data-markup-view-popup]").getByRole("button", { name: labels.fitWidth, exact: true }).tap();
    await button(labels.pan).tap();
    await viewport.scrollIntoViewIfNeeded();
    const available = (await viewport.boundingBox())!;
    const before = await viewport.evaluate(el => el.scrollTop);
    const finger = { x: available.x + 100, y: available.y + available.height * 0.7 };
    const cdp = await context.newCDPSession(page);
    try {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [finger] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: finger.x, y: finger.y - 110 }] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      assert.ok(await viewport.evaluate(el => el.scrollTop) > before + 70);
      const x = available.x + available.width * .5, y = available.y + available.height * .5;
      const pinch = (delta: number) => [{ x: x - delta, y, id: 0 }, { x: x + delta, y, id: 1 }];
      const widthBeforePinch = (await surface.boundingBox())!.width;
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pinch(25) });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pinch(45) });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await page.waitForFunction(({ el, width }) => el.getBoundingClientRect().width > width * 1.3,
        { el: (await surface.elementHandle())!, width: widthBeforePinch });
    } finally { await cdp.detach(); }
    await button(labels.mask).tap();
    await viewport.scrollIntoViewIfNeeded();
    const visible = (await viewport.boundingBox())!, source = (await surface.boundingBox())!;
    assert.ok(source.width > 300 && source.height > visible.height * 3);
    assert.ok(await editor.locator("canvas").evaluate(el => (el as HTMLCanvasElement).height < 1200));
    const x = visible.x + visible.width / 2, y = visible.y + visible.height / 2;
    const sample = { x: (x - source.x) / source.width, y: (y - source.y) / source.height };
    await page.touchscreen.tap(x - 24, y - 16);
    await page.touchscreen.tap(x + 24, y + 16);
    await button(labels.review).tap();
    const preview = editor.locator("img");
    await preview.waitFor();
    await button(labels.fitWidth).tap();
    const measured = (await preview.boundingBox())!;
    assert.ok(measured.width > 300 && measured.height > 1200);
    const pixel = await preview.evaluate(async (el, pos) => {
      const img = el as HTMLImageElement; await img.decode();
      const ctx = document.createElement("canvas").getContext("2d")!;
      ctx.drawImage(img, Math.floor(pos.x * img.naturalWidth), Math.floor(pos.y * img.naturalHeight), 1, 1, 0, 0, 1, 1);
      return Array.from(ctx.getImageData(0, 0, 1, 1).data);
    }, sample);
    assert.deepEqual(pixel, [24, 35, 48, 255]);
    assert.equal(uploads(), 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("desktop screenshot markup keeps its zoom center and Fine-tune selection on a short screen", async () => {
  const { context, page } = await openWith(await browsers.get(), "customer", "en", undefined, {
    viewport: { width: 1280, height: 500 },
  });
  try {
    const labels = markupLabels.en;
    const name = "desktop-receipt.png";
    await attachLongReceipt(page, name);
    await editPicture(page, name);
    const dialog = page.getByRole("dialog", { name: copy("en", "editDraftImage"), exact: true });
    const control = (label: string) => dialog.getByRole("button", { name: label, exact: true });
    const surface = dialog.getByRole("application", { name: labels.canvasLabel });
    const viewport = surface.locator("../..");
    const center = () => surface.evaluate(el => {
      const photo = el.getBoundingClientRect();
      const frame = el.parentElement!.parentElement!;
      const bounds = frame.getBoundingClientRect();
      return {
        x: (bounds.left + frame.clientLeft + frame.clientWidth / 2 - photo.left) / photo.width,
        y: (bounds.top + frame.clientTop + frame.clientHeight / 2 - photo.top) / photo.height,
      };
    });
    await viewport.waitFor();
    for (let step = 0; step < 4; step++) {
      await control(labels.zoomIn).click();
      const point = await center();
      assert.ok(Math.abs(point.x - 0.5) < 0.02 && Math.abs(point.y - 0.5) < 0.02,
        `Zoom step ${step + 1} keeps the receipt centered (${point.x}, ${point.y})`);
    }

    const frame = (await viewport.boundingBox())!;
    await page.mouse.click(frame.x + frame.width / 2, frame.y + frame.height / 2);
    await control(labels.circle).click();
    const tune = control(labels.fineTune);
    await tune.press("Enter");
    const panel = dialog.getByRole("group", { name: labels.fineTune, exact: true });
    await panel.waitFor();
    assert.ok(await panel.evaluate(el => el === document.activeElement && el.matches(":focus-visible")));
    const marks = panel.getByRole("combobox", { name: labels.marks });
    await marks.focus();
    await marks.selectOption({ index: 1 });
    assert.ok(await marks.evaluate(el => el === document.activeElement));
    assert.equal(await control(labels.select).getAttribute("aria-pressed"), "true");
    await panel.getByRole("spinbutton", { name: `${labels.width} (px)`, exact: true }).waitFor();
    await viewport.evaluate(el => { el.scrollLeft = 0; });
    const narrowed = await viewport.evaluate(el => el.clientWidth);
    const surfaceElement = (await surface.elementHandle())!;
    await page.waitForFunction(surface => {
      const frame = surface.parentElement!.parentElement!;
      const canvas = frame.querySelector("canvas")!;
      return canvas.offsetLeft === 0 && Math.abs(canvas.getBoundingClientRect().width - frame.clientWidth) < 1;
    }, surfaceElement);
    await tune.click();
    await page.waitForFunction(({ surface, narrowed }) => {
      const frame = surface.parentElement!.parentElement!;
      const canvas = frame.querySelector("canvas")!;
      return frame.clientWidth > narrowed && Math.abs(canvas.getBoundingClientRect().width - frame.clientWidth) < 1;
    }, { surface: surfaceElement, narrowed });

    await tune.click();
    await control(labels.undo).click();
    await panel.waitFor({ state: "hidden" });
    await control(labels.redo).click();
    assert.equal(await tune.getAttribute("aria-expanded"), "false");
    const review = (await control(labels.review).boundingBox())!;
    assert.ok(review.y + review.height <= 500);
  } finally { await context.close(); }
});

test("screenshot markup wheel resizes a newly placed circle in one undo step while keeping receipt scroll, Pan, modifiers and Eraser intact", async () => {
  const { context, page, errors, uploads } = await open("customer", "en");
  try {
    const labels = markupLabels.en;
    const name = "wheel-receipt.png";
    await attachLongReceipt(page, name);
    await editPicture(page, name);
    const dialog = page.getByRole("dialog", { name: copy("en", "editDraftImage"), exact: true });
    const control = (label: string) => dialog.getByRole("button", { name: label, exact: true });
    const surface = dialog.getByRole("application", { name: labels.canvasLabel });
    const viewport = surface.locator("../..");
    const slider = dialog.getByRole("slider", { name: labels.circleSize, exact: true });
    const readCircle = () => surface.locator("ellipse").first().evaluate(el => ({
      cx: Number(el.getAttribute("cx")),
      cy: Number(el.getAttribute("cy")),
      width: Math.round(Number(el.getAttribute("rx")) * 2),
      height: Math.round(Number(el.getAttribute("ry")) * 2),
    }));
    const waitForWidth = (value: number, direction: "larger" | "smaller") =>
      page.waitForFunction(({ value, direction }) => {
        const mark = document.querySelector('[role="application"] ellipse');
        const width = Number(mark?.getAttribute("rx")) * 2;
        return mark && (direction === "larger" ? width > value : width < value);
      }, { value, direction });
    const screenPoint = (sourceX: number, sourceY: number) => surface.evaluate((el, pt) => {
      const rect = el.getBoundingClientRect();
      const [, , W, H] = (el.getAttribute("viewBox") ?? "0 0 1 1").split(" ").map(Number);
      return { x: rect.left + (pt.x / W) * rect.width, y: rect.top + (pt.y / H) * rect.height };
    }, { x: sourceX, y: sourceY });

    await control(labels.fitWidth).click();
    await viewport.scrollIntoViewIfNeeded();
    await viewport.evaluate(el => { el.scrollTop = 500; });
    const visible = (await viewport.boundingBox())!;
    assert.ok(await viewport.evaluate(el => el.scrollHeight > el.clientHeight * 3));

    // Place a circle in the default Circle tool: it is immediately selected without an extra click.
    assert.equal(await control(labels.circle).getAttribute("aria-pressed"), "true");
    const placePoint = { x: visible.x + visible.width / 2, y: visible.y + visible.height * 0.6 };
    await page.mouse.click(placePoint.x, placePoint.y);
    assert.equal(await control(labels.select).getAttribute("aria-pressed"), "true");
    await dialog.getByText(labels.hintResizeCircle, { exact: true }).waitFor();
    await slider.waitFor();
    assert.equal(await control(labels.fineTune).getAttribute("aria-expanded"), "false");
    assert.equal(await dialog.getByRole("spinbutton", { name: `${labels.width} (px)`, exact: true }).count(), 0);
    const initial = await readCircle();
    assert.equal(Number(await slider.inputValue()), initial.width);
    assert.equal(await slider.getAttribute("aria-valuetext"), labels.sizeValue(initial.width, initial.height));

    // Wheel UP burst with the mouse stationary where the circle was placed (no extra click or move):
    // grows proportionally around center in one undo unit.
    const scrollBeforeWheel = await viewport.evaluate(el => el.scrollTop);
    await page.mouse.wheel(0, -120);
    await waitForWidth(initial.width, "larger");
    await control(labels.undo).click();
    assert.equal((await readCircle()).width, initial.width);
    // Dispatch a single burst in the browser. A busy CI scheduler can pause between driver commands.
    await surface.evaluate((el, point) => {
      for (let i = 0; i < 4; i++) {
        const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: point.x, clientY: point.y, deltaY: -60 });
        if (el.dispatchEvent(event)) throw new Error("Selected circle did not consume the resize gesture");
      }
    }, placePoint);
    await waitForWidth(initial.width + 20, "larger");
    const grown = await readCircle();
    assert.ok(grown.width > initial.width + 20 && grown.height > initial.height + 10, `wheel up grew circle (${initial.width}x${initial.height} -> ${grown.width}x${grown.height})`);
    assert.ok(Math.abs(grown.cx - initial.cx) <= 1 && Math.abs(grown.cy - initial.cy) <= 1, "wheel up preserved center");
    assert.ok(Math.abs(grown.width / grown.height - initial.width / initial.height) < 0.05, "wheel up preserved aspect ratio");
    assert.equal(await viewport.evaluate(el => el.scrollTop), scrollBeforeWheel, "wheel over selected circle did not scroll receipt");
    assert.equal(Number(await slider.inputValue()), grown.width);
    await dialog.getByRole("status").filter({ hasText: labels.resized(labels.markName("circle", 1), grown.width, grown.height) }).waitFor();

    await control(labels.undo).click();
    const afterUndo = await readCircle();
    assert.deepEqual({ width: afterUndo.width, height: afterUndo.height }, { width: initial.width, height: initial.height });
    await control(labels.redo).click();
    const afterRedo = await readCircle();
    assert.deepEqual({ width: afterRedo.width, height: afterRedo.height }, { width: grown.width, height: grown.height });

    // Wheel DOWN burst shrinks the circle around the same center.
    const grownCenter = await screenPoint(grown.cx, grown.cy);
    await page.mouse.move(grownCenter.x, grownCenter.y);
    await page.mouse.wheel(0, 120);
    await waitForWidth(grown.width - 15, "smaller");
    const shrunk = await readCircle();
    assert.ok(shrunk.width < grown.width - 15 && shrunk.height < grown.height - 5, `wheel down shrank circle (${grown.width}x${grown.height} -> ${shrunk.width}x${shrunk.height})`);
    assert.ok(Math.abs(shrunk.cx - initial.cx) <= 1 && Math.abs(shrunk.cy - initial.cy) <= 1, "wheel down preserved center");
    await dialog.getByRole("status").filter({ hasText: labels.resized(labels.markName("circle", 1), shrunk.width, shrunk.height) }).waitFor();

    // Modified (pinch/Ctrl/Meta/Alt/Shift) and horizontal wheel events pass through without preventDefault or resizing.
    const shrunkCenter = await screenPoint(shrunk.cx, shrunk.cy);
    for (const init of [
      { deltaY: -120, ctrlKey: true },
      { deltaY: -120, metaKey: true },
      { deltaY: -120, altKey: true },
      { deltaY: -120, shiftKey: true },
      { deltaX: 120, deltaY: -20 },
    ]) {
      const notCanceled = await surface.evaluate((el, opts) =>
        el.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, ...opts })), { ...init, clientX: shrunkCenter.x, clientY: shrunkCenter.y });
      assert.equal(notCanceled, true, `modified/horizontal wheel not prevented: ${JSON.stringify(init)}`);
    }
    await page.mouse.move(shrunkCenter.x, shrunkCenter.y);
    await page.mouse.wheel(120, -20);
    assert.equal((await readCircle()).width, shrunk.width);
    await page.waitForTimeout(300);

    // Wheel outside the circle scrolls the receipt; continuing that burst over the circle still scrolls instead of resizing.
    await viewport.scrollIntoViewIfNeeded();
    const visibleForOutside = (await viewport.boundingBox())!;
    const outside = { x: visibleForOutside.x + 16, y: visibleForOutside.y + 16 };
    const scrollBeforeOutside = await viewport.evaluate(el => el.scrollTop);
    await page.mouse.move(outside.x, outside.y);
    await page.mouse.wheel(0, 120);
    await page.waitForFunction(({ el, prev }) => el.scrollTop > prev + 40, { el: (await viewport.elementHandle())!, prev: scrollBeforeOutside });
    await page.waitForTimeout(300);
    const circleAfterOutsideScroll = await screenPoint(shrunk.cx, shrunk.cy);
    const uncanceled = await surface.evaluate((el, { outside, center }) => {
      // Dispatch the two events in one burst even on a loaded CI machine.
      const send = (point: { x: number; y: number }, deltaY: number) =>
        el.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: point.x, clientY: point.y, deltaY }));
      return [send(outside, 120), send(center, -100)];
    }, { outside, center: circleAfterOutsideScroll });
    assert.deepEqual(uncanceled, [true, true]);
    assert.equal((await readCircle()).width, shrunk.width, "momentum crossing circle from outside burst did not resize");
    await page.waitForTimeout(300);

    // One-click Pan mode leaves wheel scrolling over the circle intact.
    await control(labels.pan).click();
    assert.equal(await control(labels.pan).getAttribute("aria-pressed"), "true");
    await viewport.scrollIntoViewIfNeeded();
    const panCircleCenter = await screenPoint(shrunk.cx, shrunk.cy);
    const scrollBeforePan = await viewport.evaluate(el => el.scrollTop);
    await page.mouse.move(panCircleCenter.x, panCircleCenter.y);
    await page.mouse.wheel(0, 120);
    await page.waitForFunction(({ el, prev }) => el.scrollTop > prev + 40, { el: (await viewport.elementHandle())!, prev: scrollBeforePan });
    assert.equal((await readCircle()).width, shrunk.width, "wheel over circle in Pan mode did not resize");
    await page.waitForTimeout(300);

    // Switch back to Select and exercise the Circle size slider (wheel over slider, drag undo grouping, buttons, keyboard).
    await control(labels.select).click();
    assert.equal(await control(labels.select).getAttribute("aria-pressed"), "true");
    await slider.scrollIntoViewIfNeeded();
    const sliderBox = (await slider.boundingBox())!;
    await page.mouse.move(sliderBox.x + sliderBox.width / 2, sliderBox.y + sliderBox.height / 2);
    await page.mouse.wheel(0, -100);
    await waitForWidth(shrunk.width, "larger");
    const afterSliderWheel = await readCircle();
    assert.ok(afterSliderWheel.width > shrunk.width, "wheel over Circle size control grew circle");
    await dialog.getByRole("status").filter({ hasText: labels.resized(labels.markName("circle", 1), afterSliderWheel.width, afterSliderWheel.height) }).waitFor();

    await control(labels.larger).click();
    const afterLarger = await readCircle();
    assert.ok(afterLarger.width > afterSliderWheel.width);
    await control(labels.smaller).click();
    const afterSmaller = await readCircle();
    assert.ok(afterSmaller.width < afterLarger.width);

    // Slider drag across multiple values groups into one undo unit.
    const preDragWidth = afterSmaller.width;
    const minVal = Number(await slider.getAttribute("min"));
    const maxVal = Number(await slider.getAttribute("max"));
    const frac = (preDragWidth - minVal) / Math.max(1, maxVal - minVal);
    const dragStart = frac < 0.5 ? 0.6 : 0.4;
    const dragMid = frac < 0.5 ? 0.72 : 0.28;
    const dragEnd = frac < 0.5 ? 0.85 : 0.15;
    const dragBox = (await slider.boundingBox())!;
    await page.mouse.move(dragBox.x + dragBox.width * dragStart, dragBox.y + dragBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(dragBox.x + dragBox.width * dragMid, dragBox.y + dragBox.height / 2, { steps: 3 });
    await page.mouse.move(dragBox.x + dragBox.width * dragEnd, dragBox.y + dragBox.height / 2, { steps: 3 });
    await page.mouse.up();
    const afterDrag = await readCircle();
    assert.notEqual(afterDrag.width, preDragWidth);
    await control(labels.undo).click();
    assert.equal((await readCircle()).width, preDragWidth, "one Undo reversed multi-step slider drag");

    await slider.focus();
    await slider.press("PageUp");
    const afterPageUp = await readCircle();
    assert.ok(afterPageUp.width > preDragWidth);

    // Fine-tune disclosure exposes exact dimensions and independent width editing.
    const fineTune = control(labels.fineTune);
    await fineTune.click();
    assert.equal(await fineTune.getAttribute("aria-expanded"), "true");
    const widthInput = dialog.getByRole("spinbutton", { name: `${labels.width} (px)`, exact: true });
    const heightInput = dialog.getByRole("spinbutton", { name: `${labels.height} (px)`, exact: true });
    assert.equal(Number(await widthInput.inputValue()), afterPageUp.width);
    assert.equal(Number(await heightInput.inputValue()), afterPageUp.height);
    await widthInput.fill(String(afterPageUp.width + 12));
    await widthInput.press("Enter");
    assert.equal(Number(await widthInput.inputValue()), afterPageUp.width + 12);
    assert.equal(Number(await heightInput.inputValue()), afterPageUp.height);
    await dialog.getByRole("group", { name: labels.outline, exact: true }).waitFor();

    // Mask hides Circle size slider; Eraser ignores wheel resize, erases circle, and Undo restores it.
    await control(labels.mask).click();
    await viewport.evaluate((el, top) => { el.scrollTop = top; }, scrollBeforeWheel);
    await viewport.scrollIntoViewIfNeeded();
    const refreshedVisible = (await viewport.boundingBox())!;
    await page.mouse.click(refreshedVisible.x + 40, refreshedVisible.y + 40);
    await page.mouse.click(refreshedVisible.x + 140, refreshedVisible.y + 90);
    assert.equal(await slider.count(), 0, "Circle size slider is hidden when a mask is selected");

    await control(labels.eraser).click();
    assert.equal(await control(labels.eraser).getAttribute("aria-pressed"), "true");
    await viewport.evaluate((el, top) => { el.scrollTop = top; }, scrollBeforeWheel);
    await viewport.scrollIntoViewIfNeeded();
    const beforeErase = await readCircle();
    const scrollBeforeEraseWheel = await viewport.evaluate(el => el.scrollTop);
    const eraseWheelPoint = await screenPoint(beforeErase.cx, beforeErase.cy);
    await page.mouse.move(eraseWheelPoint.x, eraseWheelPoint.y);
    await page.mouse.wheel(0, -100);
    await page.waitForFunction(({ el, prev }) => el.scrollTop < prev - 40, { el: (await viewport.elementHandle())!, prev: scrollBeforeEraseWheel });
    assert.equal((await readCircle()).width, beforeErase.width, "wheel in Eraser mode did not resize circle");
    await page.waitForTimeout(300);
    const eraseClickPoint = await screenPoint(beforeErase.cx, beforeErase.cy);
    await page.mouse.click(eraseClickPoint.x, eraseClickPoint.y);
    assert.equal(await surface.locator("ellipse").count(), 0, "Eraser removed the circle");
    await control(labels.undo).click();
    assert.equal(await surface.locator("ellipse").count(), 2, "Undo restored the erased circle");

    // Immediate Review after a wheel burst flushes and exports the resized circle without waiting for quiet.
    await viewport.scrollIntoViewIfNeeded();
    const restored = await readCircle();
    const circleStroke = await surface.locator("ellipse").nth(1).evaluate(el => Number(el.getAttribute("stroke-width")));
    const restoredCenter = await screenPoint(restored.cx, restored.cy);
    await page.mouse.move(restoredCenter.x, restoredCenter.y);
    for (let i = 0; i < 2; i++) await page.mouse.wheel(0, -100);
    await waitForWidth(restored.width + 40, "larger");
    const flushed = await readCircle();
    assert.ok(flushed.width > restored.width + 40);
    await control(labels.review).click();
    const preview = dialog.getByRole("img", { name: labels.reviewTitle });
    await preview.waitFor();
    const redExtent = await preview.evaluate(async element => {
      const img = element as HTMLImageElement;
      await img.decode();
      const c = document.createElement("canvas");
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      const ctx = c.getContext("2d")!;
      ctx.drawImage(img, 0, 0);
      const data = ctx.getImageData(0, 0, c.width, c.height).data;
      let count = 0, minX = c.width, maxX = -1;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] > 140 && data[i + 1] < 100 && data[i + 2] < 100) {
          count++;
          const x = (i / 4) % c.width;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
        }
      }
      return { count, spanX: maxX >= minX ? maxX - minX + 1 : 0, naturalWidth: c.width };
    });
    const scaleX = redExtent.naturalWidth / 1080;
    const expectedWidth = flushed.width * scaleX;
    const tolerance = Math.max(6, circleStroke * scaleX + 6);
    assert.ok(redExtent.count > 50, `reviewed image contains exported circle pixels (${redExtent.count})`);
    assert.ok(
      Math.abs(redExtent.spanX - expectedWidth) <= tolerance,
      `exported red span ${redExtent.spanX} px matches resized circle ${expectedWidth.toFixed(1)} px (±${tolerance.toFixed(1)} px)`,
    );
    assert.ok(
      redExtent.spanX > restored.width * scaleX + 6,
      `exported red span ${redExtent.spanX} px exceeds pre-burst width ${(restored.width * scaleX).toFixed(1)} px`,
    );
    assert.equal(uploads(), 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("narrow touch screenshot markup keeps primary tools, Circle size slider and Fine-tune within 320 px", async () => {
  const { context, page, errors, uploads } = await openWith(await browsers.get(), "customer", "en", undefined, {
    viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true,
  });
  try {
    const labels = markupLabels.en;
    const name = "portrait-receipt.png";
    await attachLongReceipt(page, name);
    await editPicture(page, name);
    const dialog = page.getByRole("dialog", { name: copy("en", "editDraftImage"), exact: true });
    const control = (label: string) => dialog.getByRole("button", { name: label, exact: true });
    const surface = dialog.getByRole("application", { name: labels.canvasLabel });
    const assertNoOverflow = async (stage: string) => {
      const overflow = await dialog.evaluate(el => ({
        doc: document.documentElement.scrollWidth - window.innerWidth,
        dialog: el.scrollWidth - el.clientWidth,
      }));
      assert.ok(overflow.doc <= 0, `${stage}: document overflow ${overflow.doc}`);
      assert.ok(overflow.dialog <= 0, `${stage}: dialog overflow ${overflow.dialog}`);
    };

    await surface.waitFor();
    await assertNoOverflow("initial 320px editor");
    // No standalone view row: the photo starts right under the tools; zoom level and Undo/Redo share the row under it.
    const tools = (await dialog.getByRole("group", { name: labels.tools, exact: true }).boundingBox())!;
    const frame = (await surface.locator("../..").boundingBox())!;
    assert.ok(frame.y - (tools.y + tools.height) <= 16, `photo follows the tools (gap ${frame.y - tools.y - tools.height})`);
    const viewToggle = page.locator("[data-markup-view-trigger]");
    const toggleBox = (await viewToggle.boundingBox())!, undoBox = (await control(labels.undo).boundingBox())!;
    assert.ok(toggleBox.y >= frame.y + frame.height && Math.abs(undoBox.y - toggleBox.y) <= 1, "zoom level and Undo sit together under the photo");
    assert.equal(await viewToggle.getAttribute("aria-expanded"), "false");
    for (const label of [labels.select, labels.pan, labels.circle, labels.crop, labels.mask, labels.eraser, labels.undo, labels.redo]) {
      const box = await touchBox(control(label));
      assert.ok(box && box.width >= 44 && box.height >= 44, `${label} has a 44 × 44 px touch target`);
    }
    const toggleTarget = await touchBox(viewToggle);
    assert.ok(toggleTarget.width >= 44 && toggleTarget.height >= 44, "zoom level has a 44 × 44 px touch target");
    await control(labels.mask).tap();
    await placeOnSurface(surface, 0.5, 0.35);
    const secondCorner = dialog.getByText(labels.hintSecondCorner, { exact: true }).and(dialog.locator("span"));
    await secondCorner.waitFor();
    const imageWithCorner = (await surface.boundingBox())!;
    await viewToggle.tap();
    assert.equal(await viewToggle.getAttribute("aria-expanded"), "true");
    const zoom = page.locator("[data-markup-view-popup]");
    await zoom.waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "Zoom does not overflow at 320px");
    assert.deepEqual(await page.locator('svg[role="application"]').boundingBox(), imageWithCorner, "Opening Zoom leaves the fitted photo in place");
    for (const label of [labels.zoomIn, labels.zoomOut, labels.fitWidth, labels.fitImage, labels.closeZoom]) {
      const box = await touchBox(zoom.getByRole("button", { name: label, exact: true }));
      assert.ok(box && box.width >= 44 && box.height >= 44, `${label} has a 44 × 44 px touch target`);
    }
    await page.keyboard.press("Escape");
    await zoom.waitFor({ state: "hidden" });
    assert.equal(await viewToggle.getAttribute("aria-expanded"), "false");
    assert.ok(await secondCorner.isVisible(), "Escape closes Zoom before canceling the pending corner");
    await page.waitForFunction(button => document.activeElement === button, await viewToggle.elementHandle());
    await viewToggle.tap();
    await zoom.waitFor();
    await page.touchscreen.tap(imageWithCorner.x + imageWithCorner.width / 2, imageWithCorner.y + imageWithCorner.height / 3);
    await zoom.waitFor({ state: "hidden" });
    assert.ok(await secondCorner.isVisible(), "Tapping the image to dismiss Zoom does not complete the mask");
    await control(labels.circle).tap();
    const circleBoxBefore = (await control(labels.circle).boundingBox())!;
    await control(labels.pan).tap();
    const circleBoxAfterPan = (await control(labels.circle).boundingBox())!;
    assert.ok(Math.abs(circleBoxAfterPan.x - circleBoxBefore.x) <= 1 && Math.abs(circleBoxAfterPan.y - circleBoxBefore.y) <= 1, "mode switch kept toolbar buttons stationary");
    await control(labels.circle).tap();
    assert.equal(await control(labels.circle).getAttribute("aria-pressed"), "true");

    const surfaceBox = (await surface.boundingBox())!;
    await surface.tap({ position: { x: surfaceBox.width * 0.5, y: surfaceBox.height * 0.5 } });
    const slider = dialog.getByRole("slider", { name: labels.circleSize, exact: true });
    await slider.waitFor();
    assert.equal(await control(labels.fineTune).getAttribute("aria-expanded"), "false");
    await assertNoOverflow("selected circle at 320px");
    await dialog.getByText(labels.hintTouchSize, { exact: true }).waitFor();
    await placeOnSurface(surface, 0.5, 0.15);
    await slider.waitFor({ state: "hidden" });
    const circle = surface.locator("ellipse").first();
    const fitted = (await surface.boundingBox())!;
    const center = (await circle.boundingBox())!;
    const sourceCenter = [await circle.getAttribute("cx"), await circle.getAttribute("cy")];
    await page.mouse.move(center.x + center.width / 2, center.y + center.height / 2);
    await page.mouse.down();
    await slider.waitFor();
    await surface.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    assert.deepEqual(await surface.boundingBox(), fitted, "The fitted portrait stays fixed while selecting a circle");
    await page.mouse.up();
    assert.deepEqual([await circle.getAttribute("cx"), await circle.getAttribute("cy")], sourceCenter, "Selecting a circle does not move it");

    for (const label of [labels.smaller, labels.larger]) {
      const box = await touchBox(control(label));
      assert.ok(box && box.width >= 44 && box.height >= 44, `${label} has a 44 px touch target`);
    }
    const beforeSize = Number(await slider.inputValue());
    await control(labels.larger).tap();
    const largerSize = Number(await slider.inputValue());
    assert.ok(largerSize > beforeSize);
    await control(labels.smaller).tap();
    assert.ok(Number(await slider.inputValue()) < largerSize);

    await control(labels.fineTune).tap();
    assert.equal(await control(labels.fineTune).getAttribute("aria-expanded"), "true");
    await dialog.getByRole("spinbutton", { name: `${labels.width} (px)`, exact: true }).waitFor();
    await dialog.getByRole("group", { name: labels.outline, exact: true }).waitFor();
    await assertNoOverflow("expanded fine-tune");

    // Model a software keyboard shrinking the visual viewport independently of CSS layout.
    await page.evaluate(() => {
      const viewport = window.visualViewport!;
      Object.defineProperty(viewport, "height", { configurable: true, value: 320 });
      viewport.dispatchEvent(new Event("resize"));
    });
    const widthField = dialog.getByRole("spinbutton", { name: `${labels.width} (px)`, exact: true });
    await widthField.scrollIntoViewIfNeeded();
    const previousWidth = Number(await widthField.inputValue());
    await widthField.fill(String(previousWidth + 5));
    await widthField.press("Enter");
    assert.equal(Number(await widthField.inputValue()), previousWidth + 5);
    const reviewAction = (await control(labels.review).boundingBox())!;
    assert.ok(reviewAction.y + reviewAction.height <= 320);
    await page.evaluate(() => {
      const viewport = window.visualViewport!;
      Reflect.deleteProperty(viewport, "height");
      viewport.dispatchEvent(new Event("resize"));
    });
    await control(labels.fineTune).tap();
    await control(labels.eraser).tap();
    // Use source coordinates so the point stays on the circle as the photo refits without the size controls.
    const centerInPhoto = await circle.evaluate(element => {
      const mark = element as SVGEllipseElement;
      const { width, height } = mark.ownerSVGElement!.viewBox.baseVal;
      return { x: mark.cx.baseVal.value / width, y: mark.cy.baseVal.value / height };
    });
    await placeOnSurface(surface, centerInPhoto.x, centerInPhoto.y);
    await circle.waitFor({ state: "detached" });
    assert.equal(await surface.locator("ellipse").count(), 0);
    await control(labels.undo).tap();
    await circle.waitFor();
    assert.equal(await surface.locator("ellipse").count(), 2);
    assert.equal(uploads(), 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

for (const [language, viewport] of [
  ["en", { width: 320, height: 568 }],
  ["th", { width: 390, height: 664 }],
] as const) {
  test(`mobile photo workspace keeps marking, review, and two notes reachable (${language})`, async () => {
    const { context, page, errors, uploads } = await openWith(await browsers.get(), "customer", language, undefined, {
      viewport, hasTouch: true, isMobile: true,
    });
    const t = (key: Parameters<typeof copy>[1], values?: Parameters<typeof copy>[2]) => copy(language, key, values);
    const labels = markupLabels[language];
    const control = (name: string) => page.getByRole("button", { name, exact: true }).last();
    async function tapHere(name: string, beforeTap?: () => Promise<void>) {
      const button = control(name);
      await button.waitFor();
      await page.waitForFunction(label => {
        const button = [...document.querySelectorAll("button")].reverse().find(el =>
          el.getClientRects().length && (el.getAttribute("aria-label") ?? el.textContent?.trim()) === label);
        if (!button) return false;
        const box = button.getBoundingClientRect();
        return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight &&
          button.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
      }, name);
      await beforeTap?.();
      await button.tap();
    }
    const place = (selector: string, x: number, y: number) => placeOnSurface(page.locator(selector).last(), x, y);
    try {
      await files(page, "checkout.png");
      await editPicture(page, "checkout.png", language);
      await place('[role="application"]', .3, .35);
      await tapHere(labels.mask);
      await place('[role="application"]', .56, .5);
      await place('[role="application"]', .86, .68);
      await tapHere(t("closeDialog"));
      const imageDiscard = page.getByRole("alertdialog", { name: t("discardImageTitle") });
      await imageDiscard.getByRole("button", { name: t("keepEditing"), exact: true }).tap();
      await imageDiscard.waitFor({ state: "hidden" });
      await tapHere(labels.review);
      await page.getByRole("heading", { name: labels.reviewTitle }).waitFor();
      await tapHere(labels.apply);
      const photo = page.getByRole("dialog", { name: t("attachmentPhoto", { number: 1 }), exact: true });
      await photo.waitFor();
      await tapHere(t("addPin"));
      await place("img[data-pin-surface]", .4, .38);
      const draftNote = photo.getByRole("textbox", { name: t("describeIssue") });
      await draftNote.fill("Payment error");
      await tapHere(t("repositionPin"));
      await place("img[data-pin-surface]", .45, .4);
      assert.equal(await draftNote.inputValue(), "Payment error");
      await tapHere(t("closeDialog"));
      const noteDiscard = page.getByRole("alertdialog", { name: t("discardNoteTitle") });
      await noteDiscard.getByRole("button", { name: t("keepEditing"), exact: true }).tap();
      await noteDiscard.waitFor({ state: "hidden" });
      assert.equal(await draftNote.inputValue(), "Payment error");

      // Exercise the layout with the space a software keyboard would leave.
      await page.setViewportSize({ width: viewport.width, height: 320 });
      await tapHere(t("savePin"), async () => {
        for (const action of [t("repositionPin"), t("cancel"), t("savePin")]) {
          const visible = await photo.getByRole("button", { name: action, exact: true }).evaluate(element => {
            const box = element.getBoundingClientRect();
            const viewport = window.visualViewport!;
            const point = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
            return box.left >= viewport.offsetLeft && box.top >= viewport.offsetTop
              && box.right <= viewport.offsetLeft + viewport.width && box.bottom <= viewport.offsetTop + viewport.height
              && element.contains(point);
          });
          assert.ok(visible, `${language} ${viewport.width}×320: ${action} remains fully visible and touchable`);
        }
        const screenshots = path.join(EVIDENCE_DIR, "public", "screenshots");
        mkdirSync(screenshots, { recursive: true });
        await page.screenshot({ path: path.join(screenshots, `workflows-photo-note-keyboard-${language}-${viewport.width}.png`) });
      });
      await page.setViewportSize(viewport);
      await place("img[data-pin-surface]", .45, .4);
      await draftNote.fill("Same spot on the edited photo");
      await tapHere(t("savePin"));
      await tapHere(t("placementDone"));
      await tapHere(t("noteListCount", { count: 2 }));
      await tapHere(t("noteLabel", { number: 1 }));
      await photo.getByText("Payment error", { exact: true }).waitFor();
      await tapHere(t("noteLabel", { number: 2 }));
      await photo.getByText("Same spot on the edited photo", { exact: true }).waitFor();

      const notes = await photo.locator("button[data-pin-id]").count();
      assert.equal(notes, 2);
      assert.equal(await photo.evaluate(el => el.scrollTop), 0);
      assert.equal(uploads(), 0);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}

test("mobile video fits the placement surface and time controls in the photo workspace", async () => {
  const { context, page, errors } = await openWith(await browsers.get(), "customer", "en", undefined, {
    viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true,
  });
  const t = (key: Parameters<typeof copy>[1], values?: Parameters<typeof copy>[2]) => copy("en", key, values);
  try {
    const name = "pin-video.webm";
    await page.locator('[data-slot="ticket-draft-files"]').setInputFiles(`tests/browser/${name}`);
    await page.getByRole("button", { name: t("openMedia", { name }), exact: true }).tap();
    const viewer = page.getByRole("dialog", { name, exact: true });
    await viewer.getByRole("button", { name: t("addPin"), exact: true }).tap();
    const slider = viewer.getByRole("slider");
    await slider.waitFor();
    const surface = viewer.getByRole("button", { name: t("markPoint"), exact: true });
    const viewport = viewer.locator('[aria-roledescription="carousel"]');
    async function assertFits() {
      const rangeBox = (await slider.boundingBox())!;
      const hitBox = (await surface.boundingBox())!;
      const bounds = (await viewport.boundingBox())!;
      assert.ok(rangeBox.y >= bounds.y && hitBox.y + hitBox.height <= bounds.y + bounds.height);
      await surface.tap({ position: { x: hitBox.width * .7, y: hitBox.height * .9 } });
    }
    await assertFits();
    await viewer.getByRole("textbox", { name: t("describeIssue") }).fill("Check this frame");
    await viewer.getByRole("button", { name: t("savePin"), exact: true }).tap();
    await assertFits();
    await viewer.getByRole("textbox", { name: t("describeIssue") }).fill("Second frame note");
    await viewer.getByRole("button", { name: t("savePin"), exact: true }).tap();
    await viewer.getByRole("button", { name: t("placementDone"), exact: true }).tap();
    await viewer.getByRole("button", { name: t("noteListCount", { count: 2 }), exact: true }).waitFor();
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("mobile receipt note stays readable and editable outside the image", async () => {
  const { context, page, errors } = await openWith(await browsers.get(), "customer", "en", undefined, {
    viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true,
  });
  try {
    const text = "The receipt shows the error near the top. The amount was not charged and the order stayed open.";
    await attachLongReceipt(page, "receipt.png");
    await files(page, "other-attachment.png");
    await page.getByRole("button", { name: copy("en", "openMedia", { name: "receipt.png" }), exact: true }).tap();
    const photo = page.getByRole("dialog", { name: "receipt.png" });
    await photo.getByRole("button", { name: copy("en", "addPin"), exact: true }).tap();
    const image = photo.locator("img[data-pin-surface]");
    const box = (await image.boundingBox())!;
    await image.tap({ position: { x: box.width / 2, y: box.height * .57 } });
    await photo.getByRole("textbox", { name: copy("en", "describeIssue") }).fill(text);
    await photo.getByRole("button", { name: copy("en", "savePin"), exact: true }).tap();
    await photo.getByRole("button", { name: copy("en", "placementDone"), exact: true }).tap();
    await photo.getByRole("button", { name: copy("en", "noteListCount", { count: 1 }), exact: true }).tap();
    await photo.getByRole("button", { name: copy("en", "noteLabel", { number: 1 }), exact: true }).tap();
    const displayed = photo.getByText(text, { exact: true });
    assert.ok((await displayed.boundingBox())!.width > box.width * 3);
    const editLabel = copy("en", "editComment", { label: 1 });
    await photo.getByRole("button", { name: editLabel, exact: true }).tap();
    await photo.getByRole("textbox", { name: editLabel }).fill("Corrected receipt note");
    await photo.locator("button[data-pin-id]").press("ArrowRight");
    assert.equal(await photo.getByRole("textbox", { name: editLabel }).inputValue(), "Corrected receipt note");
    assert.equal(await photo.locator('img[alt="receipt.png"]').count(), 1);
    await photo.getByRole("button", { name: copy("en", "save"), exact: true }).tap();
    await photo.getByText("Corrected receipt note", { exact: true }).waitFor();
    const deleteLabel = copy("en", "deleteComment", { label: 1 });
    const deleteNote = photo.getByRole("button", { name: deleteLabel, exact: true });
    const confirmation = page.getByRole("alertdialog", { name: deleteLabel });
    await deleteNote.tap();
    await confirmation.waitFor();
    await page.keyboard.press("Escape");
    await confirmation.waitFor({ state: "hidden" });
    assert.ok(await photo.getByText("Corrected receipt note", { exact: true }).isVisible());
    await deleteNote.tap();
    await confirmation.getByRole("button", { name: deleteLabel, exact: true }).tap();
    await photo.getByText("Corrected receipt note", { exact: true }).waitFor({ state: "hidden" });
    const add = photo.getByRole("button", { name: copy("en", "addPin"), exact: true });
    await page.waitForFunction(button => document.activeElement === button, await add.elementHandle());
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

for (const [role, language] of [["customer", "en"], ["staff", "th"]] as const) {
  test(`${role} ${language}: screenshot markup reviews and applies the exact edited attachment`, async () => {
    const device = role === "customer" ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } : {};
    const { context, page, errors, uploads } = await openWith(await browsers.get(), role, language, undefined, device);
    try {
      const labels = markupLabels[language];
      await files(page, "private-receipt.png");
      const original = page.getByRole("button", { name: copy(language, "openMedia", { name: "private-receipt.png" }), exact: true });
      await original.click();
      const viewer = page.getByRole("dialog", { name: "private-receipt.png", exact: true });
      await viewer.getByRole("button", { name: copy(language, "addPin"), exact: true }).click();
      await viewer.locator("img").first().click();
      await viewer.getByPlaceholder(copy(language, "describeIssue")).fill("Check this amount");
      await viewer.getByRole("button", { name: copy(language, "savePin"), exact: true }).click();
      if (role === "customer") {
        await viewer.getByRole("button", { name: copy(language, "placementDone"), exact: true }).tap();
        await viewer.getByRole("button", { name: copy(language, "editDraftImage"), exact: true }).click();
      } else {
        await viewer.getByRole("button", { name: copy(language, "closeDialog"), exact: true }).click();
        await editPicture(page, "private-receipt.png", language);
      }
      const dialog = page.getByRole("dialog", { name: copy(language, "editDraftImage"), exact: true });
      const control = (name: string) => dialog.getByRole("button", { name, exact: true });
      const surface = dialog.getByRole("application", { name: labels.canvasLabel });
      const place = (x: number, y: number) => placeOnSurface(surface, x, y, role === "customer" ? "tap" : "click");
      await control(labels.circle).click();
      await place(0.72, 0.66);
      if (role === "staff") assert.equal(await control(labels.select).getAttribute("aria-pressed"), "true");
      await dialog.getByRole("slider", { name: labels.circleSize, exact: true }).waitFor();
      const fineTune = control(labels.fineTune);
      assert.equal(await fineTune.getAttribute("aria-expanded"), "false");
      const width = dialog.getByRole("spinbutton", { name: `${labels.width} (px)`, exact: true });
      const height = dialog.getByRole("spinbutton", { name: `${labels.height} (px)`, exact: true });
      assert.equal(await width.count(), 0);
      assert.equal(await dialog.getByRole("group", { name: labels.outline, exact: true }).count(), 0);
      await fineTune.click();
      assert.equal(await fineTune.getAttribute("aria-expanded"), "true");
      await dialog.getByRole("group", { name: labels.outline, exact: true }).waitFor();
      const originalWidth = Number(await width.inputValue()), originalHeight = Number(await height.inputValue());
      await control(labels.fineSteps).click();
      await control(`${labels.width}: ${labels.wider}`).click();
      assert.equal(Number(await width.inputValue()), originalWidth + 1);
      assert.equal(Number(await height.inputValue()), originalHeight);
      await height.fill(String(originalHeight + 7));
      await height.press("Enter");
      assert.equal(Number(await height.inputValue()), originalHeight + 7);
      await control(`${labels.height}: ${labels.taller}`).click();
      assert.equal(Number(await height.inputValue()), originalHeight + 8);
      await control(labels.circle).click();
      await place(0.25, 0.68);
      await control(labels.mask).click();
      await place(0.3, 0.25);
      await place(0.52, 0.42);
      await control(labels.eraser).click();
      await place(0.25, 0.68);
      await control(labels.undo).click();
      await control(labels.redo).click();
      await control(labels.crop).click();
      await place(0.02, 0.02);
      await place(0.20, 0.20);
      assert.ok(await control(labels.review).isDisabled());
      await control(labels.expandCrop).click();
      assert.equal(await control(labels.review).isDisabled(), false);
      await control(labels.crop).click();
      await place(0.12, 0.12);
      await place(0.94, 0.94);
      await control(labels.review).click();
      const reviewed = await dialog.locator("img").evaluate(async element => {
        const img = element as HTMLImageElement;
        await img.decode();
        const c = document.createElement("canvas");
        c.width = img.naturalWidth; c.height = img.naturalHeight;
        const ctx = c.getContext("2d")!;
        ctx.drawImage(img, 0, 0);
        const pixels = ctx.getImageData(0, 0, c.width, c.height).data;
        let redLeft = 0, redRight = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i] > 140 && pixels[i + 1] < 100 && pixels[i + 2] < 100) {
            if ((i / 4) % c.width < c.width / 2) redLeft++;
            else redRight++;
          }
        }
        const mask = Array.from(ctx.getImageData(Math.round(c.width * 0.36), Math.round(c.height * 0.25), 1, 1).data);
        return { width: c.width, height: c.height, redLeft, redRight, mask,
          bytes: Array.from(new Uint8Array(await (await fetch(img.src)).arrayBuffer())) };
      });
      assert.ok(reviewed.width < 320 && reviewed.height < 240);
      assert.equal(reviewed.redLeft, 0);
      assert.ok(reviewed.redRight > 10);
      assert.deepEqual(reviewed.mask, [24, 35, 48, 255]);
      await control(labels.apply).click();
      await dialog.waitFor({ state: "hidden" });
      const updatedViewer = page.getByRole("dialog", { name: copy(language, "attachmentPhoto", { number: 1 }), exact: true });
      await updatedViewer.getByRole("button", { name: copy(language, "editDraftImage"), exact: true }).waitFor();
      const applied = await updatedViewer.locator('img[draggable="false"]').evaluate(async img => Array.from(
        new Uint8Array(await (await fetch((img as HTMLImageElement).src)).arrayBuffer())));
      assert.deepEqual(applied, reviewed.bytes);
      await updatedViewer.getByRole("button", { name: copy(language, "closeDialog"), exact: true }).click();
      assert.doesNotMatch((await draftFiles(page, language))[0], /private-receipt/);
      assert.equal(await page.locator("[data-attachment-row]").getByText(mediaUxCopy(language).noteCount(1), { exact: true }).isVisible(), true);
      assert.equal(uploads(), 0);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}

for (const role of ["staff", "customer"] as const) for (const language of ["en", "th"] as const) {
  test(`${role} ${language}: focus, pointer pin removal, camera teardown and unmount`, async () => {
    const { context, page, title, errors, refreshToken, uploads } = await open(role, language);
    try {
      await title.fill("Browser draft");
      await files(page);
      const preview = page.getByRole("button", { name: copy(language, "openMedia", { name: "draft.png" }), exact: true });
      await preview.click();
      await page.getByRole("button", { name: copy(language, "addPin"), exact: true }).click();
      const image = page.getByRole("dialog").last().locator('img').first();
      await image.click({ position: { x: 30, y: 30 } });
      const note = page.getByPlaceholder(copy(language, "describeIssue"));
      await note.waitFor({ state: "visible" });
      assert.equal(await note.evaluate(element => element === document.activeElement), true);
      await note.fill("Pointer note");
      await page.getByRole("button", { name: copy(language, "savePin"), exact: true }).last().click();
      await page.getByRole("button", { name: copy(language, "closeDialog"), exact: true }).last().click();
      await page.waitForFunction(label => document.activeElement?.getAttribute("aria-label") === label, copy(language, "openMedia", { name: "draft.png" }));
      assert.equal(await preview.evaluate(element => element === document.activeElement), true);
      // Closing/reopening the real composer remounts DOM consumers in StrictMode.
      await page.getByRole("button", { name: copy(language, "closeDialog"), exact: true }).click();
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      await page.getByRole("button", { name: copy(language, "resumeTicket", {}, role), exact: true }).first().click();
      assert.equal((await stats(page)).revoked.length, 0);
      await page.getByRole("button", { name: copy(language, "removeFile", { name: "draft.png" }), exact: true }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: copy(language, "removeMedia"), exact: true }).click();
      // The photo and its small copy both go.
      await page.waitForFunction(() => window.draftStats.revoked.length > 0 && window.draftStats.revoked.length === window.draftStats.created.length);
      assert.equal(await page.locator("[data-attachment-row]").getByText(mediaUxCopy(language).noteCount(1), { exact: true }).count(), 0);
      await page.getByRole("button", { name: copy(language, "takePhoto"), exact: true }).click();
      const camera = page.getByRole("dialog", { name: copy(language, "camera"), exact: true });
      await camera.getByRole("button", { name: copy(language, "takePhoto"), exact: true }).waitFor({ state: "visible" });
      await page.waitForFunction(() => window.draftStats.streams.length > 0);
      const words = cameraCopy[language], rows = page.locator("[data-attachment-row]");
      if (language === "en") {
        // Photos in a row: each is a file of the draft at once, one goes again, and two stay.
        await camera.locator('[data-slot="shutter"]:not([aria-disabled])').waitFor();
        for (let count = 1; count <= 3; count++) {
          await camera.locator('[data-slot="shutter"]').click();
          await camera.getByRole("button", { name: words.use(count), exact: true }).waitFor();
          assert.equal(await rows.count(), count);
        }
        assert.equal((await stats(page)).streams.length, 1, "the camera stays open");
        await camera.getByRole("button", { name: words.removePhoto(2), exact: true }).click();
        await camera.getByRole("button", { name: words.use(2), exact: true }).click();
        await camera.waitFor({ state: "hidden" });
        assert.equal(await rows.count(), 2);
        // Back closes the camera first, and then the form.
        await page.getByRole("button", { name: copy(language, "takePhoto"), exact: true }).click();
        await camera.waitFor();
        await page.goBack();
        await camera.waitFor({ state: "hidden" });
        await title.waitFor();
        assert.equal(await rows.count(), 2);
      } else {
        await camera.getByRole("button", { name: copy(language, "closeDialog"), exact: true }).click();
        await files(page);
      }
      await camera.waitFor({ state: "hidden" });
      await page.waitForFunction(() => window.draftStats.stops.length === window.draftStats.streams.length);
      const before = (await stats(page)).streams.length;
      await page.getByRole("button", { name: copy(language, "takePhoto"), exact: true }).click();
      await page.waitForFunction(before => window.draftStats.streams.length === before + 1, before);
      // Expiry while a camera is open unmounts the whole role experience.
      // The document stays loaded so instrumentation observes React teardown.
      // Server-side sign-out: the session watcher clears the local session.
      await convex.mutation(api.auth.signOut, { refreshToken });
      await page.waitForFunction(() => window.draftStats.revoked.length === window.draftStats.created.length && window.draftStats.revoked.length >= 2 && window.draftStats.stops.length === window.draftStats.streams.length);
      await (role === "staff" ? page.getByRole("button", { name: copy(language, "continueWithGoogle"), exact: true }) : page.locator("#customer-password")).waitFor({ state: "visible" });
      const observed = await stats(page);
      // Each once. A camera photo has a small picture of its own, which goes before the file does.
      assert.deepEqual([...observed.revoked].sort(), [...observed.created].sort());
      assert.equal(new Set(observed.stops).size, observed.stops.length);
      assert.equal(uploads(), 0);
      assert.deepEqual(errors, []);
    } catch (error) { console.error("Browser state", await stats(page), (await page.locator("body").innerText()).slice(-3000)); throw error; } finally { await context.close(); }
  });
}

for (const role of ["staff", "customer"] as const) for (const language of ["en", "th"] as const) {
  test(`${role} ${language}: text-only creation submits directly without optional media or review navigation`, async () => {
    const { context, page, title, token, errors, uploads } = await open(role, language);
    try {
      const name = `Single form ${role} ${language} ${crypto.randomUUID()}`;
      const composer = page.getByRole("dialog", { name: copy(language, "newTicket", {}, role), exact: true });
      assert.equal(await composer.getByRole("button", { name: copy(language, "next"), exact: true }).count(), 0);
      await title.fill(name);
      await composer.getByRole("button", { name: copy(language, "submitTicket", {}, role), exact: true }).click();
      await composer.waitFor({ state: "hidden" });
      await page.waitForFunction(() => new URL(location.href).searchParams.has("ticket"));
      const id = new URL(page.url()).searchParams.get("ticket") as Id<"tickets">;
      const created = await convex.query(api.tickets.getTicket, { token, id });
      assert.equal(created?.title, name);
      // A customer's words stay whole, and their first line is the topic, too.
      assert.equal(created?.description, role === "staff" ? "" : name);
      assert.deepEqual(created?.media, []);
      assert.equal(uploads(), 0);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}

for (const [device, language, viewport] of [["desktop", "th", { width: 1280, height: 900 }], ["phone", "en", { width: 390, height: 844 }], ["small phone", "th", { width: 320, height: 1000 }]] as const) for (const lists of [true, false]) {
  test(`${device} ${language}: the New Ticket window keeps its height while it loads in a Project ${lists ? "with" : "without"} product lists`, async () => {
    const labels = (code: string) => lists ? [{ code, en: code, th: code }] : [];
    // The two answers that add rows to the form, once the page has received them.
    const formSettings = ["ticket_routing:getVocabulary", "pilot_release:ticketCapabilities"], known = new Set<string>();
    const { context, page } = await openWith(await browsers.get(), "customer", language, async context => {
      const later = (run: () => void) => setTimeout(run, 400);
      await context.routeWebSocket(url => url.pathname.endsWith("/sync"), socket => {
        const server = socket.connectToServer();
        // The lists are answered here, so the result does not depend on what other tests saved for the Project.
        const asked = new Map<number, string>();
        known.clear();
        socket.onMessage(message => {
          const { type, modifications } = JSON.parse(String(message));
          if (type === "ModifyQuerySet") for (const change of modifications) if (formSettings.includes(change.udfPath)) asked.set(change.queryId, change.udfPath);
          server.send(message);
        });
        server.onMessage(message => {
          const answer = JSON.parse(String(message)), settings: string[] = [];
          if (answer.type === "Transition") for (const change of answer.modifications) {
            const name = change.type === "QueryUpdated" ? asked.get(change.queryId) : undefined;
            if (name) settings.push(name);
            if (name === "ticket_routing:getVocabulary") change.value = { products: labels("printer"), symptoms: labels("blank") };
          }
          later(() => {
            try { socket.send(JSON.stringify(answer)); } catch { return; /* The page has closed. */ }
            settings.forEach(name => known.add(name));
          });
        });
      });
      await context.route(/\/media-upload\.tsx/, async route => { await new Promise<void>(resolve => later(resolve)); await route.continue(); });
      await context.addInitScript(() => {
        const heights = { dialog: [] as number[], media: [] as number[] };
        Object.assign(window, { loadingHeights: heights });
        const watch = () => {
          const form = document.querySelector<HTMLElement>("[role=dialog] form");
          if (form) {
            heights.dialog.push(form.closest<HTMLElement>("[role=dialog]")!.offsetHeight);
            heights.media.push(form.querySelector<HTMLElement>("[role=group]:has([data-slot=media-upload-dropzone], [role=status])")?.offsetHeight ?? 0);
          }
          requestAnimationFrame(watch);
        };
        requestAnimationFrame(watch);
      });
    }, { viewport });
    const picker = page.locator('[data-slot="ticket-draft-files"]');
    const settled = async (part: "dialog" | "media", when: string) => {
      await picker.waitFor({ state: "attached" });
      await page.waitForTimeout(200);
      const heights = await page.evaluate(part => [...new Set((window as unknown as { loadingHeights: Record<string, number[]> }).loadingHeights[part])], part);
      assert.ok(heights.length && Math.max(...heights) - Math.min(...heights) <= 2, `${part} heights ${when}: ${heights.join(", ")}`);
    };
    try {
      // Opened at once, nothing is known yet: the file section still holds its place.
      await settled("media", "when opened at once");
      // Opened once the page has loaded, the whole window keeps its height, with or without product lists.
      await page.reload();
      const newTicket = page.getByRole("button", { name: copy(language, "newTicket", {}, "customer"), exact: true }).first();
      await newTicket.waitFor();
      for (const deadline = Date.now() + 15_000; known.size < formSettings.length && Date.now() < deadline;) await page.waitForTimeout(50);
      assert.deepEqual([...known].sort(), [...formSettings].sort(), "the page asks for the form's settings before the window opens");
      await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      await newTicket.click();
      await settled("dialog", "after the page has loaded");
      const name = routingFieldCopy[language].options;
      // Customers never choose how the work is assigned, so without lists there is nothing to open.
      if (!lists) return assert.equal(await page.getByRole("dialog").getByRole("button", { name, exact: true }).count(), 0);
      const options = await openPart(page.getByRole("dialog"), name);
      await options.getByRole("combobox").first().waitFor();
      assert.equal(await options.getByRole("combobox").count(), 2);
      assert.equal(await options.getByRole("checkbox").count(), 0);
    } finally { await context.close(); }
  });
}

for (const role of ["staff", "customer"] as const) test(`${role}: Project switch keeps saved draft in its captured Project; text success and edit undo`, async () => {
  const { context, page, title, errors, uploads } = await open(role);
  try {
    const name = `P6 ${role} ${crypto.randomUUID()}`;
    // Exercise inline Queue details and restore that view on returning to POS.
    await page.getByRole("button", { name: "Close dialog", exact: true }).click();
    if (role === "staff") await page.getByRole("button", { name: "Queue", exact: true }).click();
    await chooseProject(page, "APP");
    await page.getByRole("button", { name: copy("en", "newTicket", {}, role), exact: true }).first().click();
    await page.getByRole("dialog").getByText("Customer App (APP)", { exact: true }).waitFor();
    assert.equal(await title.inputValue(), "");
    await page.getByRole("button", { name: "Close dialog", exact: true }).click();
    await chooseProject(page, "POS");
    await page.getByRole("button", { name: copy("en", "newTicket", {}, role), exact: true }).first().click();
    await title.fill(name);
    await page.getByRole("button", { name: "Close dialog", exact: true }).click();
    await chooseProject(page, "APP");
    await page.getByRole("button", { name: "Continue draft", exact: true }).first().click();
    assert.equal(await title.inputValue(), name);
    await page.getByRole("dialog").getByText("Point of Sale (POS)", { exact: true }).waitFor();
    await page.getByRole("button", { name: copy("en", "submitTicket", {}, role), exact: true }).click();
    await page.getByRole("dialog", { name: copy("en", "newTicket", {}, role), exact: true }).waitFor({ state: "hidden" });
    const matches = await convex.query(api.tickets.searchTickets, { token: seed.sessions[role === "staff" ? 0 : 1], projectId: seed.projects.find(p => p.key === "POS")!.id, search: name, lifecycle: "active" });
    const created = matches.matches.find(item => item.title === name);
    assert.ok(created, "Draft committed to POS after switching to APP");
    assert.equal(created.projectKey, "POS");
    assert.equal(new URL(page.url()).searchParams.get("project"), "POS");
    await page.getByRole("heading", { name, exact: true }).waitFor();
    // The successful submit selects its created Ticket. Back restores its list.
    await page.getByRole("button", { name: copy("en", "detailBack", {}, role), exact: true }).press("Enter");
    if (role === "staff") await page.getByPlaceholder("Search", { exact: true }).fill(name);
    await page.locator(`button[data-ticket-id="${created._id}"]`).click();
    await page.waitForURL(url => url.searchParams.get("ticket") === created._id);
    const detail = page.getByRole("region", { name, exact: true });
    await detail.waitFor();
    if (role === "staff") assert.equal(await page.getByPlaceholder("Search", { exact: true }).inputValue(), name);
    await page.reload();
    await detail.waitFor();
    assert.equal(new URL(page.url()).searchParams.get("project"), "POS");
    assert.equal(new URL(page.url()).searchParams.get("ticket"), created._id);
    if (role === "staff") assert.equal(await page.getByPlaceholder("Search", { exact: true }).inputValue(), "");
    await page.goBack();
    await detail.waitFor({ state: "hidden" });
    assert.equal(new URL(page.url()).searchParams.has("ticket"), false);
    await page.goForward();
    await page.waitForURL(url => url.searchParams.get("ticket") === created._id);
    await detail.waitFor();
    if (role === "customer") await openDetails(page);
    await page.getByRole("button", { name: copy("en", role === "staff" ? "edit" : "editTicket", {}, role), exact: true }).click();
    await page.locator(role === "staff" ? "#edit-ticket-title" : "#customer-edit-title").fill(`${name} edited`);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByRole("button", { name: "Undo", exact: true }).last().click();
    await page.getByRole("heading", { name, exact: true }).waitFor();
    assert.equal((await convex.query(api.tickets.getTicket, { token: seed.sessions[role === "staff" ? 0 : 1], id: created._id }))?.title, name);
    // A subscription received while editing must not silently rebase the intent.
    if (role === "customer") await openDetails(page);
    await page.getByRole("button", { name: copy("en", role === "staff" ? "edit" : "editTicket", {}, role), exact: true }).click();
    await page.locator(role === "staff" ? "#edit-ticket-title" : "#customer-edit-title").fill("Unsaved stale edit");
    const current = (await convex.query(api.tickets.getTicket, { token: seed.sessions[0], id: created._id }))!;
    await convex.mutation(api.tickets.editTicket, { token: seed.sessions[0], id: created._id, expectedVersion: current.version, title: `${name} externally`, description: "" });
    await page.getByRole("heading", { name: `${name} externally`, exact: true }).waitFor();
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByRole("alert").filter({ hasText: copy("en", "versionConflict", {}, role) }).waitFor();
    assert.equal((await convex.query(api.tickets.getTicket, { token: seed.sessions[0], id: created._id }))?.title, `${name} externally`);
    await Promise.all([
      answer(page, copy("en", "discardTicketEdits", {}, role), "confirm"),
      page.getByRole("button", { name: role === "customer" ? chatCopy.en.close : copy("en", "detailBack", {}, role), exact: true }).press("Enter"),
    ]);
    // A customer edits in the details, which lie over the chat.
    if (role === "customer") await page.getByRole("button", { name: copy("en", "detailBack", {}, role), exact: true }).press("Enter");
    await page.getByRole("heading", { name: `${name} externally`, exact: true }).waitFor({ state: "hidden" });
    // The Queue shows the longest waiting first, so a new Ticket is found by searching for it.
    if (role === "staff") await page.getByPlaceholder("Search", { exact: true }).fill(name);
    await page.locator(`button[data-ticket-id="${created._id}"]`).click();
    await page.getByRole("heading", { name: `${name} externally`, exact: true }).waitFor();
    assert.equal(await page.locator(role === "staff" ? "#edit-ticket-title" : "#customer-edit-title").count(), 0);
    assert.equal(await page.getByRole("alert").filter({ hasText: copy("en", "versionConflict") }).count(), 0);
    assert.equal(uploads(), 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

for (const role of ["staff", "customer"] as const) for (const language of ["en", "th"] as const) {
  test(`${role} ${language}: saving suppresses Cancel; an uncertain response can be retried once; Discard releases previews`, async () => {
    let release!: () => void;
    let arrived!: () => void;
    const held = new Promise<void>(resolve => { arrived = resolve; });
    let loseResponses = true;
    const requests: Array<{ requestId: string; title: string; description: string; annotations: unknown[] }> = [];
    const { context, page, title, token, errors, uploads } = await open(role, language, async context => {
      await context.route(isUpload, route => route.continue());
      await context.routeWebSocket(url => url.hostname === "127.0.0.1" && url.pathname.endsWith("/sync"), socket => {
        const server = socket.connectToServer();
        const mutations = new Map<number, { udfPath: string }>();
        socket.onMessage(raw => {
          const message = JSON.parse(String(raw));
          if (message.type === "Mutation") {
            mutations.set(message.requestId, message);
            if (message.udfPath === "tickets:createTicket") requests.push(message.args[0]);
          }
          server.send(raw);
        });
        let incoming = Promise.resolve();
        server.onMessage(raw => { incoming = incoming.then(async () => {
          const message = JSON.parse(String(raw));
          const mutation = mutations.get(message.requestId);
          if (message.type === "MutationResponse" && mutation?.udfPath === "tickets:createTicket" && loseResponses) {
            const fail = () => socket.send(JSON.stringify({ type: "MutationResponse", requestId: message.requestId, success: false, result: "Fixture response lost", logLines: [] }));
            if (requests.length === 1) { release = fail; arrived(); }
            else fail();
            return;
          }
          socket.send(raw);
        }); });
      });
    });
    try {
      const name = `Cancel ${role} ${language} ${crypto.randomUUID()}`;
      // A customer has one box, and its first line is the topic.
      const words = role === "staff" ? "Keep this description" : `${name}\nKeep this description`;
      const description = page.locator(role === "staff" ? "#description" : "#customer-ticket-description");
      if (role === "staff") await title.fill(name);
      await description.fill(words);
      await files(page);
      await page.getByRole("button", { name: copy(language, "openMedia", { name: "draft.png" }), exact: true }).click();
      await page.getByRole("button", { name: copy(language, "addPin"), exact: true }).click();
      await page.getByRole("dialog").last().locator("img").first().click({ position: { x: 30, y: 30 } });
      await page.getByPlaceholder(copy(language, "describeIssue")).fill("Keep this pin");
      await page.getByRole("button", { name: copy(language, "savePin"), exact: true }).click();
      await page.getByRole("button", { name: copy(language, "closeDialog"), exact: true }).last().click();
      let attachmentName = "draft.png";
      if (language === "en") {
        const labels = markupLabels[language];
        await editPicture(page, attachmentName, language);
        const editor = page.getByRole("dialog", { name: copy(language, "editDraftImage"), exact: true });
        const surface = editor.getByRole("application");
        await surface.click();
        await editor.getByRole("button", { name: labels.review, exact: true }).click();
        await editor.getByRole("button", { name: labels.apply, exact: true }).click();
        await editor.waitFor({ state: "hidden" });
        await page.getByRole("dialog").last().getByRole("button", { name: copy(language, "closeDialog"), exact: true }).click();
        [attachmentName] = await draftFiles(page, language);
        assert.notEqual(attachmentName, "draft.png");
      }
      const releasedBeforeSubmit = (await stats(page)).revoked.length;
      const submit = page.getByRole("button", { name: copy(language, "submitTicket", {}, role), exact: true });
      await submit.click();
      await Promise.race([held, new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Create response was not intercepted")), 8000))]);
      assert.equal(await page.getByRole("button", { name: copy(language, "discardDraft"), exact: true }).isDisabled(), true);
      if (role === "staff") {
        assert.equal(await title.isDisabled(), true);
        assert.equal(await description.isDisabled(), true);
        assert.equal(await page.locator('[data-slot="ticket-draft-files"]').isDisabled(), true);
        assert.equal(await page.getByRole("button", { name: copy(language, "openMedia", { name: attachmentName }), exact: true }).isDisabled(), true);
      }
      assert.equal(await page.getByRole("button", { name: copy(language, "cancelUpload"), exact: true }).count(), 0);
      // A customer's form beside the list can close at any time. It goes on sending.
      assert.equal(await page.getByRole("button", { name: copy(language, "closeDialog"), exact: true }).isDisabled(), role === "staff");
      await page.getByRole("status").filter({ hasText: copy(language, "savingTicket", {}, role) }).waitFor();
      assert.equal((await stats(page)).revoked.length, releasedBeforeSubmit);
      release();
      const retry = page.getByRole("button", { name: copy(language, "sendAgain"), exact: true });
      await retry.waitFor();
      loseResponses = false;
      await page.locator("[data-attachment-row]").getByText(mediaUxCopy(language).noteCount(1), { exact: true }).waitFor();
      if (role === "staff") assert.equal(await title.inputValue(), name);
      assert.equal(await description.inputValue(), words);
      await retry.click();
      await page.getByRole("dialog", { name: copy(language, "newTicket", {}, role), exact: true }).waitFor({ state: "hidden" });
      if (role === "staff") await page.getByRole("dialog").getByRole("button", { name: copy(language, "closeDialog"), exact: true }).click();
      assert.equal(requests.length, 3);
      assert.deepEqual(requests[0], requests[1]);
      assert.deepEqual(requests[0], requests[2]);
      const matches = await convex.query(api.tickets.searchTickets, { token, projectId: seed.projects.find(p => p.key === "POS")!.id, search: name, lifecycle: "active" });
      assert.equal(matches.matches.filter(item => item.title === name).length, 1);
      if (language === "en") {
        const saved = await convex.query(api.tickets.getTicket, { token, id: matches.matches.find(item => item.title === name)!._id });
        assert.equal(saved?.media[0]?.name, attachmentName);
        assert.equal(saved?.annotations?.[0]?.text, "Keep this pin");
      }
      const sent = await stats(page);
      assert.deepEqual([...sent.revoked].sort(), [...sent.created].sort());
      // A separate Discard action is the only UI action here that drops content.
      await page.getByRole("button", { name: copy(language, "newTicket", {}, role), exact: true }).first().click();
      await title.fill("Discard this draft");
      await files(page);
      await page.getByRole("button", { name: copy(language, "discardDraft"), exact: true }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: copy(language, "cancel"), exact: true }).click();
      await page.getByRole("alertdialog").waitFor({ state: "hidden" });
      assert.equal(await title.inputValue(), "Discard this draft");
      await page.getByRole("dialog").getByRole("button", { name: copy(language, "discardDraft"), exact: true }).click();
      await page.getByRole("alertdialog").getByRole("button", { name: copy(language, "discardDraft"), exact: true }).click();
      await page.getByRole("dialog").waitFor({ state: "hidden" });
      const released = await stats(page);
      assert.deepEqual([...released.revoked].sort(), [...released.created].sort());
      await page.getByRole("button", { name: copy(language, "newTicket", {}, role), exact: true }).first().click();
      assert.equal(await title.inputValue(), "");
      assert.equal(uploads(), 0);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}

test("losing captured Project access leaves the customer draft discardable", async () => {
  const { context, page, title } = await open("customer");
  const projectId = seed.projects.find(project => project.key === "POS")!.id;
  const members = await convex.query(api.projects.listProjectMembers, { token: seed.sessions[0], projectId });
  const customerId = members.find(member => member.username === "alice")!.customerId;
  try {
    await title.fill("Captured POS draft");
    await page.getByRole("button", { name: "Close dialog", exact: true }).click();
    // Before revocation both named choices are present in the Project menu.
    await projectSwitcher(page).click();
    await page.getByRole("menuitemradio").nth(1).waitFor();
    assert.deepEqual((await page.getByRole("menuitemradio").allInnerTexts()).sort(), ["Customer App (APP)", "Point of Sale (POS)"]);
    await page.keyboard.press("Escape");
    await page.getByRole("menu").waitFor({ state: "hidden" });
    await convex.mutation(api.projects.removeProjectMember, { token: seed.sessions[0], projectId, customerId });
    // One Project left: a plain label replaces the menu and the URL follows it.
    await page.locator("header").getByText("Customer App (APP)", { exact: true }).waitFor();
    await page.waitForURL(url => url.searchParams.get("project") === "APP");
    assert.equal(await projectSwitcher(page).count(), 0);
    await page.getByRole("button", { name: "Continue draft", exact: true }).first().click();
    assert.equal(await title.inputValue(), "Captured POS draft");
    await page.getByRole("dialog").getByText("Point of Sale (POS)", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Discard draft", exact: true }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Discard draft", exact: true }).click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    await page.getByRole("button", { name: copy("en", "newTicket", {}, "customer"), exact: true }).first().click();
    await title.waitFor();
    assert.equal(await title.inputValue(), "");
    // With one Project left there is nothing to mix up, so the form does not name it.
    assert.equal(await page.getByRole("dialog").getByText(/\((APP|POS)\)/).count(), 0);
  } finally {
    // Access returns through the Owner's invitation and the customer's own join.
    const invitation = await convex.mutation(api.identity.createCustomerInvitation, { eligibilityConfirmed: true, token: seed.sessions[0], projectId });
    await convex.mutation(api.identity.joinWithInvitation, { token: seed.sessions[1], invitation: invitation.secret });
    await context.close();
  }
});

test("optional customer guide focuses steps, resumes Review and edits the words directly", async () => {
  const { context, page, title: box } = await open("customer", "en");
  try {
    const focused = (target: Locator) => target.evaluate(element => element === document.activeElement);
    const next = page.getByRole("button", { name: "Next", exact: true });
    const media = page.getByRole("heading", { name: "Step 2 of 3 · Photos & videos" }), review = page.getByRole("heading", { name: "Step 3 of 3 · Review and submit" });
    await page.getByRole("button", { name: "Step by step", exact: true }).click();
    // A photo alone is enough, so the first step may stay empty. With neither, Send comes back to it and says why.
    await next.click();
    assert.equal(await focused(media), true);
    await next.click();
    assert.equal(await focused(review), true);
    await page.getByRole("button", { name: copy("en", "submitTicket", {}, "customer"), exact: true }).click();
    await box.waitFor();
    assert.equal(await focused(box), true);
    assert.equal(await page.locator(`#${await box.getAttribute("aria-describedby")}`).innerText(), "Write a few words or add a photo.");
    await box.fill("Guided issue\nThese words stay in this draft");
    assert.equal(await box.getAttribute("aria-invalid"), null);
    assert.match(await page.locator("[data-made-topic]").innerText(), /Topic:\s*Guided issue\s*Change/);
    await next.press("Enter");
    assert.equal(await focused(media), true);
    await files(page);
    await next.click();
    assert.equal(await focused(review), true);
    await page.getByRole("button", { name: /draft.png.*Photo 1/ }).waitFor();
    await page.getByRole("button", { name: "Close dialog", exact: true }).click();
    await page.getByRole("button", { name: copy("en", "resumeTicket", {}, "customer"), exact: true }).first().click();
    await review.waitFor();
    await page.waitForFunction(() => document.activeElement?.matches("[data-composer-step-heading]"));
    await page.getByRole("button", { name: "Edit description", exact: true }).click();
    assert.equal(await focused(box), true);
    assert.equal(await box.inputValue(), "Guided issue\nThese words stay in this draft");
    // The topic can be changed from the last step, too.
    await next.click();
    await next.click();
    await page.getByRole("button", { name: "Edit Topic", exact: true }).click();
    assert.equal(await focused(page.locator("#customer-ticket-title")), true);
    assert.equal(await page.locator("#customer-ticket-title").inputValue(), "Guided issue");
  } finally { await context.close(); }
});

const posId = () => seed.projects.find(project => project.key === "POS")!.id;
const madeIssues: Id<"tickets">[] = [];
after(async () => {
  // The suites after this one read Alice's list, where these would push the older issues off the first page.
  for (const id of madeIssues) {
    const ticket = await convex.query(api.tickets.getTicket, { token: seed.sessions[0], id });
    if (ticket && ticket.archivedAt === undefined) await convex.mutation(api.tickets.archiveTicket, { token: seed.sessions[0], id, expectedVersion: ticket.version });
  }
});
const issueOnPage = async (page: Page) => {
  await page.waitForURL(url => url.searchParams.has("ticket"));
  const id = new URL(page.url()).searchParams.get("ticket") as Id<"tickets">;
  madeIssues.push(id);
  return id;
};

for (const [language, words, topic, own] of [
  ["en", "No. 4 printer stops after lunch. It was fine this morning.\nWe turned it off and on.", "No. 4 printer stops after lunch", "Printer at counter 2"],
  ["th", "เครื่องพิมพ์ใบเสร็จหยุดหลังเที่ยง\nปิดเปิดใหม่แล้วยังไม่หาย", "เครื่องพิมพ์ใบเสร็จหยุดหลังเที่ยง", "เครื่องพิมพ์ที่เคาน์เตอร์ 2"],
] as const) test(`customer ${language}: one question makes the topic, and the customer may change it`, async () => {
  const phone = language === "th" ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } : {};
  const { context, page, title: box, token, errors } = await openWith(await browsers.get(), "customer", language, undefined, phone);
  try {
    const send = page.getByRole("button", { name: copy(language, "submitTicket", {}, "customer"), exact: true });
    const made = page.locator("[data-made-topic]"), field = page.locator("#customer-ticket-title");
    assert.equal(await field.count(), 0);
    assert.equal(await made.count(), 0);
    await send.click();
    await page.getByText(language === "en" ? "Write a few words or add a photo." : "เขียนสั้นๆ หรือเพิ่มรูปก่อน", { exact: true }).waitFor();
    await page.waitForFunction(() => document.activeElement?.id === "customer-ticket-description");
    await box.fill(words);
    assert.ok((await made.innerText()).includes(topic));
    // It follows the words until the customer writes one.
    await box.fill(`${language === "en" ? "Now: " : "ตอนนี้ "}${words}`);
    assert.ok((await made.innerText()).includes(language === "en" ? "Now: No. 4" : "ตอนนี้ เครื่อง"));
    await made.getByRole("button").click();
    await page.waitForFunction(() => document.activeElement?.id === "customer-ticket-title");
    await field.fill(own);
    await box.fill(words);
    assert.equal(await field.inputValue(), own);
    await send.click();
    const id = await issueOnPage(page);
    await page.getByRole("heading", { name: own, exact: true }).waitFor();
    const saved = await convex.query(api.tickets.getTicket, { token, id });
    assert.equal(saved?.title, own);
    assert.equal(saved?.description, words);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: a photo is enough for a new issue, and staff still get a topic", async () => {
  const { context, page, token, errors } = await open("customer", "en", async context => { await context.route(isUpload, route => route.continue()); });
  try {
    await files(page);
    await page.locator("[data-made-topic]").getByText("Photo of the problem", { exact: true }).waitFor();
    await page.getByRole("button", { name: copy("en", "submitTicket", {}, "customer"), exact: true }).click();
    const saved = await convex.query(api.tickets.getTicket, { token, id: await issueOnPage(page) });
    assert.equal(saved?.title, "Photo of the problem");
    assert.equal(saved?.description, "");
    assert.equal(saved?.media.length, 1);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("customer: New issue lies over the chat only. Back, X and another issue leave the chat in its place, and sending goes on", async () => {
  const hold = holdAnswer("tickets:createTicket");
  const make = async (title: string) => {
    const id = await convex.mutation(api.tickets.createTicket, { token: seed.sessions[1], projectId: posId(), requestId: crypto.randomUUID(), title: `${title} ${crypto.randomUUID().slice(0, 8)}`, description: "The printer stops.", media: [], annotations: [] }) as Id<"tickets">;
    madeIssues.push(id);
    return id;
  };
  const long = await make("Long chat"), other = await make("Other chat");
  for (let index = 1; index <= 24; index++) await convex.mutation(api.conversations.send, { token: seed.sessions[1], id: long, body: `Line ${index}\nand one more`, requestId: crypto.randomUUID() });
  const { context, page, title: box, token, errors } = await openWith(await browsers.get(), "customer", "en", hold.configure);
  try {
    const form = page.getByRole("dialog", { name: copy("en", "newTicket", {}, "customer"), exact: true });
    const row = (id: string) => page.locator(`#customer-list button[data-ticket-id="${id}"]`);
    const create = page.locator("#customer-new-ticket"), chat = page.locator("#customer-ticket-detail");
    const scroller = chat.locator('[data-slot="chat-scroll"]');
    const top = () => scroller.evaluate(element => element.scrollTop);
    await form.getByRole("button", { name: copy("en", "closeDialog"), exact: true }).click();
    await form.waitFor({ state: "detached" });
    await row(long).click();
    await chat.getByText("Line 24").waitFor();
    await page.waitForTimeout(300);
    // The newest message is at 0, older ones above it.
    await scroller.evaluate(element => { element.scrollTop = Math.round((element.clientHeight - element.scrollHeight) / 2); });
    await page.waitForTimeout(300);
    const before = await top();
    assert.ok(before < -50, `${before}`);
    // The form covers the chat, not the list.
    await create.click();
    await box.waitFor();
    const [layer, list] = [(await form.boundingBox())!, (await page.locator("#customer-list").boundingBox())!];
    assert.ok(layer.x >= list.x + list.width && layer.height > 800, JSON.stringify([layer, list]));
    assert.equal(await chat.evaluate(element => element.closest("[inert]") !== null), true);
    await box.fill(`Beside the list ${crypto.randomUUID().slice(0, 8)}`);
    const name = await box.inputValue();
    await page.goBack();
    await form.waitFor({ state: "detached" });
    assert.equal(new URL(page.url()).searchParams.get("ticket"), long);
    assert.ok(Math.abs(await top() - before) <= 2, `${await top()} ${before}`);
    await create.click();
    assert.equal(await box.inputValue(), name);
    await page.keyboard.press("Escape");
    await form.waitFor({ state: "detached" });
    assert.ok(Math.abs(await top() - before) <= 2, `${await top()} ${before}`);
    // Another issue may be opened while this one is on its way. It arrives, and nothing jumps.
    await create.click();
    await form.getByRole("button", { name: copy("en", "submitTicket", {}, "customer"), exact: true }).click();
    while (!hold.requests.length) await page.waitForTimeout(50);
    await row(other).click();
    await form.waitFor({ state: "detached" });
    await page.waitForURL(url => url.searchParams.get("ticket") === other);
    hold.release();
    await page.getByText(copy("en", "ticketSubmitted", {}, "customer"), { exact: true }).waitFor();
    await page.locator("#customer-list").getByText(name, { exact: true }).waitFor();
    assert.equal(new URL(page.url()).searchParams.get("ticket"), other);
    const found = await convex.query(api.tickets.searchTickets, { token, projectId: posId(), search: name, lifecycle: "active" });
    assert.equal(found.matches.filter(item => item.title === name).length, 1);
    madeIssues.push(...found.matches.filter(item => item.title === name).map(item => item._id));
    assert.deepEqual(errors, []);
  } finally { hold.release(); await context.close(); }
});

test("staff attachment preview fills a 375 px phone viewport and keeps Close visible", async () => {
  const { context, page } = await openWith(await browsers.get(), "staff", "en", undefined, {
    viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true,
  });
  try {
    await files(page);
    await page.getByRole("button", { name: copy("en", "openMedia", { name: "draft.png" }), exact: true }).tap();
    const viewer = page.getByRole("dialog", { name: "draft.png", exact: true });
    await viewer.waitFor();
    const popup = await viewer.elementHandle();
    assert.ok(popup);
    await page.waitForFunction(element => {
      const box = element.getBoundingClientRect();
      return Math.abs(box.height - (window.visualViewport?.height ?? window.innerHeight)) < 2;
    }, popup);
    const close = await viewer.getByRole("button", { name: copy("en", "closeDialog"), exact: true }).boundingBox();
    assert.ok(close && close.y >= 0 && close.y + close.height <= 812);
  } finally { await context.close(); }
});
