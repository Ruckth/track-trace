// A Result in the staff workspace, with the real page Worker on this computer:
// published through the HTTP route, opened over its Ticket, and closed to customers.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after } from "node:test";
import type { Id } from "../../convex/_generated/dataModel";
import { api } from "../../convex/_generated/api";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { TEMPLATE_SANDBOX, templateFormData } from "../../shared/ticket-pages";
import { expectAccessible } from "./a11y";
import { answer, baseURL, convex, copy, open, openPart, seed, suiteBrowser, workflowTest as test, type Language } from "./harness";

const browsers = suiteBrowser();
after(() => browsers.close());
const example = new URL("../../scripts/ticket/examples/result/", import.meta.url);

async function publish(token: string, id: Id<"tickets">, key = crypto.randomUUID()) {
  const { siteUrl } = await convex.query(api.pages.publishTarget, { token });
  const ticket = (await convex.query(api.tickets.getTicket, { token, id }))!, reference = formatTicketNumber(ticket.ticketNumber, ticket.projectKey);
  const names = ["before.avif", "pay.avif", "settings.avif", "slip.avif"];
  const body = templateFormData(await readFile(new URL("result.json", example), "utf8"), await Promise.all(names.map(async path => ({ path, blob: new Blob([await readFile(new URL(path, example))]) }))));
  const response = await fetch(`${siteUrl}/v1/tickets/${reference}/pages`, { method: "POST", body, headers: { Authorization: `Bearer ${token}`, "Idempotency-Key": key } });
  const page = await response.json() as { pageId: Id<"ticketPages">; appUrl: string; code?: string };
  assert.equal(response.status, 201, JSON.stringify(page));
  return { ...page, reference, project: ticket.projectKey };
}

const title = "Deposits when booking";
/** Playwright's own service-worker probe cannot run inside the locked frame (see hostedPageErrors). */
const real = (errors: string[]) => errors.filter(message => !/Service worker is disabled because the context is sandboxed/.test(message));
for (const [language, viewport] of [["en", { width: 1280, height: 800 }], ["th", { width: 390, height: 844 }]] as const satisfies [Language, object][]) {
  test(`staff open a Result over its Ticket and Back closes it (${language})`, async () => {
    const { page, context, token, errors } = await open(await browsers.get(), "staff", language, undefined, { viewport });
    try {
      const id = seed.tickets[1], published = await publish(token, id);
      await page.goto(`${baseURL}/staff?project=${published.project}&view=queue&ticket=${id}`);
      const detail = page.locator("#staff-ticket-detail");
      await openPart(detail, copy(language, "pagesTitle"));
      const row = detail.getByRole("listitem").filter({ hasText: title }).first();
      await row.getByText(copy(language, "pageStaffOnly")).waitFor();
      await expectAccessible(page, `page rows ${language}`);
      await row.getByRole("button", { name: copy(language, "openPageNamed", { name: title }), exact: true }).click();

      const viewer = page.getByRole("dialog", { name: title });
      await viewer.waitFor();
      const frame = viewer.locator("iframe");
      assert.equal(await frame.getAttribute("sandbox"), TEMPLATE_SANDBOX);
      const shown = viewer.frameLocator("iframe");
      await shown.getByRole("heading", { level: 1, name: title }).waitFor();
      // Every picture arrives through the Worker, also the ones the first pass did not wait for.
      await shown.locator("img").first().waitFor();
      const src = (await frame.getAttribute("src"))!;
      const inside = page.frames().find(item => item.url() === src)!;
      await inside.waitForFunction(() => [...document.images].filter(image => image.src).every(image => { image.loading = "eager"; return image.complete && image.naturalWidth > 0; }));
      const box = (await frame.boundingBox())!;
      assert.ok(box.width >= viewport.width - 2 && box.height > viewport.height - 80, `the page takes the screen: ${JSON.stringify(box)}`);
      assert.match(page.url(), /[?&]page=/);

      await page.goBack();
      await viewer.waitFor({ state: "hidden" });
      await detail.getByRole("heading", { level: 2 }).waitFor();
      await page.goForward();
      await viewer.waitFor();
      await page.keyboard.press("Escape");
      await viewer.waitFor({ state: "hidden" });
      await detail.waitFor();
      assert.doesNotMatch(page.url(), /[?&]page=/);

      // The address the command prints opens the same page.
      await page.goto(published.appUrl.replace(/^https?:\/\/[^/]+/, baseURL));
      await page.getByRole("dialog", { name: title }).waitFor();
      await page.getByRole("dialog", { name: title }).getByRole("button", { name: copy(language, "closeDialog") }).click();
      await page.getByRole("dialog", { name: title }).waitFor({ state: "hidden" });
      // On a computer that address opens the Board, where the Ticket is a dialog of its own. It stays.
      await (language === "en" ? page.getByRole("dialog", { name: published.reference }) : detail).waitFor();
      await page.goto(`${baseURL}/staff?project=${published.project}&view=queue&ticket=${id}`);

      // Taken away: the open page's address ends, and a new one is refused.
      await openPart(detail, copy(language, "pagesTitle"));
      await detail.getByRole("listitem").filter({ hasText: title }).first().getByRole("button", { name: copy(language, "removePageNamed", { name: title }), exact: true }).click();
      await answer(page, copy(language, "removePage"), "confirm");
      await page.getByText(copy(language, "pageRemoved")).waitFor();
      assert.equal(await convex.mutation(api.pages.openPage, { token, id, pageId: published.pageId }), null);
      await page.goto(published.appUrl.replace(/^https?:\/\/[^/]+/, baseURL));
      await page.getByRole("dialog").getByText(copy(language, "pageUnavailable")).waitFor();
      assert.deepEqual(real(errors), []);
    } finally { await context.close(); }
  });
}

test("a customer sees no trace of a Result that only staff can open", async () => {
  const staff = seed.sessions[0], id = seed.tickets[1];
  const published = await publish(staff, id);
  const { page, context, token, errors } = await open(await browsers.get(), "customer");
  try {
    assert.deepEqual((await convex.query(api.pages.listTicketPages, { token, id })).filter(row => row._id === published.pageId), []);
    await assert.rejects(convex.mutation(api.pages.openPage, { token, id, pageId: published.pageId }));
    await page.goto(`${baseURL}/customer?project=${published.project}&ticket=${id}&page=${published.pageId}`);
    const detail = page.locator("#customer-ticket-detail");
    await detail.waitFor();
    await openPart(detail, copy("en", "pagesTitle", undefined, "customer"));
    await detail.getByText(copy("en", "customerPagesHint", undefined, "customer")).waitFor();
    assert.equal(await detail.getByText(title).count(), 0);
    assert.equal(await page.getByRole("dialog").count(), 0);
    assert.deepEqual(real(errors), []);
  } finally { await context.close(); }
});
