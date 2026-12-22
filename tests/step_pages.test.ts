import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { TicketCliError } from "../scripts/ticket/errors";
import { readStepPages, stepPageRequestId } from "../scripts/ticket/step-pages";
import { isPageSpot, pageSecurityHeaders } from "../shared/ticket-pages";

const failure = (code: string) => (error: unknown) => error instanceof TicketCliError && error.code === code;

test("--page sends each file once with every place in it; --pages sends one folder", async () => {
  const dir = mkdtempSync(join(tmpdir(), "step-pages-"));
  try {
    mkdirSync(join(dir, "css"));
    writeFileSync(join(dir, "receipt.html"), '<link rel="stylesheet" href="css/a.css"><b id="total">1</b><b id="ภาษี">2</b>');
    writeFileSync(join(dir, "refund.html"), "<p>Refund</p>");
    writeFileSync(join(dir, "css/a.css"), "b{color:red}");
    const receipt = join(dir, "receipt.html");
    const alone = await readStepPages([`${receipt}#total`, join(dir, "refund.html"), `${receipt}#ภาษี`]);
    assert.deepEqual(alone.map(set => [set.bundle.files.map(file => file.path), set.pages]), [
      [["receipt.html"], [{ path: "receipt.html", spot: "total" }, { path: "receipt.html", spot: "ภาษี" }]],
      [["refund.html"], [{ path: "refund.html" }]],
    ]);
    const [together, ...rest] = await readStepPages(["refund.html", `${receipt}#total`], dir);
    assert.equal(rest.length, 0);
    assert.deepEqual([together.bundle.files.length, together.pages], [3, [{ path: "refund.html" }, { path: "receipt.html", spot: "total" }]]);
    for (const [spec, folder, code] of [[`${receipt}#nope`, undefined, "STEP_PAGE_INVALID"], [join(dir, "css/a.css"), undefined, "STEP_PAGE_INVALID"],
      [`${receipt}#a b`, undefined, "STEP_PAGE_INVALID"], [join(dir, "gone.html"), undefined, "PAGE_SOURCE_NOT_FOUND"], ["gone.html", dir, "PAGE_ENTRY_INVALID"]] as const) {
      await assert.rejects(readStepPages([spec], folder), failure(code), spec);
    }
    // The same page from the same person is one upload; another person or a change is another.
    const id = await stepPageRequestId("POS-1", "a@b", alone[0].bundle);
    assert.equal(await stepPageRequestId("POS-1", "a@b", (await readStepPages([receipt]))[0].bundle), id);
    assert.notEqual(await stepPageRequestId("POS-1", "c@b", alone[0].bundle), id);
    assert.notEqual(await stepPageRequestId("POS-2", "a@b", alone[0].bundle), id);
    assert.match(id, /^[0-9a-f]{64}$/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("only named apps may frame a page, and a spot is a plain id", () => {
  const shared = pageSecurityHeaders("https://x.convex.site", "k");
  assert.ok(shared["X-Frame-Options"] === "DENY" && shared["Content-Security-Policy"].includes("frame-ancestors 'none'"));
  const framed = pageSecurityHeaders("https://x.convex.site", "k", ["https://app.example"]);
  assert.ok(!("X-Frame-Options" in framed) && framed["Content-Security-Policy"].endsWith("frame-ancestors https://app.example"));
  for (const spot of ["total", "split-total", "ยอดรวม", "a.b:c_1"]) assert.ok(isPageSpot(spot), spot);
  for (const spot of ["", "a b", "#a", "-a", '"x', "<a", "a".repeat(81)]) assert.ok(!isPageSpot(spot), spot);
});
