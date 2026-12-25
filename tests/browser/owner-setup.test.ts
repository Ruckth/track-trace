// What an owner sets up once: Ticket routing, a Project and its first invitation, the team, and a Ticket key.
import assert from "node:assert/strict";
import { after } from "node:test";
import type { Page } from "playwright";
import { api, internal } from "../../convex/_generated/api";
import { redact } from "../../scripts/browser-evidence";
import { routingSettingsCopy } from "../../src/features/routing/routing-settings-copy";
import { connectionCopy } from "../../src/features/t3/connection-copy";
import { staffCopy } from "../../src/lib/staff-copy";
import { expectAccessible } from "./a11y";
import { answer, baseURL, chooseProject, convex, copy, holdAnswer, localIdentityAdmin, open, openHeaderMenu, projectSwitcher, seed, suiteBrowser, workflowTest as test, type Language } from "./harness";

const browsers = suiteBrowser();
after(() => browsers.close());
const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const newKey = () => `O${crypto.randomUUID().slice(0, 6).toUpperCase()}`;

/** English on a desktop, Thai on a phone, where the Project's tools are in the Project menu. */
const start = async (language: Language, staffEmail?: string) =>
  open(await browsers.get(), "staff", language, undefined, language === "th" ? phone : {}, staffEmail);
async function manage(page: Page, language: Language, item: string) {
  if (language === "th") await projectSwitcher(page, language).click();
  else await page.getByRole("button", { name: staffCopy[language].manageProject, exact: true }).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}

for (const language of ["en", "th"] as const) {
  test(`owner ${language}: Ticket routing says what is missing and keeps work that is not saved`, { timeout: 90_000 }, async () => {
    const c = routingSettingsCopy[language];
    const key = newKey();
    const token = seed.sessions[0];
    const project = await convex.mutation(api.projects.createProject, { token, key, name: `Routing ${key}` });
    const { context, page, errors } = await start(language);
    try {
      await page.goto(`${baseURL}/staff?project=POS`);
      await chooseProject(page, key, language);
      await page.waitForURL(url => url.searchParams.get("project") === key);
      await manage(page, language, c.routing);
      const dialog = page.getByRole("dialog", { name: c.routing, exact: true });
      const button = (name: string) => dialog.getByRole("button", { name, exact: true });
      const wrong = dialog.locator("[aria-invalid=true]");

      // Nobody takes new Tickets yet, so the owner starts there. Saving names the two fields it needs.
      await button(c.saveSettings).click();
      await dialog.getByText(c.problem.intake, { exact: true }).waitFor();
      await dialog.getByText(c.problem.backup, { exact: true }).waitFor();
      assert.equal(await wrong.count(), 2);
      assert.equal(await wrong.first().evaluate(element => element === document.activeElement), true);
      await expectAccessible(page, `routing settings with missing fields ${language}`);
      await dialog.getByRole("group", { name: c.intake, exact: true }).getByRole("combobox").selectOption({ label: "Local Owner" });
      await dialog.getByRole("combobox", { name: c.backup, exact: true }).selectOption({ label: "Local Staff" });
      assert.equal(await wrong.count(), 0);
      await button(c.saveSettings).click();
      const saved = dialog.getByRole("status").filter({ hasText: c.saved });
      await saved.waitFor();
      assert.equal((await convex.query(api.ticket_routing.getSettings, { token, projectId: project._id }))!.policy.intake.length, 1);

      // The optional part: a code goes to lowercase while it is typed, and a wrong one is marked at once.
      await dialog.locator("summary").filter({ hasText: c.optional }).click();
      await button(c.addProduct).click();
      await saved.waitFor({ state: "hidden" });
      const code = dialog.getByRole("textbox", { name: c.code, exact: true });
      await code.fill("Front Desk");
      assert.equal(await code.inputValue(), "front desk");
      await dialog.getByText(c.problem.code, { exact: true }).waitFor();
      await code.fill("Front-Desk");
      await dialog.getByText(c.problem.code, { exact: true }).waitFor({ state: "hidden" });

      // Another tab, a refused close and a refused Back to the other Project all keep it.
      await button(c.availability).click();
      await button(c.settings).click();
      assert.equal(await code.inputValue(), "front-desk");
      await page.keyboard.press("Escape");
      await answer(page, c.leaveTitle, "cancel");
      assert.equal(await code.inputValue(), "front-desk");
      await page.goBack();
      await answer(page, c.leaveTitle, "cancel");
      assert.equal(new URL(page.url()).searchParams.get("project"), key);
      assert.equal(await code.inputValue(), "front-desk");
      await button(copy(language, "closeDialog")).click();
      await answer(page, c.leaveTitle, "confirm");
      await dialog.waitFor({ state: "hidden" });

      // What was discarded is gone, and a window without changes closes at once.
      await manage(page, language, c.routing);
      await button(c.settings).click();
      await button(c.saveSettings).waitFor();
      assert.equal(await code.count(), 0);
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  test(`owner ${language}: a time that has passed is marked on the field until something changes`, async () => {
    const c = routingSettingsCopy[language];
    const { context, page, errors } = await start(language);
    try {
      await page.goto(`${baseURL}/staff?project=POS`);
      await manage(page, language, c.routing);
      const dialog = page.getByRole("dialog", { name: c.routing, exact: true });
      await dialog.getByRole("button", { name: c.availability, exact: true }).click();
      const away = dialog.getByLabel(c.awayUntil, { exact: true });
      const save = dialog.getByRole("button", { name: c.setAvailability, exact: true });
      const past = dialog.getByText(c.awayPast, { exact: true });
      assert.match((await away.getAttribute("min"))!, /^\d{4}-\d\d-\d\dT\d\d:\d\d$/);
      await away.fill("2020-01-01T10:00");
      await save.click();
      await past.waitFor();
      assert.equal(await away.getAttribute("aria-invalid"), "true");
      await dialog.getByRole("combobox", { name: c.whose, exact: true }).selectOption({ label: "Local Staff" });
      await answer(page, copy(language, "discardChanges"), "cancel");
      assert.equal(await away.inputValue(), "2020-01-01T10:00");
      await dialog.getByRole("combobox", { name: c.whose, exact: true }).selectOption({ label: "Local Staff" });
      await answer(page, copy(language, "discardChanges"), "confirm");
      await past.waitFor({ state: "hidden" });
      assert.equal(await away.inputValue(), "", "each person has their own time");
      await save.click();
      await dialog.getByText(copy(language, "routingReasonRequired"), { exact: true }).waitFor();
      await dialog.getByLabel(c.reason, { exact: true }).fill("Holiday");
      await dialog.getByText(copy(language, "routingReasonRequired"), { exact: true }).waitFor({ state: "hidden" });
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  test(`owner ${language}: a new Project says it is there, and a used-up invitation link goes away`, async () => {
    const s = staffCopy[language];
    const key = newKey();
    const { context, page, errors } = await start(language);
    try {
      await page.goto(`${baseURL}/staff?project=POS`);
      await manage(page, language, copy(language, "newProject"));
      const create = page.getByRole("dialog", { name: copy(language, "newProject"), exact: true });
      const field = create.getByRole("textbox", { name: copy(language, "projectKey"), exact: true });
      const submit = create.getByRole("button", { name: copy(language, "createProject"), exact: true });
      await create.getByRole("textbox", { name: copy(language, "projectName"), exact: true }).fill("ร้านกาแฟ");
      assert.match(await field.inputValue(), /^SHOP\d*$/, "a Thai name still gets a key");
      const preview = create.locator("#project-key-preview");
      assert.equal(await preview.innerText(), s.keyPreview(`${await field.inputValue()}-0001`));
      await field.fill("1a");
      await create.getByRole("alert").filter({ hasText: s.keyRule }).waitFor();
      assert.equal(await preview.textContent(), "");
      await field.fill("pos");
      await submit.click();
      await create.getByRole("alert").filter({ hasText: copy(language, "projectKeyTaken") }).waitFor();
      assert.equal(await preview.textContent(), "", "no example of a key that cannot be used");
      await field.fill(key);
      await submit.click();
      await page.waitForURL(url => url.searchParams.get("project") === key);
      await page.getByText(copy(language, "projectCreated", { key }), { exact: true }).waitFor();

      await manage(page, language, copy(language, "projectMembers"));
      const customers = page.getByRole("dialog", { name: copy(language, "projectMembersTitle", { name: "ร้านกาแฟ" }), exact: true });
      const link = customers.locator("output");
      await customers.getByRole("checkbox").check();
      await customers.getByRole("button", { name: copy(language, "createInviteLink"), exact: true }).click();
      await link.waitFor();
      redact(await link.innerText());
      const box = customers.getByRole("status").filter({ has: page.locator("output") });
      assert.equal(await box.evaluate(element => element === document.activeElement), true, "the new link has the focus");
      const revoke = customers.getByRole("button", { name: new RegExp(`^${copy(language, "revokeLink")}:`) });
      await revoke.waitFor();
      assert.equal(await link.isVisible(), true, "the link stays when its invitation reaches the list");
      await revoke.click();
      await page.getByRole("alertdialog").getByRole("button", { name: copy(language, "revokeLink"), exact: true }).click();
      await link.waitFor({ state: "hidden" });
      assert.equal(await customers.getByRole("button", { name: copy(language, "copyLink"), exact: true }).count(), 0);

      // A key made from here is for the Project on screen.
      const k = connectionCopy[language];
      await page.goto(`${baseURL}/staff/settings/t3?project=${key}`);
      const agent = page.getByRole("dialog", { name: copy(language, "connectT3"), exact: true });
      const chosen = agent.locator("form").first().getByLabel(k.project, { exact: true });
      await chosen.waitFor();
      assert.equal(await chosen.evaluate(element => (element as HTMLSelectElement).selectedOptions[0].text), `ร้านกาแฟ · ${key}`);
      await agent.getByText(k.intro("owner@local.test"), { exact: true }).waitFor();
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });

  test(`owner ${language}: a team change says what the person loses before a code is sent`, async () => {
    const admin = localIdentityAdmin();
    const { ownerEmail, memberEmail } = await admin(internal.seed.installBrowserStaffAccounts, {});
    const { context, page, errors } = await start(language, ownerEmail);
    try {
      await page.goto(`${baseURL}/staff?project=POS`);
      await openHeaderMenu(page, copy(language, "queueMore"));
      await page.getByRole("menuitem", { name: copy(language, "teamTitle"), exact: true }).click();
      const team = page.getByRole("dialog", { name: copy(language, "teamTitle"), exact: true });
      const member = team.getByRole("listitem").filter({ hasText: memberEmail });
      await member.getByRole("button", { name: copy(language, "makeOwner"), exact: true }).click();
      await team.getByText(copy(language, "makeOwnerEffect"), { exact: true }).waitFor();
      await member.getByRole("button", { name: copy(language, "disableAccess"), exact: true }).click();
      await team.getByText(copy(language, "disableStaffEffect"), { exact: true }).waitFor();
      assert.equal(await admin(internal.identity.readLocalDelivery, { to: ownerEmail }), null, "looking at a change sends no email");
      await team.getByRole("button", { name: copy(language, "sendCode"), exact: true }).click();
      const code = team.getByRole("textbox", { name: copy(language, "verificationCode"), exact: true });
      await code.waitFor();
      const delivery = (await admin(internal.identity.readLocalDelivery, { to: ownerEmail }))!;
      redact(delivery.code);
      assert.equal(delivery.purpose, "staff-disable");
      await code.fill(delivery.code);
      await code.press("Enter");
      await member.getByRole("button", { name: copy(language, "enableAccess"), exact: true }).waitFor();
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}

test("owner: what is typed while the routing settings are saved stays and is saved next", async () => {
  const c = routingSettingsCopy.en, key = newKey(), token = seed.sessions[0];
  const project = await convex.mutation(api.projects.createProject, { token, key, name: `Routing ${key}` });
  const hold = holdAnswer("ticket_routing:saveConfiguration");
  const { context, page, errors } = await open(await browsers.get(), "staff", "en", hold.configure);
  try {
    await page.goto(`${baseURL}/staff?project=${key}`);
    await manage(page, "en", c.routing);
    const dialog = page.getByRole("dialog", { name: c.routing, exact: true });
    const save = dialog.getByRole("button", { name: c.saveSettings, exact: true });
    const policy = async () => (await convex.query(api.ticket_routing.getSettings, { token, projectId: project._id }))!.policy;
    await dialog.getByRole("group", { name: c.intake, exact: true }).getByRole("combobox").selectOption({ label: "Local Owner" });
    await dialog.getByRole("combobox", { name: c.backup, exact: true }).selectOption({ label: "Local Staff" });
    await save.click();
    await dialog.locator("summary").filter({ hasText: c.optional }).click();
    await dialog.getByRole("button", { name: c.addProduct, exact: true }).click();
    const code = dialog.getByRole("textbox", { name: c.code, exact: true });
    await code.fill("printer");
    hold.release();
    await save.and(page.locator(":not([aria-busy=true])")).waitFor();
    // The first part is saved. The product is still here, not saved yet, and nobody else is blamed for the difference.
    assert.equal((await policy()).intake.length, 1);
    assert.equal(await code.inputValue(), "printer");
    assert.equal(await dialog.getByRole("status").filter({ hasText: c.saved }).count(), 0);
    assert.equal(await dialog.getByText(c.changedElsewhere, { exact: true }).count(), 0);
    await dialog.getByRole("textbox", { name: c.english, exact: true }).fill("Printer");
    await dialog.getByRole("textbox", { name: c.thai, exact: true }).fill("เครื่องพิมพ์");
    await dialog.getByRole("textbox", { name: c.meaning, exact: true }).fill("Receipt printer");
    await save.click();
    await dialog.getByRole("status").filter({ hasText: c.saved }).waitFor();
    assert.deepEqual((await policy()).products.map(product => product.code), ["printer"]);
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});
