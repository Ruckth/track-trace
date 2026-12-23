// A staff member makes a Ticket key in the app, an agent uses it, and revoking it stops the agent.
// Set STAFF_SHOTS to a directory to also keep screenshots of each screen.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { after } from "node:test";
import type { Page } from "playwright";
import { internal } from "../../convex/_generated/api";
import { loadPorts } from "../../scripts/worktree-ports.mjs";
import { connectionCopy } from "../../src/features/t3/connection-copy";
import { TICKET_KEY_PATH, TICKET_MCP_PATH, t3BearerPattern } from "../../shared/t3-doctor";
import { redact } from "../../scripts/browser-evidence";
import { expectAccessible } from "./a11y";
import { baseURL, copy, localIdentityAdmin, open, suiteBrowser, workflowTest as test, type Language } from "./harness";

const browsers = suiteBrowser();
after(() => browsers.close());
const site = `http://127.0.0.1:${loadPorts().CONVEX_SITE_PORT}`;
const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

async function shot(page: Page, name: string) {
  if (!process.env.STAFF_SHOTS) return;
  mkdirSync(process.env.STAFF_SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(process.env.STAFF_SHOTS, `${name}.png`) });
}
const ask = (key: string, op: string, input: object = {}) => fetch(`${site}${TICKET_KEY_PATH}`, {
  method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify({ op, input }),
});

for (const language of ["en", "th"] as Language[]) {
  test(`staff make a Ticket key, an agent uses it, and revoking stops it (${language})`, async () => {
    const words = connectionCopy[language];
    // Someone new each time: five emailed codes in 15 minutes is the limit per person.
    const { memberEmail } = await localIdentityAdmin()(internal.seed.installBrowserStaffAccounts, {});
    const { context, page, errors } = await open(await browsers.get(), "staff", language, undefined, language === "th" ? phone : {}, memberEmail);
    const name = `Agent ${crypto.randomUUID().slice(0, 8)}`;
    async function enterCode() {
      const field = page.getByLabel(words.code, { exact: true });
      await field.waitFor();
      const delivery = await localIdentityAdmin()(internal.identity.readLocalDelivery, { to: memberEmail });
      redact(delivery!.code);
      await field.fill(delivery!.code);
      await field.press("Enter");
    }
    try {
      await page.goto(`${baseURL}/staff/settings/t3`);
      const settings = page.getByRole("dialog", { name: copy(language, "connectT3"), exact: true });
      const form = settings.locator("form").first();
      await form.getByLabel(words.project, { exact: true }).selectOption({ label: "Point of Sale · POS" });
      await form.getByLabel(words.keyName, { exact: true }).fill(name);
      assert.ok(await form.getByText(words.readHint).isVisible(), "a key starts with reading only");
      await form.getByText(words.change, { exact: true }).click();
      await form.getByText(words.changeHint).waitFor();
      await expectAccessible(page, `connect an agent ${language}`);
      await shot(page, `key-form-${language}`);
      // One tap sends the code and opens the place to enter it.
      await form.getByRole("button", { name: words.createKey, exact: true }).click();
      await enterCode();

      const secret = page.getByRole("dialog", { name: words.secret, exact: true });
      const key = await secret.locator("output").first().innerText();
      redact(key);
      assert.match(key, t3BearerPattern);
      assert.equal(await secret.locator("output").nth(1).innerText(), `${site}${TICKET_MCP_PATH}`);
      await expectAccessible(page, `new Ticket key ${language}`);
      if (process.env.STAFF_SHOTS) {
        await secret.locator("output").first().evaluate(element => { element.textContent = `ted1_${"•".repeat(24)}`; });
        await shot(page, `key-secret-${language}`);
      }
      const found = await ask(key, "find", { limit: 1 });
      assert.equal(found.status, 200);
      assert.match((await found.json() as { value: { tickets: { ref: string }[] } }).value.tickets[0].ref, /^POS-/);
      await secret.getByRole("button", { name: words.finished, exact: true }).click();
      await secret.waitFor({ state: "hidden" });
      assert.equal(await page.getByText(key).count(), 0, "the key is shown once");

      const row = settings.getByRole("listitem").filter({ hasText: name });
      await row.getByText(words.change).waitFor();
      await row.scrollIntoViewIfNeeded();
      await shot(page, `key-list-${language}`);
      await row.getByRole("button", { name: words.revoke, exact: true }).click();
      await page.getByRole("button", { name: words.request, exact: true }).click();
      await enterCode();
      await row.getByText(words.revoked).waitFor();
      const refused = await ask(key, "find");
      assert.deepEqual([refused.status, await refused.json()], [401, { code: "KEY_REJECTED" }]);
      assert.deepEqual(errors, []);
    } finally { await context.close(); }
  });
}
