// One problem, two customers: staff put two Tickets together, answer both once and close both, and neither customer
// sees anything of the other. Set STAFF_SHOTS to a directory to also keep screenshots.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { after } from "node:test";
import type { Page } from "playwright";
import { api, internal } from "../../convex/_generated/api";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { expectAccessible } from "./a11y";
import { baseURL, convex, copy, localIdentityAdmin, open, seed, suiteBrowser, workflowTest as test } from "./harness";

const browsers = suiteBrowser();
after(() => browsers.close());
const phone = { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true };
const staffToken = () => seed.sessions[0];
const loaded = { waitUntil: "domcontentloaded", timeout: 30_000 } as const;
const TITLE = "Receipt printer prints blank paper";
const WORDS = "We found it. A fix comes with the next update.";

async function shot(page: Page, name: string) {
  const directory = process.env.STAFF_SHOTS;
  if (!directory) return;
  mkdirSync(directory, { recursive: true });
  await page.waitForTimeout(350);
  await page.screenshot({ path: path.join(directory, `${name}.png`) });
}
const fits = async (page: Page) => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true, "page overflows sideways");

async function twoCustomers() {
  const key = `S${crypto.randomUUID().replace(/-/g, "").slice(0, 7).toUpperCase()}`;
  const project = await convex.mutation(api.projects.createProject, { token: staffToken(), name: `Same ${key}`, key });
  const admin = localIdentityAdmin();
  after(async () => { await admin(internal.projects.setArchived, { projectId: project._id, archived: true }); });
  const ids = [];
  for (const [who, title] of [[1, TITLE], [2, `${TITLE} after update`]] as const) {
    const invite = await convex.mutation(api.identity.createCustomerInvitation, { token: staffToken(), projectId: project._id, eligibilityConfirmed: true });
    await convex.mutation(api.identity.joinWithInvitation, { token: seed.sessions[who], invitation: invite.secret });
    ids.push(await convex.mutation(api.tickets.createTicket, { token: seed.sessions[who], projectId: project._id, title,
      description: "Nothing comes out of the printer.", media: [], requestId: crypto.randomUUID() }));
  }
  const refs = await Promise.all(ids.map(async id => formatTicketNumber((await convex.query(api.tickets.getTicket, { token: staffToken(), id }))!.ticketNumber, key)));
  return { key, ids, refs };
}
const bodies = async (id: Awaited<ReturnType<typeof twoCustomers>>["ids"][number]) =>
  (await convex.query(api.conversations.page, { token: staffToken(), id, paginationOpts: { numItems: 20, cursor: null } })).page.map(row => row.body);

test("same problem: two customers, one answer and one fix, and Undo sends nothing", { timeout: 180_000 }, async () => {
  const { key, ids, refs } = await twoCustomers();
  const f = await open(await browsers.get(), "staff");
  const { page } = f;
  try {
    await page.getByRole("dialog").getByRole("button", { name: copy("en", "closeDialog"), exact: true }).click();
    await page.goto(`${baseURL}/staff?project=${key}&view=queue&ticket=${ids[1]}`, loaded);
    await page.getByRole("button", { name: "Same problem as…" }).click();
    const picker = page.getByRole("dialog", { name: "Same problem as…" });
    await picker.getByRole("button", { name: new RegExp(refs[0]) }).waitFor();
    await shot(page, "same-picker-desktop-en");
    await picker.getByRole("button", { name: new RegExp(refs[0]) }).click();
    const line = page.getByRole("button", { name: `Same problem: ${TITLE} · 2 customers` });
    await line.waitFor();
    await shot(page, "same-ticket-desktop-en");
    await line.click();
    const shared = page.getByRole("dialog", { name: "Same problem", exact: true });
    await shared.getByText("2 customers", { exact: true }).waitFor();
    await expectAccessible(page, "shared problem");
    await shot(page, "same-page-desktop-en");

    // A reply, taken back in time.
    await shared.getByRole("button", { name: "Reply to all" }).click();
    await shared.getByLabel("Message each customer reads").fill(WORDS);
    await shared.getByRole("status").getByText(/2 customers · 2 Tickets/).waitFor();
    await shot(page, "same-reply-desktop-en");
    await shared.getByRole("button", { name: "Send", exact: true }).click();
    await shared.getByRole("button", { name: "Undo", exact: true }).click();
    await shared.getByText("Taken back. Nothing was sent.").waitFor();
    assert.deepEqual(await bodies(ids[0]), []);

    // And sent: ten seconds, then one in each Ticket.
    await shared.getByRole("button", { name: "Reply to all" }).click();
    await shared.getByLabel("Message each customer reads").fill(WORDS);
    await shared.getByRole("button", { name: "Send", exact: true }).click();
    await shared.getByText(/Goes in \d+ s/).waitFor();
    await shot(page, "same-waiting-desktop-en");
    await shared.getByText("Done for 2 of 2").waitFor({ timeout: 40_000 });
    for (const id of ids) assert.deepEqual(await bodies(id), [WORDS]);

    // Fixed for all asks once.
    await shared.getByRole("button", { name: "Fixed for all" }).click();
    await shared.getByRole("button", { name: "Next", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: "Close 2 Tickets", exact: true });
    await sheet.getByLabel("Problem").fill("The paper came out blank.");
    await sheet.getByLabel("Changed").fill("We updated the printer driver.");
    await shot(page, "same-closing-desktop-en");
    // The sheet has its answer, so no dialog appears again, not even until the send is answered.
    await page.evaluate(() => {
      const seen = window as unknown as { dialogsAdded: number };
      seen.dialogsAdded = 0;
      new MutationObserver(records => {
        for (const node of records.flatMap(record => [...record.addedNodes])) {
          if (node instanceof Element && (node.matches("[role=dialog]") || node.querySelector("[role=dialog]"))) seen.dialogsAdded++;
        }
      }).observe(document.body, { childList: true, subtree: true });
    });
    await sheet.locator('button[type="submit"]').click();
    await shared.getByText(/Goes in \d+ s/).waitFor();
    await sheet.waitFor({ state: "detached" });
    assert.equal(await page.evaluate(() => (window as unknown as { dialogsAdded: number }).dialogsAdded), 0);
    await shared.getByText("Done for 2 of 2").waitFor({ timeout: 40_000 });
    await shot(page, "same-fixed-desktop-en");
    for (const id of ids) assert.equal((await convex.query(api.tickets.getTicket, { token: staffToken(), id }))!.status, "done");

    // Taken out, and put back with Undo while the page stays open.
    await shared.getByRole("button", { name: `Take out ${refs[1]}` }).click();
    await shared.getByText("1 customer", { exact: true }).waitFor();
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await shared.getByText("2 customers", { exact: true }).waitFor();
  } finally { await f.context.close(); }

  // "Not yet" from one customer opens their own Ticket only.
  const version = (await convex.query(api.tickets.getTicket, { token: staffToken(), id: ids[1] }))!.version;
  await convex.mutation(api.asks.confirmFixed, { token: seed.sessions[2], ticketId: ids[1], fixed: false, expectedVersion: version });
  assert.equal((await convex.query(api.tickets.getTicket, { token: staffToken(), id: ids[0] }))!.status, "done");

  for (const [language, device, name, dark] of [["th", phone, "phone-th", false], ["en", phone, "phone-en-dark", true], ["th", {}, "desktop-th-dark", true]] as const) {
    const s = await open(await browsers.get(), "staff", language, undefined, device);
    try {
      if (dark) await s.page.emulateMedia({ colorScheme: "dark" });
      await s.page.getByRole("dialog").getByRole("button", { name: copy(language, "closeDialog"), exact: true }).click();
      await s.page.goto(`${baseURL}/staff?project=${key}&view=queue`, loaded);
      await s.page.locator(`[data-ticket-row="${ids[1]}"]`).waitFor();
      await shot(s.page, `same-list-${name}`);
      await s.page.goto(`${baseURL}/staff?project=${key}&view=queue&ticket=${ids[1]}`, loaded);
      const line = s.page.getByRole("button", { name: language === "th" ? /ปัญหาเดียวกัน:/ : /Same problem:/ });
      await line.waitFor();
      await shot(s.page, `same-ticket-${name}`);
      await line.click();
      const shared = s.page.getByRole("dialog", { name: language === "th" ? "ปัญหาเดียวกัน" : "Same problem", exact: true });
      await shared.getByText(refs[1], { exact: true }).waitFor();
      await shared.getByText(language === "th" ? /กลับมาอีก 1/ : /1 came back/).waitFor();
      await fits(s.page);
      await shot(s.page, `same-page-${name}`);
    } finally { await s.context.close(); }
  }

  // Each customer reads their own words and nothing of the other, or of the shared problem.
  const c = await open(await browsers.get(), "customer", "en", undefined, phone);
  try {
    await c.page.goto(`${baseURL}/customer?project=${key}&ticket=${ids[0]}`, loaded);
    await c.page.getByText(WORDS).first().waitFor();
    const text = await c.page.locator("body").innerText();
    assert.doesNotMatch(text, /Same problem|2 customers/i);
    assert.ok(!text.includes(refs[1]));
    await shot(c.page, "same-customer-phone-en");
  } finally { await c.context.close(); }
});
