// The parts that say what to do, what is left and whether two systems agree:
// "if this happens", "what is left", "two sides" and "match". What the file may
// say and what the page works out. How they look is in tests/browser/page-parts.test.ts.
import assert from "node:assert/strict";
import test from "node:test";
import type { PagePictures } from "../shared/page-templates/draw";
import { looksOf } from "../shared/page-templates/looks";
import { pagePictures, parsePage, problemLines } from "../shared/page-templates/parse";
import { renderPage } from "../shared/page-templates/render";
import { countTasks, findCircle, type TaskHead } from "../shared/page-templates/tasks";
import type { HelpPart, TasksPart, TemplateName, TemplatePage } from "../shared/page-templates/types";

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

const tasks = (...items: Loose[]) => ({ type: "tasks", items });
const job = (id: string, change: Loose = {}): Loose => ({ id, title: id, who: ["Ann"], doneWhen: "It works", ...change });
const ANSWERS = { decides: "Ann", stop: "One total is wrong", back: "Close the menu" };
const gate = (change: Loose = {}): Loose => ({ gate: "Open the shop", ...ANSWERS, ...change });
const T = "parts[0].items";

test("tasks: what is now, waiting and ready is counted from the order", () => {
  /** Tasks as `a` now, `a+` done, `a<b` after b. Gates as `|` with three answers, `|?` with ideas, `|!` open. */
  const count = (words: string) => {
    const items = words.split(" ").map(word => word.startsWith("|") ? gate(word === "|?" ? { stop: { idea: "?" }, back: { idea: "?" } } : word === "|!" ? { open: true } : {})
      : job(word.replace(/[+<].*/, ""), { ...(word.includes("+") ? { done: true } : {}), ...(word.includes("<") ? { after: word.split("<")[1].split(",") } : {}) }));
    const { rows, head } = countTasks(page(tasks(...items)).parts[0] as TasksPart);
    return [rows.map(row => "gate" in row ? row.state : `${row.state}${row.waitsFor || ""}`).join(" "), head] as const;
  };
  const cases: [string, string, TaskHead][] = [
    ["a b<a", "now waiting1", { state: "left", tasks: 2, of: 2 }],
    ["a+ b<a c", "done now now", { state: "left", tasks: 2, of: 3 }],
    ["a+ b+", "done done", { state: "allDone" }],
    ["a b c<a,b | d", "now now waiting2 closed waiting", { state: "notReady", tasks: 3, answers: 0 }],
    ["a+ |? d", "done closed waiting", { state: "notReady", tasks: 0, answers: 2 }],
    ["a+ | d", "done ready waiting", { state: "ready" }],
    ["a+ |! d", "done open now", { state: "left", tasks: 1, of: 2 }],
    // The second gate is never ready while the first one is closed.
    ["a |? b |", "now closed waiting closed", { state: "notReady", tasks: 1, answers: 2 }],
    ["a+ |! b |? c", "done open now closed waiting", { state: "notReady", tasks: 1, answers: 2 }],
    ["a+ |! b+", "done open done", { state: "allDone" }],
  ];
  for (const [words, rows, head] of cases) assert.deepEqual(count(words), [rows, head], words);
  assert.deepEqual(findCircle([{ id: "x", after: ["key"] }, { id: "key", after: ["setup"] }, { id: "setup", after: ["key"] }]), ["key", "setup", "key"]);
  assert.equal(findCircle([{ id: "a", after: ["b", "c"] }, { id: "b", after: ["c"] }, { id: "c", after: [] }]), undefined);
});

test("tasks: each mistake names its place and what to do", () => {
  assert.deepEqual(problems(tasks(job("key"), job("setup", { after: ["kye"] }))), [`${T}[1].after[0]: "kye" is not one of the tasks. Did you mean "key"?`]);
  assert.deepEqual(problems(tasks(job("key", { after: ["setup"] }), job("setup", { after: ["key"] }))), [`${T}[0].after: goes in a circle: key → setup → key`]);
  assert.deepEqual(problems(tasks(job("key"), job("setup", { after: ["key"], done: true }))), [`${T}[1]: is done, but "key" is not. Which one is right?`]);
  assert.deepEqual(problems(tasks(job("key", { after: ["first"] }), gate(), job("first"))), [`${T}[0].after[0]: waits for "first", which comes after the gate`]);
  assert.deepEqual(problems(tasks(job("key", { done: true }), gate({ open: true, back: { idea: "Close it" } }))), [`${T}[1]: cannot be open: "back" is only an idea`]);
  assert.deepEqual(problems(tasks(job("key"), gate({ open: true }))), [`${T}[1]: cannot be open: "key" is not done`]);
  assert.deepEqual(problems(tasks(job("key", { done: true }), gate(), gate({ open: true }))), [`${T}[2]: cannot be open: the gate before it is not`]);
  assert.deepEqual(problems(tasks(job("a", { sub: [{ what: "Kinds", done: 300, of: 120 }] }), job("b"))), [`${T}[0].sub[0].done: is 300 of 120`]);
  assert.deepEqual(problems(tasks(job("a", { sub: [{ what: "Kinds", done: 3 }] }), job("b"))), [`${T}[0].sub[0].of: is missing. Say out of how many`]);
  assert.deepEqual(problems(tasks(job("a", { sub: [{ what: "Kinds", done: true, of: 3 }] }), job("b"))), [`${T}[0].sub[0].done: must be a number, because "of" is one`]);
  assert.deepEqual(problems(tasks(job("a"), job("a"))), [`${T}[1].id: "a" is there twice`]);
  assert.deepEqual(problems(tasks(gate(), gate(), gate(), gate())), [`${T}: has 4 gates; the limit is 3`]);
  assert.deepEqual(problems(tasks(job("a", { say: { to: "Ann", text: "x".repeat(401) } }), job("b"))), [`${T}[0].say.text: is 401 characters; the limit is 400`]);
  const both = { ...file(tasks(job("a"), job("b")), "result"), parts: [tasks(job("a"), job("b")), { type: "needs", items: [{ what: "Pay" }] }, ...BESIDE.result] };
  assert.deepEqual(problemLines(read(both).problems), ['parts[1]: "needs" and "tasks" both say what is left. Keep "tasks"']);
});

test("tasks: a Plan can be only this, and what is forgotten gives a warning", () => {
  const alone = (part: Loose) => problemLines(read(file(part, "plan", [])).problems);
  assert.deepEqual(alone(tasks(job("a"), job("b"))), []);
  assert.deepEqual(alone(help(CASE)), ['parts: needs "design", "flow" or "tasks". A page is never only text']);
  assert.deepEqual(warnings(tasks(job("a", { who: undefined, doneWhen: undefined }), gate({ back: undefined }), job("b", { who: undefined }))), [
    `${T}[1]: has no "back". How do people go back when it goes wrong?`, `${T}[0]: can start now, but has no "who" and no "doneWhen"`,
  ]);
  assert.match(warnings(tasks(job("a"), gate(), job("b", { done: true }))).join(), /is done, but the gate before it is not open/);
});

test("tasks: the page says it in words, and a message keeps its lines", () => {
  const say = { to: "Mali", text: "Hello & welcome,\n**please** set the key." };
  const drawn = draw(tasks(job("key", { say }), job("ask"), job("setup", { after: ["key", "ask"], sub: [{ what: "Kinds", done: 45, of: 120 }, { what: "VAT", done: true }] }), gate({ stop: { idea: "One total" }, back: undefined }), job("first")));
  for (const words of ["Not ready yet", "3 tasks and 2 answers left", "Can start now", "Waits for 2 tasks", "75 of 120 left", "2 answers missing", "For example: One total", "No answer yet", "Waits for the yes"]) assert.ok(drawn.includes(words), words);
  const link = /<a class="go send" href="([^"]+)" target="_blank" rel="noopener noreferrer">/.exec(drawn)![1];
  assert.equal(new URL(link).origin + new URL(link).pathname, "https://line.me/R/share");
  assert.equal(new URL(link).searchParams.get("text"), "Hello & welcome,\nplease set the key.");
  assert.match(drawn, /<p class="msg">Hello &amp; welcome,\nplease set the key\.<\/p>/);
  // The script is only for copying, and a page without this part has nothing of it.
  assert.doesNotMatch(draw(help(CASE)), /\.road/);
  assert.equal(renderPage(parsePage(file(tasks(job("a"), job("b")), "plan", []), files).page!, pictures).split("<script").length - 1, 0);
  for (const [n, words] of [[1, "1 task left"], [2, "2 tasks left"]] as const) assert.ok(draw(tasks(...Array.from({ length: n }, (_, i) => job(`t${i}`)), gate())).includes(words), words);
  staysText(text => tasks({ id: "a", title: text, who: [text.slice(0, 24)], doneWhen: text, sub: [{ what: text, done: 1, of: 2, note: text }], say: { to: text.slice(0, 24), text } }, { gate: text, decides: text, stop: { idea: text } }));
});
