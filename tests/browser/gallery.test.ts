// The component gallery (tests/browser/gallery.html) renders production
// components without a backend. These checks hold the shared sizing contract:
// 44 px on phones and touch screens, compact with a mouse, no overflow, no axe
// findings, in light, dark, English and Thai.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { after, test as nodeTest } from "node:test";
import type { BrowserContextOptions } from "playwright";
import { capture, EVIDENCE_DIR, newContext } from "../../scripts/browser-evidence";
import { expectAccessible } from "./a11y";
import { answer, baseURL, copy, disclosure, suiteBrowser, type Language } from "./harness";

const browsers = suiteBrowser();
after(() => browsers.close());
const test = (name: string, run: () => Promise<void>) => nodeTest(name, () => capture("gallery", name, run));

async function gallery(query: string, options: BrowserContextOptions) {
  const context = await newContext(await browsers.get(), { reducedMotion: "reduce", ...options });
  const page = await context.newPage();
  page.setDefaultTimeout(10_000);
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  await page.goto(`${baseURL}/tests/browser/gallery.html?${query}`);
  await page.locator("[data-gallery]").first().waitFor();
  return { context, page, errors };
}

const desktop = { viewport: { width: 1280, height: 900 } };
const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const small = { viewport: { width: 320, height: 740 } };
const tablet = { viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true };

for (const [device, options, min] of [["desktop", desktop, 28], ["phone", phone, 44], ["320 px", small, 44], ["touch tablet", tablet, 44]] as const) {
  for (const theme of ["light", "dark"] as const) for (const language of ["en", "th"] as const satisfies readonly Language[]) {
    test(`gallery ${device} ${theme} ${language}: sizes, overflow and axe`, async () => {
      const { context, page, errors } = await gallery(`theme=${theme}&lang=${language}`, options);
      try {
        const report = await page.evaluate(() => ({
          overflow: document.documentElement.scrollWidth - window.innerWidth,
          controls: [...document.querySelectorAll<HTMLElement>("[data-gallery] :is(button, input:not([type=checkbox]):not([type=radio]), select, textarea, summary, [data-slot=choice])")]
            // A Ticket's button covers its whole row or card, so that is the target people hit.
            .map(element => { const box = (element.closest("[data-ticket-id]")?.closest("[data-ticket-row]") ?? element).getBoundingClientRect(); return { name: element.getAttribute("aria-label") || element.textContent?.trim() || element.tagName, width: box.width, height: box.height, tag: element.tagName }; })
            .filter(control => control.width > 0),
        }));
        assert.ok(report.overflow <= 0, `page overflows by ${report.overflow}px`);
        assert.ok(report.controls.length > 10);
        for (const control of report.controls) assert.ok(control.width >= min && control.height >= min, `${control.name} is ${control.width}×${control.height}, expected ${min}`);
        if (device === "desktop") {
          const save = report.controls.find(control => control.tag === "BUTTON" && control.name === copy(language, "save"))!;
          assert.equal(save.height, 32, "default buttons are compact with a mouse");
        }
        // Axe cannot judge text over the canvas image, so compare typed text with the page's own text color.
        const typed = await page.evaluate(() => {
          const body = getComputedStyle(document.body).color;
          return [...document.querySelectorAll("[data-gallery] :is(input, textarea, select)")].filter(field => getComputedStyle(field).color !== body).length;
        });
        assert.equal(typed, 0, "typed text uses the foreground color");
        await expectAccessible(page, `gallery ${device} ${theme} ${language}`);
        const shots = path.join(EVIDENCE_DIR, "public", "screenshots");
        mkdirSync(shots, { recursive: true });
        await page.screenshot({ path: path.join(shots, `gallery-${device.replace(/\s/g, "-")}-${theme}-${language}.png`), fullPage: true, animations: "disabled" });
        assert.deepEqual(errors, []);
      } finally { await context.close(); }
    });
  }
}

test("what is chosen, notices and chips have a line and no filled background, and choosing moves nothing", async () => {
  for (const theme of ["light", "dark"] as const) for (const language of ["en", "th"] as const satisfies readonly Language[]) {
    const { context, page, errors } = await gallery(`theme=${theme}&lang=${language}`, desktop);
    try {
      const look = (selector: string) => page.locator(selector).evaluateAll(elements => elements.map(element => {
        const style = getComputedStyle(element);
        return `${style.backgroundColor} ${style.backgroundImage} ${style.borderTopWidth}`;
      }));
      // Tags and urgency, by themselves and in the rows and tickets staff read.
      const chips = '[data-gallery="tickets"] span.min-h-5:not([data-example="customer-row"] *)';
      assert.ok(await page.locator(chips).count() > 5);
      for (const kind of ["[data-slot=notice]", chips])
        assert.deepEqual([...new Set(await look(kind))], ["rgba(0, 0, 0, 0) none 1px"], kind);

      const views = page.locator('[data-gallery="surfaces"]').getByRole("group", { name: "View", exact: true }).getByRole("button");
      const widths = () => views.evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().width));
      const before = await widths();
      for (const view of await views.all()) {
        await view.click();
        await page.mouse.move(0, 0);
        assert.equal(await view.getAttribute("aria-pressed"), "true");
        assert.deepEqual(await widths(), before, "a bold label takes no more room");
        assert.deepEqual(await view.evaluate(button => ({ fill: getComputedStyle(button).backgroundColor, weight: getComputedStyle(button).fontWeight, line: getComputedStyle(button, "::after").borderBottomWidth })),
          { fill: "rgba(0, 0, 0, 0)", weight: "600", line: "2px" });
      }
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  }
});

test("a busy button keeps focus, announces its state and ignores repeat clicks", async () => {
  const { context, page, errors } = await gallery("only=buttons", desktop);
  try {
    const button = page.getByTestId("busy");
    await button.focus();
    await page.keyboard.press("Enter");
    assert.equal(await button.getAttribute("aria-busy"), "true");
    assert.equal(await button.getAttribute("aria-disabled"), "true");
    assert.equal(await button.locator("svg:visible").count(), 1, "the spinner replaces the icon");
    await page.keyboard.press("Enter");
    await button.click({ force: true });
    assert.equal(await page.getByTestId("clicks").textContent(), "1");
    assert.ok(await button.evaluate(element => element === document.activeElement), "focus stays on the busy button");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("icon buttons show their name on hover and keyboard focus, and Escape hides it", async () => {
  const { context, page, errors } = await gallery("only=buttons", desktop);
  try {
    const edit = page.getByRole("button", { name: copy("en", "edit"), exact: true }).last();
    const hint = page.locator("[data-slot=hint]");
    await edit.hover();
    await hint.waitFor();
    assert.equal(await hint.textContent(), copy("en", "edit"));
    assert.equal(await hint.evaluate(element => {
      const box = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    }), false, "a click on the hint reaches what is under it");
    await page.mouse.move(0, 0);
    await hint.waitFor({ state: "hidden" });
    await page.getByRole("button", { name: "Reset" }).focus();
    await page.keyboard.press("Tab");
    await hint.waitFor();
    await page.keyboard.press("Escape");
    await hint.waitFor({ state: "hidden" });
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("a field connects its label, hint and error to the control inside", async () => {
  const { context, page, errors } = await gallery("only=fields", desktop);
  try {
    const invalid = page.getByTestId("invalid");
    assert.equal(await invalid.getAttribute("aria-invalid"), "true");
    assert.equal(await page.locator(`[id="${await invalid.getAttribute("aria-describedby")}"]`).textContent(), copy("en", "requiredTitle"));
    const hinted = page.getByLabel(copy("en", "password"), { exact: true });
    assert.equal(await hinted.getAttribute("aria-invalid"), null);
    assert.equal(await page.locator(`[id="${await hinted.getAttribute("aria-describedby")}"]`).textContent(), copy("en", "passwordRules"));
    await page.getByLabel(copy("en", "ticketStatus"), { exact: true }).first().selectOption("active");
    assert.ok(await page.getByRole("radio", { name: new RegExp(copy("en", "activeTickets")) }).isChecked());
    // The whole row is the target, not only the box.
    await page.locator("[data-slot=choice]", { hasText: copy("en", "inboxAssignments") }).first().click();
    assert.ok(await page.getByRole("switch").isChecked());
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("a notice announces by tone and can take focus when it appears", async () => {
  const { context, page, errors } = await gallery("only=messages", desktop);
  try {
    assert.equal(await page.getByRole("alert").count(), 1, "only the error interrupts");
    await page.getByRole("status").filter({ hasText: copy("en", "recoverSuccess") }).waitFor();
    await page.getByRole("button", { name: "Fail" }).click();
    assert.ok(await page.getByTestId("focused").evaluate(element => element === document.activeElement));
    assert.equal(await page.getByRole("progressbar", { name: copy("en", "submitting") }).getAttribute("aria-valuenow"), "42");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("a disclosure opens with the keyboard, loads once and lets its owner refuse to close", async () => {
  const { context, page, errors } = await gallery("only=disclosures", desktop);
  try {
    const log = page.getByTestId("disclosure-log");
    const history = disclosure(page, copy("en", "detailHistory"));
    assert.equal(await log.textContent(), "0/0", "folded content is not mounted");
    await history.press("Enter");
    await page.getByText("POS-0142", { exact: true }).waitFor();
    await history.press("Enter");
    await page.getByText("POS-0142", { exact: true }).waitFor({ state: "hidden" });
    await history.press("Space");
    await page.getByText("POS-0142", { exact: true }).waitFor();
    assert.equal(await log.textContent(), "1/0", "content stays mounted between openings");
    const media = copy("en", "detailMedia", { count: 2 });
    await disclosure(page, media).press("Enter");
    await disclosure(page, media, { open: true }).waitFor();
    await disclosure(page, media).press("Enter");
    assert.equal(await log.textContent(), "1/1");
    assert.equal(await disclosure(page, media, { open: true }).count(), 1, "the owner kept it open");
    await page.getByRole("button", { name: copy("en", "closeNote"), exact: true }).click();
    assert.equal(await disclosure(page, media, { open: true }).count(), 0);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("folded parts on one line show one at a time and keep what was typed", async () => {
  const { context, page, errors } = await gallery("only=disclosures", desktop);
  try {
    const part = (name: "pagesTitle" | "detailActions") => page.getByRole("button", { name: copy("en", name), exact: true });
    const field = page.getByRole("textbox", { name: copy("en", "tagName"), exact: true });
    const other = page.getByText("POS-0143", { exact: true });
    assert.equal(await field.count() + await other.count(), 0, "folded content is not mounted");
    await part("pagesTitle").press("Enter");
    await field.fill("Printer");
    await part("detailActions").press("Enter");
    await other.waitFor();
    assert.equal(await field.isVisible(), false);
    assert.deepEqual([await part("pagesTitle").getAttribute("aria-expanded"), await part("detailActions").getAttribute("aria-expanded")], ["false", "true"]);
    await part("pagesTitle").press("Enter");
    assert.equal(await field.inputValue(), "Printer");
    await part("pagesTitle").press("Enter");
    assert.equal(await field.isVisible(), false);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("a switcher moves with arrow keys and chooses with Enter, or as it moves when it acts like tabs", async () => {
  const { context, page, errors } = await gallery("only=surfaces", desktop);
  try {
    const focused = () => page.evaluate(() => (document.activeElement as HTMLElement).dataset.value);
    const pressed = (name: string) => page.getByRole("group", { name }).locator("[aria-pressed=true]").getAttribute("data-value");
    await page.getByRole("group", { name: copy("en", "filterTickets") }).getByRole("button").first().focus();
    await page.keyboard.press("ArrowRight");
    assert.equal(await focused(), "active");
    assert.equal(await pressed(copy("en", "filterTickets")), "all", "moving does not choose");
    await page.keyboard.press("Enter");
    assert.equal(await pressed(copy("en", "filterTickets")), "active");
    await page.keyboard.press("End");
    await page.keyboard.press("ArrowRight");
    assert.equal(await focused(), "all", "the end wraps to the start");
    const lanes = copy("en", "boardStatusTabs");
    await page.getByRole("group", { name: lanes }).getByRole("button").first().focus();
    await page.keyboard.press("End");
    assert.equal(await pressed(lanes), "done");
    assert.equal(await page.getByRole("group", { name: lanes }).locator("[tabindex='-1']").count(), 4, "Tab stops once");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("a row or card opens its Ticket from anywhere except its own actions", async () => {
  const { context, page, errors } = await gallery("only=tickets", desktop);
  try {
    const row = page.locator("[data-example=staff-row] [data-ticket-row]").nth(2);
    const box = (await row.boundingBox())!;
    assert.equal(await row.locator("[data-ticket-id]").getAttribute("aria-current"), null);
    await page.mouse.click(box.x + box.width / 2, box.y + box.height - 4);
    assert.equal(await row.locator("[data-ticket-id]").getAttribute("aria-current"), "true", "the bottom edge of the row opens it");
    await page.locator("[data-example=staff-row]").first().getByRole("button", { name: /^Acknowledge · POS-/ }).click();
    assert.equal(await page.getByTestId("ticket-log").innerText(), "gallery-new:acknowledged");
    assert.equal(await row.locator("[data-ticket-id]").getAttribute("aria-current"), "true", "the next step does not open the Ticket");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("a draft file moves by dragging or from the keyboard, and its handle keeps focus", async () => {
  const { context, page, errors } = await gallery("only=attachments", desktop);
  try {
    const names = () => page.locator("[data-attachment-row] img").evaluateAll(images => images.map(image => (image as HTMLImageElement).alt));
    const from = (await page.locator("[data-attachment-row]").nth(2).locator("[data-order-handle]").boundingBox())!;
    const to = (await page.locator("[data-attachment-row]").first().boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2, from.y - 20, { steps: 5 });
    await page.locator("[data-slot=sortable][data-dragging=true]").waitFor();
    await page.mouse.move(from.x + from.width / 2, to.y + 4, { steps: 10 });
    // Drop only once the first row has made room, or a slow computer drops the file on itself.
    await page.waitForFunction(() => /^translate3d\(0px, [1-9]/.test(document.querySelector<HTMLElement>("[data-attachment-row]")!.style.transform));
    await page.mouse.up();
    await page.waitForFunction(() => document.querySelector<HTMLImageElement>("[data-attachment-row] img")?.alt === "till.jpg");
    // The drag library swallows clicks for 50 ms after a drop.
    await page.waitForTimeout(100);
    const handle = page.getByRole("button", { name: copy("en", "reorderFile", { name: "counter.png" }), exact: true });
    await handle.press("Enter");
    const positions = page.getByRole("group", { name: copy("en", "filePosition", { name: "counter.png" }), exact: true });
    await positions.getByRole("button", { name: "2", exact: true }).and(page.locator(":focus")).waitFor();
    await page.keyboard.press("Escape");
    await handle.and(page.locator(":focus")).waitFor();
    await handle.press("Enter");
    await positions.getByRole("button", { name: "1", exact: true }).click();
    assert.equal((await names())[0], "counter.png");
    await handle.and(page.locator(":focus")).waitFor();
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test("a dialog and its question return focus, and Escape answers only the question", async () => {
  const { context, page, errors } = await gallery("only=overlays", desktop);
  try {
    const opener = page.getByRole("button", { name: "Dialog", exact: true });
    const dialog = page.getByRole("dialog");
    const topic = page.getByRole("textbox", { name: copy("en", "topic") });
    const question = copy("en", "leaveTicketDraft");
    const focused = (target: typeof topic) => target.evaluate(element => element === document.activeElement);
    await opener.press("Enter");
    await dialog.waitFor();
    assert.ok(await focused(topic), "the first field takes focus");
    await topic.press("Escape");
    await answer(page, question, "Escape");
    assert.equal(await dialog.isVisible(), true, "the dialog stays open");
    assert.ok(await focused(topic), "focus returns to the field");
    await topic.press("Escape");
    await answer(page, question, "cancel");
    await dialog.getByRole("button", { name: copy("en", "cancel"), exact: true }).click();
    await answer(page, question, "confirm");
    await dialog.waitFor({ state: "hidden" });
    assert.ok(await focused(opener), "focus returns to the button that opened the dialog");
    assert.equal(await page.getByTestId("overlay-log").textContent(), "no no yes");
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

for (const [device, options, min] of [["desktop", desktop, 28], ["phone", phone, 44]] as const) for (const theme of ["light", "dark"] as const) {
  test(`open dialog, question, menu and popover on ${device} ${theme}: sizes, edges and axe`, async () => {
    const { context, page, errors } = await gallery(`only=overlays&theme=${theme}`, options);
    try {
      const shots = path.join(EVIDENCE_DIR, "public", "screenshots");
      mkdirSync(shots, { recursive: true });
      const check = async (name: string, selector: string) => {
        const popup = page.locator(selector).filter({ visible: true }).last();
        await popup.waitFor();
        await popup.evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)));
        const report = await popup.evaluate(element => {
          const box = element.getBoundingClientRect();
          return { left: box.left, right: window.innerWidth - box.right, controls: [...element.querySelectorAll<HTMLElement>("button, [role=menuitem], input, select, textarea")].map(control => {
            const size = control.getBoundingClientRect();
            return { name: control.getAttribute("aria-label") || control.textContent?.trim() || control.tagName, width: size.width, height: size.height };
          }) };
        });
        assert.ok(report.left >= 0 && report.right >= 0, `${name} stays inside the screen`);
        assert.ok(report.controls.length > 0);
        for (const control of report.controls) assert.ok(control.width >= min && control.height >= min, `${name}: ${control.name} is ${control.width}×${control.height}, expected ${min}`);
        await expectAccessible(page, `gallery ${name} ${device} ${theme}`);
        await page.screenshot({ path: path.join(shots, `overlay-${name}-${device}-${theme}.png`), animations: "disabled" });
        await page.keyboard.press("Escape");
        await popup.waitFor({ state: "hidden" });
      };
      await page.getByRole("button", { name: "Confirm", exact: true }).click();
      await check("question", "[role=alertdialog]");
      const more = page.getByRole("button", { name: copy("en", "customerQueueMore"), exact: true });
      await more.click();
      await check("menu", "[role=menu]");
      assert.ok(await more.evaluate(element => element === document.activeElement), "Escape returns focus to the menu button");
      const filters = page.locator("[data-slot=ticket-filter-trigger]");
      assert.equal(await filters.innerText(), "2");
      await filters.click();
      await check("popover", "[data-slot=ticket-filter-panel]");
      await page.getByRole("button", { name: "Dialog", exact: true }).click();
      await page.getByRole("dialog").getByRole("button", { name: copy("en", "cancel"), exact: true }).waitFor();
      await expectAccessible(page, `gallery dialog ${device} ${theme}`);
      await page.screenshot({ path: path.join(shots, `overlay-dialog-${device}-${theme}.png`), animations: "disabled" });
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}
