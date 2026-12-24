// The parts that say what to do, what is left and whether two systems agree:
// "if this happens", "what is left", "two sides" and "match". What the file may
// say and what the page works out. How they look is in tests/browser/page-parts.test.ts.
import assert from "node:assert/strict";
import test from "node:test";
import { fillFromSteps } from "../scripts/ticket/page-steps";
import type { TicketSteps } from "../scripts/ticket/remote";
import type { PagePictures } from "../shared/page-templates/draw";
import { appLink } from "../shared/page-templates/client/apps";
import { looksOf } from "../shared/page-templates/looks";
import { pagePictures, parsePage, problemLines } from "../shared/page-templates/parse";
import { renderPage } from "../shared/page-templates/render";
import { signOf } from "../shared/page-templates/pairs";
import { countTasks, findCircle, type TaskHead } from "../shared/page-templates/tasks";
import type { HelpPart, PairsPart, TasksPart, TemplateName, TemplatePage } from "../shared/page-templates/types";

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

test("help: nobody knows the answer yet, so the page says only who can", () => {
  const nobody = { ask: "The printer is offline", open: { ask: "Who do we call?", who: "Beam" } };
  assert.equal("answer" in (page(help(nobody)).parts[0] as HelpPart).items[0], false);
  const drawn = draw(help(nobody));
  assert.match(drawn, /Who do we call\?/);
  assert.doesNotMatch(drawn, /class="so"|undefined/);
  const at = "parts[0].items[0]";
  assert.deepEqual(problems(help({ ask: "The printer is offline" })), [`${at}.answer: is missing. Nobody knows it yet? Write "open" with who can say`]);
  assert.deepEqual(problems(help({ ...nobody, tested: true })), [`${at}.tested: cannot be true without an answer`]);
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
  assert.deepEqual(alone(help(CASE)), ['parts: needs "design", "flow", "tasks" or "pairs". A page is never only text']);
  assert.deepEqual(warnings(tasks(job("a", { who: undefined, doneWhen: undefined }), gate({ back: undefined }), job("b", { who: undefined }))), [
    `${T}[1]: has no "back". How do people go back when it goes wrong?`, `${T}[0]: can start now, but has no "who" and no "doneWhen"`,
  ]);
  assert.match(warnings(tasks(job("a"), gate(), job("b", { done: true }))).join(), /is done, but the gate before it is not open/);
});

test("tasks: the page says it in words, and a message keeps its lines", () => {
  const say = { to: "Mali", text: "Hello & welcome,\n**please** set the key." };
  const drawn = draw(tasks(job("key", { say }), job("ask"), job("setup", { after: ["key", "ask"], sub: [{ what: "Kinds", done: 45, of: 120 }, { what: "VAT", done: true }] }), gate({ stop: { idea: "One total" }, back: undefined }), job("first")));
  for (const words of ["Not ready yet", "3 tasks and 2 answers left", "Can start now", "Waits for 2 tasks", "75 of 120 left", "2 answers missing", "For example: One total", "No answer yet", "Waits for the yes"]) assert.ok(drawn.includes(words), words);
  assert.match(drawn, /<button class="go share js-only"[^>]*>.*?Share the message for Mali/);
  assert.match(drawn, /<p class="msg">Hello &amp; welcome,\nplease set the key\.<\/p>/);
  // A page without this part has nothing of it.
  assert.doesNotMatch(draw(help(CASE)), /\.road/);
  // One sheet for every message, and none while its task still waits.
  const sheets = (...items: Loose[]) => draw(tasks(...items)).split("<dialog ").length - 1;
  assert.deepEqual([sheets(job("a", { say }), job("b", { say })), sheets(job("a"), job("b", { after: ["a"], say }))], [1, 0]);
  for (const inactive of [job("b", { say, done: true }), job("b", { after: ["a"], say })]) {
    assert.doesNotMatch(draw(tasks(job("a"), inactive)), /partSetups\.tasks|line\.me\/R|\.sheet\{/);
  }
  // Without a message there is nothing to share, but the page still follows the look of the app.
  const quiet = renderPage(parsePage(file(tasks(job("a"), job("b")), "plan", []), files).page!, pictures);
  assert.deepEqual([quiet.includes("startPlace"), quiet.includes("partSetups.tasks"), drawn.includes("partSetups.tasks")], [true, false, true]);
  for (const [n, words] of [[1, "1 task left"], [2, "2 tasks left"]] as const) assert.ok(draw(tasks(...Array.from({ length: n }, (_, i) => job(`t${i}`)), gate())).includes(words), words);
  staysText(text => tasks({ id: "a", title: text, who: [text.slice(0, 24)], doneWhen: text, sub: [{ what: text, done: 1, of: 2, note: text }], say: { to: text.slice(0, 24), text } }, { gate: text, decides: text, stop: { idea: text } }));
});

test("a text goes whole into each app's address", () => {
  const text = "เรียนคุณ Mali & ทีม\n50% = 1+1?", at = (link: string) => new URL(link);
  for (const [app, place] of [["line", "https://line.me/R/share"], ["whatsapp", "https://wa.me/"]] as const) {
    const url = at(appLink[app](text));
    assert.deepEqual([url.origin + url.pathname, [...url.searchParams]], [place, [["text", text]]]);
  }
  assert.equal(decodeURIComponent(appLink.email(text)), `mailto:?body=${text.replace("\n", "\r\n")}`);
  // Mail apps show a plus sign as it is, so a space may not become one.
  assert.equal(appLink.email("a b", "c&d e"), "mailto:?subject=c%26d%20e&body=a%20b");
});

test("tasks: what is finished, waiting or cut is never hidden or counted wrong", () => {
  // An open gate is a yes, not a task.
  const drawn = draw(tasks(job("a", { done: true }), job("b", { done: true }), gate({ open: true }), job("c")));
  for (const words of ["1 of 3 tasks left", "2 done"]) assert.ok(drawn.includes(words), words);
  assert.doesNotMatch(draw(tasks(gate({ open: true }), job("a"))), /0 done/);
  assert.deepEqual(problems(tasks(job("a", { done: true, sub: [{ what: "Items", done: 45, of: 120 }] }), job("b"))), [`${T}[0].sub[0]: is not finished, but its task is done, and the page folds a finished task away. Which one is right?`]);
  assert.deepEqual(problems(tasks(job("a", { done: true, sub: [{ what: "Items", done: 120, of: 120 }, { what: "VAT", done: true }] }), job("b"))), []);
  const say = { to: "Ann", text: "Hello" };
  assert.deepEqual(warnings(tasks(job("a", { say }), job("b", { after: ["a"], say }))), [`${T}[1].say: does not show yet: the message comes with the task once it can start`]);
  assert.match(draw(tasks(job("a"), job("b", { after: ["a", "a"] }))), /Waits for 1 task\b/);
  assert.deepEqual(problems(tasks(job("a", { say: { to: "Ann", text: "Hello \ud83d" } }), job("b"))), [`${T}[0].say.text: has half a letter in it, such as an emoji that was cut. Write it again`]);
  assert.deepEqual(problems(tasks(job("a", { say: { to: "Ann", text: "Hello 😀" } }), job("b"))), []);
  const two = (th: string, en: string) => ({ th, en }), who = two("มะลิ", "Beam");
  const both = renderPage(parsePage({ ...file(tasks({ id: "a", title: two("ก", "a"), who: [who], doneWhen: two("ก", "a") }, { id: "b", title: two("ข", "b") }), "plan", []), title: two("ก", "a"), summary: two("ก", "a") }, files).page!, pictures);
  assert.match(both, /<i><span lang="th">ม<\/span><span lang="en">B<\/span><\/i>/);
});

test("tasks: steps that finish in another order do not stop a page", () => {
  const plan = { approvedAt: 1, kinds: [{ key: "screens", name: "Screens", steps: [{ key: "build", name: "Build" }, { key: "test", name: "Test" }] }], parts: [{ key: "receipt", name: "receipt", kind: "screens", steps: [{ key: "build", state: "check" }, { key: "test", state: "done" }] }] };
  const filled = (...items: Loose[]) => read(fillFromSteps(JSON.stringify(file(tasks(...items), "plan", [])), { ticket: "POS-0042", plan } as unknown as TicketSteps).source);
  const build = job("build", { step: "receipt.build" }), test = job("test", { step: "receipt.test", after: ["build"] });
  const { problems, warnings } = filled(build, test);
  assert.deepEqual([problemLines(problems), problemLines(warnings)], [[], [`${T}[1]: is done, but "build" is not (from the step "receipt.build" of the Ticket). The page shows both that way`]]);
  // Whether the small parts or the task are right, the Ticket knows better than this file.
  assert.match(problemLines(filled(job("test", { step: "receipt.test", sub: [{ what: "Items", done: 45, of: 120 }] }), build).warnings).join(), /sub\[0\]: is not finished, but its task is done \(from the step "receipt\.test" of the Ticket\)/);
  assert.deepEqual(problemLines(filled(build, gate({ open: true })).problems), [`${T}[1]: cannot be open: "build" is not done (from the step "receipt.build" of the Ticket)`]);
});

const A = { picture: "a.png", spot }, B = { picture: "b.png", spot };
const fact = (here: string, there: string, label = "Total"): Loose => ({ label, here: { ...A, shows: here }, there: { ...B, shows: there } });
const kase = (change: Loose = {}, ...facts: Loose[]): Loose => ({ name: "Paid", tested: true, facts: facts.length ? facts : [fact("60.00", "60.00")], result: "One receipt is one document", ...change });
const pairs = (...cases: Loose[]) => ({ type: "pairs", sides: ["Shop", "Books"], cases });
const FIRST = "parts[0].cases[0]";

test("pairs: the sign comes from what both sides show", () => {
  const sign = (here: string, there: string) => signOf((page(pairs(kase({ tested: false }, fact(here, there)))).parts[0] as PairsPart).cases[0].facts[0]);
  for (const [here, there, is] of [
    ["RCT-1", "RCT-1", "="], ["10,755.00", "10755", "="], ["฿60", "60.00 บาท", "="], ["60.00", "**60.00**", "="],
    ["60", "61", "≠"], ["(60)", "60", "≠"], ["-5", "5", "≠"], ["10,755.00", "10,575.00", "≠"],
    ["Transfer", "Savings 1234567890", "→"], ["0012", "12", "→"], ["1,23", "123", "→"], ["60", "Paid", "→"],
    ["THB 10,755.00", "THB 17,055.00", "≠"], ["10,755.-", "10755 บาท", "="], ["−500.00", "500.00", "≠"], ["−500.00", "(500)", "="], ["+60", "60", "="], ["$60", "$70", "≠"], ["$60", "฿60", "→"], ["$60", "60", "="],
    ["20261224123456789012", "20261224123456789013", "≠"], ["9007199254740993", "9007199254740992", "≠"], ["1.500", "1.50", "→"], ["1,500.10", "1500.1", "="], ["-0", "0", "="],
  ] as const) assert.equal(sign(here, there), is, `${here} and ${there}`);
  // What differs for one reader decides, also when the first language agrees.
  const words = (here: unknown, there: unknown) => signOf({ here: { shows: here }, there: { shows: there } } as unknown as PairsPart["cases"][0]["facts"][0]);
  assert.equal(words({ th: "100 บาท", en: "100 baht" }, { th: "100 บาท", en: "900 baht" }), "≠");
  assert.equal(words("100", { th: "100", en: "900" }), "≠");
  assert.equal(words({ th: "โอน", en: "Transfer" }, { th: "โอน", en: "Bank" }), "→");
  assert.equal(words({ th: "โอน", en: "Transfer" }, { th: "โอน", en: "Transfer" }), "=");
  assert.equal(words({ th: "100" }, "100"), "=");
  const none = page(pairs(kase({}, { label: "Before", here: { ...A, shows: "Held" }, there: { none: "No document yet" } }))).parts[0] as PairsPart;
  assert.equal(signOf(none.cases[0].facts[0]), "…");
});

test("pairs: each mistake names its place, and a tested case that differs is a warning", () => {
  assert.deepEqual(problems(pairs(kase({ tested: undefined }))), [`${FIRST}.tested: is missing. Did somebody look at both sides? Write true or false`]);
  assert.deepEqual(problems(pairs(kase({}, { label: "Total", here: A, there: { ...B, shows: "60" } }))), [`${FIRST}.facts[0].here.shows: is missing: the words that stand in this place on the picture`]);
  assert.deepEqual(problems(pairs(kase({}, { label: "Total", here: { none: "-" }, there: { none: "-" } }))), [`${FIRST}.facts[0]: shows nothing on both sides. One side needs a picture`]);
  assert.deepEqual(problems(pairs(kase({}, { label: "Total", here: { none: "-", picture: "a.png" }, there: { ...B, shows: "60" } }))), [`${FIRST}.facts[0].here.picture: is not a known field. Choose from: none.`]);
  assert.match(problems({ ...pairs(kase()), sides: ["Shop"] }).join(), /parts\[0\]\.sides/);
  assert.match(problems(pairs(kase({}, ...Array.from({ length: 6 }, () => fact("1", "1"))))).join(), /facts: has 6/);
  assert.deepEqual(warnings(pairs(kase({}, fact("60.00", "61.00")))), [`${FIRST}.facts[0]: is tested, but the numbers differ: 60.00 and 61.00`]);
  assert.deepEqual(warnings(pairs(kase({ tested: false }, fact("60.00", "61.00")))), []);
  assert.deepEqual(warnings(pairs(kase({}, { label: "Total", here: { ...A, shows: "60" }, there: { ...A, shows: "60" } }))), [`${FIRST}.facts[0]: shows the same place of the same picture on both sides`]);
});

test("pairs: the words come from the target, and the command knows both places", () => {
  const taken = { picture: "a.png", spot }, find = (target: unknown, more: Loose = {}) => ({ picture: "a.png", target, taken, ...more });
  const part = pairs(kase({}, { label: "Total", here: find("text:10,755.00"), there: find("text:Transfer", { shows: "Paid in" }) }));
  assert.deepEqual((page(part).parts[0] as PairsPart).cases[0].facts[0].here, { ...taken, act: "look", shows: "10,755.00" });
  assert.deepEqual(looksOf(part).map(({ at, side }) => [at, side]), [[".cases[0].facts[0].here", "here"], [".cases[0].facts[0].there", "there"]]);
  assert.match(problems(pairs(kase({}, { label: "Total", here: find(`text:${"long ".repeat(12)}`), there: { ...B, shows: "60" } }))).join(), /here\.shows: is missing: the name in "target" is too long/);
  // The name of a field is not the amount in it.
  for (const target of ["field:Total", "switch:Tax included", { th: "field:ยอด", en: "field:Total" }]) assert.match(problems(pairs(kase({}, { label: "Total", here: find(target), there: find("text:60") }))).join(), /here\.shows: is missing: what stands in it now/);
  assert.doesNotMatch(problems(pairs(kase({}, { label: "Total", here: find("field:Total", { shows: "60" }), there: find("text:60") }))).join(), /shows/);
  // One side has nothing to look at, so only one picture is taken.
  assert.equal(looksOf(pairs(kase({}, { label: "Total", here: { none: "-" }, there: { ...B, shows: "60" } }))).length, 1);
  assert.deepEqual(pagePictures(page(pairs(kase()))), ["a.png", "b.png"]);
});

test("pairs: stands in a Guide, a Plan and a Result, and makes them more than text", () => {
  assert.deepEqual(problemLines(read(file(pairs(kase()), "plan", [])).problems), []);
  assert.deepEqual(problemLines(read(file(pairs(kase()), "result", [checks])).problems), []);
  assert.deepEqual(problems(pairs(kase({ name: "จ่ายแล้ว", result: "ใบเสร็จ 1 ใบ เป็นเอกสาร 1 ใบ" })), "guide"), []);
  assert.match(problems(pairs(kase()), "check").join(), /"pairs" does not belong in a check/);
  const drawn = draw(pairs(kase({ sent: "Items", kept: "Names" }, fact("60", "61"), fact("a", "a")), kase({ name: "Held", tested: false })), "result");
  for (const words of ["ไม่ตรงกัน", "ตรงกัน", "ยังไม่ได้ลองจริง", "ทดสอบแล้ว", "ส่ง: Items", "ไม่ส่ง: Names"]) assert.ok(drawn.replace(/<(style|script)[\s\S]*?<\/\1>|<[^>]+>/g, "").includes(words), words);
  // Two cameras and the player of the steps share one stage.
  assert.equal(drawn.split("function createStage").length - 1, 1);
  assert.doesNotMatch(draw(help(CASE)), /\.duo/);
  staysText(text => ({ ...pairs({ name: text.slice(0, 30), tested: true, facts: [{ label: text.slice(0, 30), here: { ...A, shows: text }, there: { none: text } }], result: text, sent: text, kept: text }, kase()), sides: [text.slice(0, 20), text.slice(0, 20)] }));
});

test("tasks: what is done comes from the steps of the Ticket", () => {
  const kinds = [{ key: "screens", name: "Screens", steps: [{ key: "design", name: "Design" }, { key: "build", name: "Build" }, { key: "test", name: "Test" }] }];
  const part = (key: string, ...states: string[]) => ({ key, name: key, kind: "screens", steps: states.map((state, index) => ({ key: kinds[0].steps[index].key, state })) });
  const steps = (approvedAt: number | null = 1) => ({ ticket: "POS-0042", plan: { approvedAt, kinds, parts: [part("receipt", "done", "done", "skip"), part("totals", "done", "check", "stuck"), part("extra", "skip", "skip", "skip")] } }) as unknown as TicketSteps;
  const source = JSON.stringify(file(tasks(
    job("a", { step: "receipt" }), job("b", { step: "Totals", done: true, sub: [{ what: "All", step: "screens" }, { what: "One", step: "totals.build", done: 4, of: 9 }, { what: "Mine", done: 1, of: 2 }, { what: "Skipped", step: "extra" }] }), job("c", { done: true })), "plan", []));
  const filled = fillFromSteps(source, steps());
  assert.deepEqual([filled.problems, filled.warnings], [[], []]);
  const [a, b, c] = (JSON.parse(filled.source) as { parts: { items: Loose[] }[] }).parts[0].items;
  assert.deepEqual([a.done, b.done, c.done], [true, false, true]);
  // A step that waits for a check is not done, and a skipped one does not count.
  assert.deepEqual((b.sub as Loose[]).map(({ done, of }) => [done, of]), [[3, 5], [false, undefined], [1, 2], [true, undefined]]);
  assert.deepEqual(problemLines(read(filled.source).problems), []);
  assert.ok(!draw(JSON.parse(filled.source).parts[0]).includes("totals.build"));

  const at = "parts[0]", lines = (given: TicketSteps | undefined, text = source) => { const { warnings, problems } = fillFromSteps(text, given); return [problemLines(problems), problemLines(warnings)]; };
  assert.deepEqual(lines(undefined), [[], [`${at}: 5 things follow the steps of a Ticket. Add --ticket <TICKET> to fill in what is done`]]);
  assert.deepEqual(lines({ ticket: "POS-0042", plan: null } as unknown as TicketSteps), [[`${at}: follows the steps of POS-0042, but it has none. Save them first: ./ticket steps POS-0042 --plan steps.json`], []]);
  assert.deepEqual(lines(steps(null)), [[], [`${at}: the steps of POS-0042 still wait for staff to approve them`]]);
  assert.deepEqual(lines(steps(), source.replace("totals.build", "totals.biuld")), [[`${at}.items[1].sub[1].step: "totals.biuld" is not in this plan. Did you mean "totals.build"?`], []]);
  // Without the Ticket the page still draws; nothing counts as done by itself.
  assert.deepEqual(problemLines(read(source).problems), []);
  assert.deepEqual(problems(tasks(job("a", { step: "a b" }), job("b"))), [`${T}[0].step: must be a part, a kind or one step of the Ticket, for example "receipt" or "receipt.test"`]);
  assert.deepEqual(lines(steps(), "{ not json"), [[], []]);
});
