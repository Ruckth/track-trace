// The parts that say what to do, what is left and whether two systems agree:
// "if this happens", "what is left", "two sides" and "match". What the file may
// say and what the page works out. How they look is in tests/browser/page-parts.test.ts.
import assert from "node:assert/strict";
import test from "node:test";
import type { PagePictures } from "../shared/page-templates/draw";
import { looksOf } from "../shared/page-templates/looks";
import { pagePictures, parsePage, problemLines } from "../shared/page-templates/parse";
import { renderPage } from "../shared/page-templates/render";
import type { HelpPart, TemplateName, TemplatePage } from "../shared/page-templates/types";

type Loose = Record<string, unknown>;
const size = { width: 780, height: 1688 }, files = { "a.png": size, "b.png": { width: 1280, height: 800 } };
const pictures: PagePictures = { "a.png": { src: "aaaa.avif", data: "data:image/avif;base64,AAAA", ...size }, "b.png": { src: "bbbb.avif", width: 1280, height: 800 } };
const spot = [10, 10, 40, 10], place = { picture: "b.png", spot };
const flow = { type: "flow", lanes: ["Shop"], nodes: [{ id: "a", lane: 0, icon: "store", label: "A", note: "First." }, { id: "b", lane: 0, icon: "store", label: "B", note: "Then." }], routes: [{ label: "Way", path: ["a", "b"] }] };
const steps = { type: "steps", sections: [{ id: "pay", items: [{ do: "กด **จ่าย**", moves: [{ picture: "a.png", spot }] }] }] };
const checks = { type: "checks", checked: ["Tests"], notChecked: ["Phone"] };
/** What each template needs beside the part that is tested. */
const BESIDE: Record<TemplateName, Loose[]> = { guide: [steps], plan: [flow], result: [steps, checks], check: [checks] };
const file = (part: Loose, template: TemplateName = "plan", beside = BESIDE[template]): Loose => ({ template, version: 1, title: template === "guide" ? "วิธีทำ" : "Go live", summary: template === "guide" ? "ทำตามนี้" : "What is left.", date: "2026-12-24", parts: [part, ...beside] });
const read = (value: unknown, toTake = false) => parsePage(value, files, { toTake });
const problems = (part: Loose, template?: TemplateName) => problemLines(read(file(part, template)).problems);
const warnings = (part: Loose, template?: TemplateName) => { const parsed = read(file(part, template)); assert.deepEqual(problemLines(parsed.problems), []); return problemLines(parsed.warnings); };
function page(part: Loose, template?: TemplateName): TemplatePage {
  const parsed = read(file(part, template));
  assert.deepEqual(problemLines(parsed.problems), []);
  return parsed.page!;
}
const draw = (part: Loose, template?: TemplateName) => renderPage(page(part, template), pictures);
/** The elements of a page without its styles and scripts. */
const shape = (drawn: string) => [...drawn.replace(/<style>[\s\S]*?<\/style>/, "").replace(/(<script>)[\s\S]*?(<\/script>)/g, "$1$2").matchAll(/<\/?[a-z][a-z0-9]*|<!--/gi)].map(match => match[0]).join(" ");
const NASTY = [`</script><script>alert(1)</script>`, `"it's" & <b>`, `'"><img src=x onerror=alert(1)>`, "</style><!--", "&lt;i&gt;"];
/** The same part with one text in every place a text can be. */
function staysText(part: (text: string) => Loose, template?: TemplateName) {
  const plain = shape(draw(part("word"), template));
  for (const nasty of NASTY) {
    const drawn = draw(part(nasty), template);
    assert.equal(shape(drawn), plain, nasty);
    assert.doesNotMatch(drawn.replace(/&[a-z#0-9]+;/g, ""), /<img src=x|<script>alert/);
  }
}

const help = (...items: Loose[]) => ({ type: "help", items });
const CASE = { ask: "Paid in two ways", answer: "Type it in by hand", icon: "wallet", tested: false, steps: ["Make the document", "Press **Done**"], look: place, open: { ask: "Who types it in?", who: "Mali" } };

test("help: a question can have steps, a picture, a proof and what nobody knows yet", () => {
  const part = page(help(CASE, { ask: "Zero baht", answer: "Nothing to do" })).parts[0] as HelpPart;
  assert.deepEqual(part.items[0], { ...CASE, look: { ...place, act: "look" } });
  assert.deepEqual(part.items[1], { ask: "Zero baht", answer: "Nothing to do" });
  const drawn = draw(help(CASE, { ask: "Zero baht", answer: "Nothing to do" }));
  assert.match(drawn, /Not tried yet/);
  assert.match(drawn, /Waiting for Mali/);
  // One answer is open, and only one of them says something about a test.
  assert.equal(drawn.split('aria-expanded="true"').length - 1, 1);
  assert.equal(drawn.split('class="tag').length - 1, 1);
});

test("help: each mistake names its place", () => {
  const at = "parts[0].items[0]";
  assert.deepEqual(problems(help({ ...CASE, section: "pay" })), [`${at}.section: a Plan has no steps to jump to. Use "look"`]);
  assert.deepEqual(problems(help({ ...CASE, icon: "walet" })), [`${at}.icon: "walet" is not a known icon. Did you mean "wallet"?`]);
  assert.deepEqual(problems(help({ ...CASE, tested: "yes" })), [`${at}.tested: must be true or false`]);
  assert.deepEqual(problems(help({ ...CASE, steps: ["1", "2", "3", "4", "5"] })), [`${at}.steps: has 5 entries; the limit is 4`]);
  assert.deepEqual(problems(help({ ...CASE, open: { ask: "Who?" } })), [`${at}.open.who: is missing`]);
  assert.deepEqual(problems(help({ ...CASE, look: { picture: "c.png", spot } })), [`${at}.look.picture: "c.png" is not one of the pictures. Did you mean "a.png"?`]);
  assert.match(problems(help({ ...CASE, look: { target: "button:Save" } })).join("\n"), /look\.open: is missing\. Say where it is/);
  assert.match(problems(help({ ...CASE, testd: true })).join(), /Did you mean "tested"\?/);
  assert.match(problems(help(CASE), "result").join(), /"help" does not belong in a result/);
});

test("help: a Guide of before is still right, and an answer leads to a section", () => {
  const old = help({ ask: "จ่ายไม่ได้", answer: "ลองอีกครั้ง", section: "pay" });
  assert.deepEqual(problems(old, "guide"), []);
  assert.match(draw(old, "guide"), /<a href="#step-1" data-step="1">/);
  assert.match(problems(help({ ask: "จ่ายไม่ได้", answer: "ลองอีกครั้ง", section: "pya" }), "guide").join(), /"pya" is not the "id" of a section\. Did you mean "pay"\?/);
});

test("help: the camera comes only with a picture", () => {
  assert.doesNotMatch(draw(help({ ask: "A", answer: "B" })), /\.stage|class="cam/);
  assert.match(draw(help(CASE)), /\.stage/);
  assert.deepEqual(pagePictures(page(help(CASE))), ["b.png"]);
  staysText(text => help({ ask: text, answer: text, steps: [text], look: place, open: { ask: text, who: text.slice(0, 24) } }));
});

test("the places of a part are found with their way in the file, before and after checking", () => {
  const part = help({ ask: "A", answer: "B" }, CASE);
  assert.deepEqual(looksOf(part).map(({ at, side }) => [at, side]), [[".items[1].look", "look"]]);
  assert.deepEqual(looksOf(page(part).parts[0]).map(({ at, look }) => [at, look.picture]), [[".items[1].look", "b.png"]]);
  // Before and after stand together, as people read them.
  assert.deepEqual(looksOf({ type: "heat", items: [{ before: {}, after: {} }, { before: {} }] } as { type: string }).map(({ at }) => at), [".items[0].before", ".items[0].after", ".items[1].before"]);
  assert.deepEqual([looksOf({ type: "steps" }), looksOf({ type: "help", items: "no" } as { type: string }), looksOf({})], [[], [], []]);
});
