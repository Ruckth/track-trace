// The Check template: the page counts and sorts the problems itself, so a file can
// never claim another total. How the table looks and moves: tests/browser/page-checks.test.ts.
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import test from "node:test";
import { heatOrder, heatRows, isLeft } from "../shared/page-templates/heat";
import { firstPicture } from "../shared/page-templates/render";
import { pagePictures, parsePage, problemLines } from "../shared/page-templates/parse";
import type { HeatPart } from "../shared/page-templates/types";
import { checkContent, drawCheck, type Problem } from "./check-sample";

const size = { width: 780, height: 1688 }, files = { "before.avif": size, "pay.avif": size, "slip.avif": size };
const problems = (value: unknown, toTake = false) => problemLines(parsePage(value, files, { toTake }).problems);
const heat = (value: unknown = checkContent()) => parsePage(value, files).page!.parts[0] as HeatPart;
/** One field of the first problem changed, or left out with `undefined`. */
const first = (change: object) => checkContent(items => [JSON.parse(JSON.stringify({ ...items[0], ...change })) as Problem]);
const withPart = (change: object) => { const value = checkContent(); Object.assign(value.parts[0], change); return value; };
const AT = "parts[0].items[0]";

test("the worst screen comes first, then the worst problem of each cell", () => {
  const part = heat(), rows = heatRows(part);
  assert.deepEqual(rows.map(row => row.place.id), ["topup", "team", "banner", "bill", "acct", "help"]);
  assert.deepEqual(rows[0].cells.map(cell => cell.map(item => item.level)), [["serious", "medium"], ["small"], ["small"], ["small", "small"]]);
  assert.deepEqual(rows[5].cells, [[], [], [], []]);
  const order = heatOrder(part);
  assert.equal(order.length, 22);
  assert.equal(order.filter(isLeft).length, 3);
  assert.equal(order[0].label, "Label 5");
});

test("the page counts for itself, at both moments", async () => {
  const page = await drawCheck(checkContent());
  assert.match(page, /<span class="wf"><b>22<\/b> problems found<\/span><span class="wa"><b>3<\/b> left of 22<\/span>/);
  const lab = (moment: string) => [...new RegExp(`<div class="${moment}"><div class="bars"[\\s\\S]*?</ul>`).exec(page)![0].matchAll(/<span>(\d+) (\w+)<\/span>/g)].map(match => `${match[1]} ${match[2]}`);
  assert.deepEqual(lab("wf"), ["3 Serious", "6 Medium", "13 Small"]);
  assert.deepEqual(lab("wa"), ["1 Serious", "1 Medium", "1 Small", "19 Fixed"]);
  // 24 cells, 14 with a problem; the others say OK and cannot be pressed.
  assert.equal(page.split('<span class="c okay">OK</span>').length - 1, 24 - page.split('<button class="c"').length + 1);
  assert.equal(page.split("<tr data-cell=").length - 1, 22);
  assert.deepEqual(problems(withPart({ total: 21 })), ["parts[0].total: is not a known field. Choose from: type, heading, note, places, kinds, items."]);
});

test("a page before any fix has one moment", async () => {
  const page = await drawCheck(checkContent(items => items.map(({ after: _after, ...item }) => ({ ...item, status: "planned" }))));
  assert.ok(!page.includes('class="seg when'));
  assert.ok(!page.includes('class="go flip"'));
  assert.equal(page.split('class="now planned"').length - 1, 22);
});

test("the first picture on the stage is part of the page", () => {
  const { page } = parsePage(checkContent(), files);
  assert.equal(firstPicture(page!), (heatOrder(heat())[0].before).picture);
  assert.deepEqual([...pagePictures(page!)].sort(), ["before.avif", "pay.avif", "slip.avif"]);
});

test("22 problems stay small", async () => {
  const bytes = gzipSync(await drawCheck(checkContent())).length;
  assert.ok(bytes <= 30 * 1024, `${bytes} bytes without pictures`);
});

test("every mistake names its place", () => {
  assert.deepEqual(problems(checkContent()), []);
  assert.deepEqual(problems(first({ place: "bil" })), [`${AT}.place: "bil" is not one of the places. Did you mean "bill"?`]);
  assert.deepEqual(problems(first({ kind: undefined })), [`${AT}.kind: is missing. Write the "id" of one of the kinds`]);
  assert.match(problems(first({ level: "big" }))[0], /items\[0\]\.level: "big" is not a known level/);
  assert.match(problems(first({ status: "fixd" }))[0], /status: "fixd" is not a known status\. Did you mean "fixed"\?/);
  assert.deepEqual(problems(first({ label: "a".repeat(25) })), [`${AT}.label: is 25 characters; the limit is 24`]);
  for (const status of ["fixed", "half"]) assert.deepEqual(problems(first({ status, after: undefined })), [`${AT}.after: is missing. Show the screen after the fix, or write "status": "planned"`]);
  assert.deepEqual(problems(first({ status: "planned", after: undefined })), []);
  assert.deepEqual(problems(first({ before: { picture: "pay.avif", spot: [97, 10, 8, 5] } })), [`${AT}.before.spot: goes past the right edge (97 + 8 > 100)`]);
  assert.deepEqual(problems(withPart({ kinds: [{ id: "correct", name: "A" }, { id: "correct", name: "B" }] })).slice(0, 1), ['parts[0].kinds[1].id: "correct" is there twice']);
  assert.deepEqual(problems({ ...checkContent(), parts: checkContent().parts.slice(1) }), ['parts: needs a "heat" part']);
  assert.deepEqual(problems({ ...checkContent(), parts: checkContent().parts.slice(0, 1) }), ['parts: needs a "checks" part']);
});

test("a fix that shows the same picture gives a warning", () => {
  const same = { picture: "pay.avif", spot: [10, 10, 20, 10] };
  assert.deepEqual(problemLines(parsePage(first({ before: same, after: same }), files).warnings), [`${AT}: is "fixed", but both pictures are the same`]);
  assert.deepEqual(problemLines(parsePage(first({ before: same, after: { ...same, spot: [10, 30, 20, 10] } }), files).warnings), []);
});

test("a screen of the app says where it is and who looks", () => {
  const screen = { as: "staff", device: "computer" }, before = { open: "/staff", tap: ["button:Filters", "field:Name=Rent"], target: "text:Rent" };
  assert.match(problems(first({ before }), true)[0], /^screen: is missing/);
  assert.deepEqual(problems({ ...first({ before }), screen }, true), []);
  const own = first({ before });
  Object.assign((own.parts[0] as { places: object[] }).places[0], { screen });
  assert.deepEqual(problems(own, true), []);
  assert.match(problems(own)[0], /before: has no picture yet\. Run \.\/ticket page check first/);
  assert.match(problems({ ...first({ before: { target: "text:Rent" } }), screen }, true)[0], /before\.open: is missing/);
  assert.match(problems({ ...first({ before: { ...before, tap: ["Filters"] } }), screen }, true)[0], /before\.tap\[0\]: must be a kind and a name/);
  assert.match(problems(first({ before: { picture: "pay.avif", spot: [1, 1, 9, 9], tap: ["button:Filters"] } }))[0], /before\.tap: is only used on a screen of the app/);
});
