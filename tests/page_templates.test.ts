// The template pages: what the content file may say, how each mistake is named,
// and what the drawn page may never contain. How it looks and moves is checked
// in tests/browser/page-templates.test.ts.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";
import sharp from "sharp";
import { generated } from "../scripts/pages/build-client.mjs";
import { readTemplatePage } from "../scripts/ticket/page-template";
import { runTicketCli, type TicketCliDeps } from "../scripts/ticket/run";
import { normalizeQuestions, questionProblems, type AskAnswer } from "../shared/customer-asks";
import { pageChoices, pageQuestions } from "../shared/page-questions";
import { baht, countPrice } from "../shared/page-templates/client/sums";
import { nearlySamePixels } from "../shared/image-optimization";
import { prepareTemplatePicture, templatePictureSize } from "../shared/node/template-picture";
import type { PagePictures } from "../shared/page-templates/draw";
import { pagePictures, parsePage, problemLines } from "../shared/page-templates/parse";
import { paperPlaces, renderPage } from "../shared/page-templates/render";
import { STYLES } from "../shared/page-templates/styles.generated";
import type { TemplatePage } from "../shared/page-templates/types";

const root = new URL("..", import.meta.url).pathname;
const exampleFile = join(root, "scripts/ticket/examples/result/result.json");
const size = { width: 780, height: 1688 };
const files = { "a.png": size, "b.png": { width: 1280, height: 800 } };
const spot = [10, 10, 40, 10], on = [12, 12, 10, 5];

type Loose = Record<string, unknown>;
/** The smallest Result that is right, with one step to change. */
function content(step: Loose = {}, change: Loose = {}): Loose {
  return {
    template: "result", version: 1, title: "Deposits", summary: "Customers pay on the phone.", date: "2026-12-23",
    parts: [
      { type: "steps", sections: [{ items: [{ do: "Press **Save**", moves: [{ picture: "a.png", act: "tap", spot }], ...step }] }] },
      { type: "checks", checked: ["The tests passed."], notChecked: ["A real payment."] },
    ], ...change,
  };
}
const withMove = (move: Loose) => content({ moves: [{ picture: "a.png", spot, ...move }] });
const problems = (value: unknown, known = files) => problemLines(parsePage(value, known).problems);
function page(value: unknown): TemplatePage {
  const parsed = parsePage(value, files);
  assert.deepEqual(problemLines(parsed.problems), []);
  return parsed.page!;
}
const pictures: PagePictures = { "a.png": { src: "aaaa.avif", data: "data:image/avif;base64,AAAA", ...size }, "b.png": { src: "bbbb.avif", width: 1280, height: 800 } };
const draw = (value: unknown) => renderPage(page(value), pictures);
const MOVE = "parts[0].sections[0].items[0].moves[0]";

test("the smallest Result is accepted, and a move without a picture uses the one before", () => {
  const parsed = page(content({ moves: [{ picture: "a.png", spot }, { act: "tap", spot }, { picture: "b.png", spot }] }));
  const steps = parsed.parts[0];
  assert.ok(steps.type === "steps");
  assert.deepEqual(steps.sections[0].items[0].moves.map(move => [move.picture, move.act]), [["a.png", "look"], ["a.png", "tap"], ["b.png", "look"]]);
  assert.deepEqual(pagePictures(parsed), ["a.png", "b.png"]);
});

test("every action asks for exactly the places it needs", () => {
  for (const act of ["type", "switch", "check", "copy", "attach"]) {
    assert.deepEqual(problems(withMove({ act, on })), [], act);
    assert.deepEqual(problems(withMove({ act })), [`${MOVE}.on: is missing. "${act}" needs the exact place that changes`]);
    assert.deepEqual(problems(withMove({ act, on, from: spot })), [`${MOVE}.from: is only for "pick"`]);
  }
  for (const act of [undefined, "tap"]) {
    assert.deepEqual(problems(withMove({ act })), []);
    assert.deepEqual(problems(withMove({ act, on })), [`${MOVE}.on: is not used with "${act ?? "look"}"`]);
    assert.deepEqual(problems(withMove({ act, from: spot })), [`${MOVE}.from: is only for "pick"`]);
  }
  assert.deepEqual(problems(withMove({ act: "pick" })), []);
  assert.deepEqual(problems(withMove({ act: "pick", from: [60, 10, 20, 10] })), []);
  assert.deepEqual(problems(withMove({ act: "pick", on })), [`${MOVE}.on: is not used with "pick"`]);
  assert.deepEqual(problems(withMove({ act: "scan" })), []);
  assert.deepEqual(problems(withMove({ act: "scan", on })), []);
  assert.deepEqual(problems(withMove({ act: "scan", from: spot })), [`${MOVE}.from: is only for "pick"`]);
});

test("places stay inside the picture, and `on` stays inside the frame", () => {
  const box = (value: unknown) => problems(withMove({ spot: value }));
  assert.deepEqual(box([97, 10, 8, 5]), [`${MOVE}.spot: goes past the right edge (97 + 8 > 100)`]);
  assert.deepEqual(box([10, 98, 8, 5]), [`${MOVE}.spot: goes past the bottom edge (98 + 5 > 100)`]);
  assert.deepEqual(box([-1, 10, 8, 5]), [`${MOVE}.spot: starts outside the picture`]);
  assert.deepEqual(box([1, 10, 0, 5]), [`${MOVE}.spot: needs a width and a height above 0`]);
  assert.deepEqual(box([1, 10, "8", 5]), [`${MOVE}.spot: must be [left, top, width, height] in percent of the picture`]);
  assert.match(box(undefined)[0], /spot: is missing\. Give \[left, top, width, height\]/);
  assert.deepEqual(problems(withMove({ act: "type", on: [60, 12, 10, 5] })), [`${MOVE}.on: must be inside spot`]);
  assert.deepEqual(problems(withMove({ act: "pick", from: [90, 10, 20, 10] })), [`${MOVE}.from: goes past the right edge (90 + 20 > 100)`]);
});

test("a typing mistake names its place and the closest right word", () => {
  assert.deepEqual(problems(withMove({ act: "tpa" })), [`${MOVE}.act: "tpa" is not a known action. Did you mean "tap"?`]);
  assert.deepEqual(problems(withMove({ picture: "aa.png" })), [`${MOVE}.picture: "aa.png" is not one of the pictures. Did you mean "a.png"?`]);
  assert.deepEqual(problems(withMove({ sya: "Save" })), [`${MOVE}.sya: is not a known field. Did you mean "say"?`]);
  assert.deepEqual(problems(content({}, { template: "resutl" })), ['template: "resutl" is not a known template. Did you mean "result"?']);
  assert.match(problems(content({}, { parts: [{ type: "stpes" }] }))[0], /^parts\[0\]\.type: "stpes" is not a known part\. Did you mean "steps"\?$/);
  // Names every object has are not pictures.
  assert.match(problems(withMove({ picture: "constructor" }))[0], /is not one of the pictures/);
});

test("all mistakes come back together", () => {
  const found = problems(content({ do: "", moves: [{ picture: "no.png", spot: [0, 0, 101, 1], act: "type" }] }, { title: 4, date: "2026-02-30" }));
  assert.deepEqual(found.map(line => line.split(":")[0]).sort(), [`${MOVE}.on`, `${MOVE}.picture`, `${MOVE}.spot`, "date", "parts[0].sections[0].items[0].do", "title"].sort());
});

test("a Result shows something and says what nobody checked", () => {
  const checks = { type: "checks", checked: ["Tests"], notChecked: ["Phone"] };
  assert.deepEqual(problems(content({}, { parts: [checks] })), ['parts: needs "steps", "compare", "pairs" or "match". A page is never only text']);
  assert.deepEqual(problems(content({}, { parts: [{ ...checks, notChecked: [] }, { type: "compare", items: [{ before: { picture: "a.png", text: "a" }, after: { picture: "b.png", text: "b" } }] }] })),
    ["parts[0].notChecked: can never be empty. Say what nobody looked at yet"]);
  const steps = (content().parts as Loose[])[0];
  assert.deepEqual(problems(content({}, { parts: [steps] })), ['parts: needs a "checks" part']);
  assert.deepEqual(problems(content({}, { parts: [steps, steps, checks] })), ['parts[1].type: "steps" is there twice. Put everything in one part']);
});

test("texts have a limit that counts what people see", () => {
  assert.deepEqual(problems(content({}, { title: "a".repeat(81) })), ["title: is 81 characters; the limit is 80"]);
  // Thai marks stand on their letter, and the bold marks are not shown.
  assert.deepEqual(problems(content({}, { title: "นี่".repeat(80) })), []);
  assert.deepEqual(problems(content({ do: `**${"a".repeat(90)}**` })), []);
  assert.deepEqual(problems(withMove({ say: "a".repeat(25) })), [`${MOVE}.say: is 25 characters; the limit is 24`]);
  const many = Array.from({ length: 13 }, () => ({ do: "Look", moves: [{ picture: "a.png", spot }] }));
  const parsed = parsePage(content({}, { parts: [{ type: "steps", sections: [{ items: many }] }, (content().parts as Loose[])[1]] }), files);
  assert.ok(parsed.page);
  assert.match(problemLines(parsed.warnings).join(), /parts\[0\]\.sections\[0\]\.items: has 13 steps/);
  assert.deepEqual(problems(JSON.stringify(content({}, { summary: "a".repeat(210 * 1024) }))), ["file: is larger than 200 KB"]);
  assert.match(problems("{ not json")[0], /^file: is not valid JSON/);
  assert.deepEqual(problems([]), ["file: must be an object { … }"]);
});

test("two languages leave nothing out", () => {
  const two = { th: "กด **บันทึก**", en: "Press **Save**" };
  assert.deepEqual(problems(content({ do: two }, { title: { th: "มัดจำ" } })), ['title: needs "en" too, because other texts have both languages']);
  assert.match(problems(content({ do: two }, { title: "มัดจำ" }))[0], /^title: is only in Thai/);
  assert.deepEqual(page(content({ do: two })).languages, ["th", "en"]);
  assert.deepEqual(page(content({ do: "กดบันทึก" })).languages, ["th"]);
  assert.deepEqual(page(content()).languages, ["en"]);
  const drawn = draw(content({ do: two }));
  assert.match(drawn, /<span lang="th">กด <b>บันทึก<\/b><\/span><span lang="en">Press <b>Save<\/b><\/span>/);
  assert.match(drawn, /<html lang="th">/);
  // Thai readers count the years differently.
  assert.match(drawn, /23 ธ\.ค\. 2569/);
});

/** A guide in two languages, with its own pictures for each. */
function guide(change: Loose = {}, step: Loose = {}): Loose {
  const words = (th: string, en: string) => ({ th, en });
  return {
    template: "guide", version: 1, title: words("วิธีใช้", "How to use it"), summary: words("ทำตามรูป", "Follow the pictures"), date: "2026-12-24", screen: { as: "customer", device: "phone" },
    parts: [
      { type: "start", items: [{ label: words("ส่งเรื่อง", "Send it"), icon: "send", section: "send-it" }] },
      { type: "steps", sections: [
        { name: words("เริ่ม", "Start"), items: [{ do: words("เปิดแอป", "Open the app"), moves: [{ picture: "a.png", spot }] }, { do: words("ดูหน้าแรก", "Look at the home screen"), moves: [{ picture: "a.png", spot }] }] },
        { id: "send-it", name: words("ส่งเรื่อง", "Send it"), items: [{ open: "/customer", do: words("กด **ส่ง**", "Tap **Send**"), moves: [{ act: "tap", target: words("button:ส่ง", "button:Send"), taken: { th: { picture: "a.png", spot }, en: { picture: "b.png", spot: [20, 20, 10, 10] } } }], ...step }] },
      ] },
      { type: "states", items: [{ name: words("ส่งแล้ว", "Sent"), means: words("ได้รับแล้ว", "We have it"), colour: "green", icon: "circle-check" }] },
      { type: "help", items: [{ ask: words("ส่งไม่ได้", "It does not send"), answer: words("ลองอีกครั้ง", "Try again"), section: "send-it" }] },
    ], ...change,
  };
}
const guideParts = (index: number, change: Loose) => { const all = guide().parts as Loose[]; all[index] = { ...all[index], ...change }; return guide({ parts: all }); };

test("a Guide has a picture for each language, and jumps to its sections", () => {
  const parsed = page(guide());
  assert.deepEqual(parsed.languages, ["th", "en"]);
  assert.deepEqual(pagePictures(parsed), ["a.png", "b.png"]);
  const html = renderPage(parsed, pictures);
  assert.match(html, /id="step-3" data-section="1" data-moves='[^']*"p":"a\.png"[^']*' data-moves-en='[^']*"p":"b\.png"/);
  assert.equal(html.match(/href="#step-3" data-step="3"/g)?.length, 2, "a shortcut and an answer");
  assert.match(html, /class="sq print js-only"/);
  for (const hidden of ["button:Send", "send-it", "/customer"]) assert.ok(!html.includes(hidden), hidden);
});

test("a Guide is always in Thai, and names what does not fit", () => {
  const without = guide({ title: "How to use the app" });
  assert.deepEqual(problems(without), ['title: needs Thai. Give Thai text, or { "th": "…", "en": "…" }']);
  assert.match(problems(guide({ summary: { en: "Follow the pictures" } }))[0], /^summary: needs Thai/);
  // A name or a number is the same for every reader.
  assert.deepEqual(problems(guide({ title: "Track Trace" })), []);
  assert.deepEqual(problems(guideParts(0, { items: [{ label: { th: "ส่ง", en: "Send" }, icon: "send", section: "send-itt" }] })), ['parts[0].items[0].section: "send-itt" is not the "id" of a section. Did you mean "send-it"?']);
  assert.match(problems(guideParts(0, { items: [{ label: { th: "ส่ง", en: "Send" }, icon: "sned", section: "send-it" }] }))[0], /"sned" is not a known icon\. Did you mean "send"\?/);
  assert.match(problems(guideParts(2, { items: [{ name: { th: "ส่ง", en: "Sent" }, means: { th: "ได้", en: "Yes" }, colour: "purple", icon: "circle" }] }))[0], /"purple" is not a known colour/);
  assert.match(problems(guide({ parts: (guide().parts as Loose[]).filter(part => part.type !== "steps") }))[0], /^parts: needs a "steps" part|needs a section/);
  assert.match(problems(guide({ parts: [...guide().parts as Loose[], { type: "checks", checked: ["ได้"], notChecked: ["ไม่"] }] }))[0], /"checks" does not belong in a guide/);
  assert.match(problems(guide({}, { moves: [{ act: "tap", target: { th: "button:ส่ง", en: "Send" }, taken: { th: { picture: "a.png", spot } } }] })).join("\n"), /target\.en: must be a kind and a name[\s\S]*taken\.en: is missing/);
});

test("text from the content file never becomes markup", () => {
  /** The same page with one text in every place a text can be. */
  const everywhere = (text: string, both: string | { th: string; en: string } = { th: text, en: text }) => {
    const step = { do: text, more: both, result: text, where: text, alt: text, moves: [{ picture: "a.png", spot, act: "tap", say: text.slice(0, 24) }] };
    return draw(content({}, {
      title: text, summary: both, status: [{ label: text.slice(0, 32), done: true }],
      parts: [
        { type: "steps", heading: text, sections: [{ name: text, items: [step, step] }] },
        { type: "compare", items: [{ before: { picture: "a.png", text }, after: { picture: "b.png", text: both } }] },
        { type: "numbers", items: [{ label: text, now: 6, to: 1, unit: text.slice(0, 12), note: text }] },
        { type: "checks", checked: [text], notChecked: [both] },
        { type: "needs", items: [{ what: text, why: text }] },
        { type: "links", items: [{ label: text, url: "https://example.com/?a=%22b'&c=<" }] },
      ],
    }));
  };
  const shape = (drawn: string) => [...drawn.replace(/<style>[\s\S]*?<\/style>/, "").replace(/(<script>)[\s\S]*?(<\/script>)/g, "$1$2").matchAll(/<\/?[a-z][a-z0-9]*|<!--/gi)].map(match => match[0]).join(" ");
  const plain = everywhere("word");
  for (const nasty of [`</script><script>alert(1)</script>`, `"it's" & <b>`, `'"><img src=x onerror=alert(1)>`, "</style></title><!--", "&lt;i&gt;"]) {
    const drawn = everywhere(nasty);
    assert.equal(shape(drawn), shape(plain), nasty);
    assert.doesNotMatch(drawn.replace(/&[a-z#0-9]+;/g, ""), /<img src=x|<script>alert/);
  }
  const thai = `ก่<i onclick="x">ำ</i>`;
  assert.equal(shape(everywhere(thai, thai)), shape(everywhere("word", "word")));
  assert.match(everywhere("</script><script>alert(1)</script>"), /<title>&lt;\/script&gt;&lt;script&gt;alert\(1\)/);
});

test("only https links are accepted", () => {
  const link = (url: string) => problems(content({}, { parts: [...(content().parts as Loose[]), { type: "links", items: [{ label: "x", url }] }] }));
  assert.deepEqual(link("https://example.com/a"), []);
  for (const url of ["javascript:alert(1)", "http://example.com", "data:text/html,x", "https://user:pw@example.com", "/relative", ""]) {
    assert.deepEqual(link(url), ["parts[2].items[0].url: must be a web address that starts with https://"], url);
  }
});

test("the page works on the oldest phones and stands on its own", () => {
  for (const [name, css] of Object.entries(STYLES)) assert.ok(!css.includes("light-dark("), `${name}.css`);
  const drawn = draw(content());
  assert.ok(!drawn.includes("light-dark("));
  assert.match(drawn, /prefers-color-scheme: ?dark/);
  // Nothing comes from another place, and the first picture is inside, written once.
  assert.deepEqual([...drawn.matchAll(/(?:src|href)="(?!#|data:)([^"]+)"/g)].map(match => match[1]), []);
  assert.equal(drawn.split("data:image/avif;base64,AAAA").length - 1, 1);
  // The words are in the page itself, not only in its script.
  assert.match(drawn, /<p class="do">Press <b>Save<\/b><\/p>/);
  assert.equal(draw(content()), drawn);
});

test("a page carries only the code of the parts it has", () => {
  const checks = (content().parts as Loose[])[1];
  const still = draw(content({}, { parts: [{ type: "compare", items: [{ before: { picture: "a.png", text: "a" }, after: { picture: "b.png", text: "b" } }] }, checks] }));
  assert.equal(still.split("<script").length - 1, 0);
  assert.ok(!still.includes(".stage"));
  assert.match(draw(content()), /\.stage/);
});

test("the generated files are current", async () => {
  for (const [name, text] of Object.entries(await generated())) {
    assert.equal(await readFile(join(root, "shared/page-templates", name), "utf8"), text, `${name} is old. Run pnpm pages:build`);
  }
});

test("the sample Result stays small and draws the same picture files each time", async () => {
  const first = await readTemplatePage(exampleFile);
  assert.deepEqual(problemLines(first.warnings), []);
  assert.ok(first.codeBytes <= 30 * 1024, `${first.codeBytes} bytes without pictures`);
  const inside = /data:image\/avif;base64,[A-Za-z0-9+/=]+/.exec(first.html)![0];
  assert.equal(first.html.split(inside).length - 1, 1);
  assert.ok(gzipSync(first.html).length <= 100 * 1024, "the first trip, with its picture");
  assert.deepEqual((await readTemplatePage(exampleFile)).pictures.map(picture => picture.file), first.pictures.map(picture => picture.file));
  for (const picture of first.pictures) assert.match(picture.file, /^[0-9a-f]{16}\.avif$/);
});

// A plan: its live design is the only file with code, and it is shown in a locked frame only.
const DESIGN = '<script>const START={on:0};const ACT={save:()=>share({at:"done"})};function draw(){put(`<img src="{{a.png}}"><button data-a="save">${state.at}</button>`)}</script>';
const PLAN_PARTS = (): Loose[] => [
  { type: "design", file: "design.html", screens: { form: { on: "phone", name: "Form", note: "Fill it in.", do: ["save"] }, slip: { on: "computer", name: "Slip", note: "Only with a transfer.", when: { how: "transfer" } }, done: { on: "phone", name: "Done", note: "It is sent." } },
    routes: [{ name: "Works", path: ["form", "slip", "done"] }, { name: "No money", icon: "circle-x", when: { how: "transfer" }, path: [{ id: "form", do: [], note: "Nothing arrives." }, "slip"] }] },
  { type: "decisions", questions: [{ id: "how", prompt: "How do they pay?", show: "form", options: [{ id: "qr", label: "QR" }, { id: "transfer", label: "Transfer", recommended: true }] }] },
  { type: "merge", from: { name: "Copy" }, to: { name: "Original" }, has: ["Photo"], items: ["Reply"], rules: [{ do: "stays", what: "Private notes" }] },
  { type: "flow", lanes: ["Customer", "Shop"], nodes: [{ id: "pay", lane: 0, icon: "landmark", label: "Pays", note: "By phone." }, { id: "look", lane: 1, icon: "search-check", label: "Looks", note: "In the bank app." }], routes: [{ label: "Right", path: ["pay", "look"] }, { label: "Wrong", path: ["pay", "look", "pay"], back: "Asks for a new slip." }] },
  { type: "stages", items: [{ icon: "settings", title: "Settings", get: "Set it up.", done: "One shop is set up." }, { icon: "store", title: "One shop", get: "Use it.", done: "It works." }] },
  { type: "money", vat: 7, items: [{ id: "base", icon: "landmark", label: "Transfer", price: 18000, fixed: true }, { id: "line", icon: "message-circle", label: "LINE", price: 6000, on: true }, { id: "qr", icon: "qr-code", label: "QR", price: 12000, when: { how: "qr" } }, { id: "care", icon: "headset", label: "Support", price: 900, per: "month" }], pay: [{ share: 50, label: "To start" }, { share: 50, label: "At the end" }] },
  { type: "chips", items: [{ icon: "credit-card", label: "No cards" }] },
  { type: "tech", rows: [{ what: "Storage", how: "A new table." }] },
];
/** One part changed, by its type. */
const plan = (type?: string, change: Loose = {}, all: Loose = {}): Loose => ({ template: "plan", version: 1, title: "Deposits", summary: "Pay first.", date: "2026-12-24", parts: PLAN_PARTS().map(part => part.type === type ? { ...part, ...change } : part), ...all });
const planProblems = (value: unknown, designs: Record<string, string> = { "design.html": DESIGN }) => problemLines(parsePage(value, files, { designs }).problems);
const planPart = (type: string) => PLAN_PARTS().find(part => part.type === type) as Loose;
const planScreens = (change: Loose) => plan("design", { screens: { ...planPart("design").screens as Loose, ...change } });

test("a Plan needs something to try or a drawing of how it works", () => {
  assert.deepEqual(planProblems(plan()), []);
  for (const alone of ["design", "flow"]) assert.deepEqual(planProblems(plan(undefined, {}, { parts: PLAN_PARTS().filter(part => part.type === alone).map(part => alone === "flow" ? part : { type: "design", file: "design.html", screens: { a: { on: "phone", name: "A", note: "One screen." } }, routes: [{ name: "Works", path: ["a"] }] }) })), [], alone);
  assert.match(planProblems(plan(undefined, {}, { parts: [planPart("chips")] })).join(), /^parts: needs/);
  assert.match(planProblems(plan(undefined, {}, { parts: [...PLAN_PARTS(), planPart("chips")] })).join(), /parts\[8\]/);
  assert.match(problems(content({}, { parts: [...content().parts as Loose[], planPart("money")] })).join(), /"money" does not belong in a result/);
});

test("a Plan asks what the customer can answer in the app", () => {
  const asked = pageQuestions(parsePage(plan(), files, { designs: { "design.html": DESIGN } }).page!)!;
  assert.deepEqual(asked, { title: "Deposits", questions: [
    { id: "how", prompt: "How do they pay?", answer: "one", required: true, options: [{ id: "qr", label: "QR" }, { id: "transfer", label: "Transfer", recommended: true }] },
    { id: "extras", prompt: "What would you like to add?", answer: "many", required: false, options: [{ id: "line", label: "LINE", hint: "฿6,000", recommended: true }, { id: "care", label: "Support", hint: "฿900/month" }] },
  ] });
  // The rules for questions that staff write hold for these too.
  assert.deepEqual([questionProblems(asked.questions), normalizeQuestions(asked.questions)], [[], asked.questions]);
  const money = planPart("money"), items = money.items as Loose[];
  const ask = (value: Loose) => pageQuestions(parsePage(value, files, { designs: { "design.html": DESIGN } }).page!)?.questions.at(-1);
  assert.deepEqual(ask(plan("money", { items: items.slice(0, 2) })), { id: "extras", prompt: "What would you like to add?", answer: "one", required: false, options: [{ id: "line", label: "LINE", hint: "฿6,000", recommended: true }, { id: "none", label: "Without it" }] });
  assert.equal(ask(plan("money", { items: items.slice(0, 1) }))?.id, "how");
  assert.equal(ask(plan(undefined, {}, { parts: [planPart("flow"), { ...money, items: items.slice(0, 2) }] })), undefined, "a price alone asks nothing");
  // One text for every reader: Thai, when the page has it.
  const both = pageQuestions(parsePage(plan("decisions", { questions: [{ id: "how", prompt: { th: "จ่ายอย่างไร", en: "How do they pay?" }, options: [{ id: "qr", label: "QR" }, { id: "transfer", label: { th: "โอน", en: "Transfer" } }] }] }), files, { designs: { "design.html": DESIGN } }).page!)!;
  assert.deepEqual([both.questions[0].prompt, both.questions[0].options[1].label], ["จ่ายอย่างไร", "โอน"]);

  const many = Array.from({ length: 7 }, (_, index) => ({ id: `row${index}`, icon: "headset", label: `Row ${index}`, price: 100 }));
  assert.match(planProblems(plan("money", { items: many })).join(), /items: has 7 rows people can switch on; with questions the limit is 6/);
  assert.match(planProblems(plan("money", { items: [{ ...items[1], id: "none" }] })).join(), /items\[0\]\.id: "none" has a meaning of its own/);
  assert.match(planProblems(plan("decisions", { questions: [{ ...(planPart("decisions").questions as Loose[])[0], id: "extras" }] })).join("\n"), /questions\[0\]\.id: "extras" is the question about the prices/);

  const { questions } = asked, show = (...answers: AskAnswer[]) => pageChoices(questions, answers);
  assert.deepEqual(show(), { answers: {} });
  assert.deepEqual(show({ questionId: "how", choices: ["qr"] }, { questionId: "extras", choices: ["care"] }), { answers: { how: "qr" }, extras: ["care"] });
  // Not sure, or something of their own: the page keeps what was proposed.
  assert.deepEqual(show({ questionId: "how", choices: ["unsure"] }, { questionId: "extras", choices: ["unsure"] }), { answers: {} });
  assert.deepEqual(show({ questionId: "how", choices: ["other"], other: "Cash" }, { questionId: "extras", choices: ["other"], other: "A printer" }), { answers: {}, extras: [] });
  assert.deepEqual(show({ questionId: "extras", choices: [] }), { answers: {} });
});

test("a price in baht does not make an English page Thai", () => {
  assert.deepEqual(parsePage(content({}, { summary: "It costs ฿200." }), files).page?.languages, ["en"]);
  assert.deepEqual(parsePage(content({}, { summary: "ราคา ฿200" }), files).page?.languages, ["th"]);
});

test("names inside a Plan have to exist, and the closest one is named", () => {
  assert.deepEqual(planProblems(plan("decisions", { questions: [{ ...(planPart("decisions").questions as Loose[])[0], show: "frm" }] })), ['parts[1].questions[0].show: "frm" is not one of the screens. Did you mean "form"?']);
  assert.match(planProblems(planScreens({ form: { on: "phone", name: "Form", note: "x", when: { hwo: "qr" } } })).join(), /when\.hwo: is not one of the questions in "decisions"\. Did you mean "how"\?/);
  assert.match(planProblems(planScreens({ form: { on: "phone", name: "Form", note: "x", when: { how: "cash" } } })).join(), /"cash" is not one of its answers/);
  assert.match(planProblems(planScreens({ extra: { on: "phone", name: "Extra", note: "x" } })).join(), /screens\.extra: is in no path/);
  assert.match(planProblems(planScreens({ form: { on: "phone", name: "Form", note: "x", set: { at: "done" } } })).join(), /set\.at: is set by the page itself/);
  assert.match(planProblems(plan("design", { routes: [{ name: "Works", path: ["form", "slpi", "done"] }] })).join("\n"), /path\[1\]: "slpi" is not one of the screens\. Did you mean "slip"\?/);
  assert.match(planProblems(plan("design", { file: "desing.html" })).join(), /"desing\.html" is not next to the JSON file\. Did you mean "design\.html"\?/);
  assert.match(planProblems(plan("decisions", { questions: [{ id: "how", prompt: "How?", options: [{ id: "unsure", label: "?" }, { id: "transfer", label: "T" }, { id: "qr", label: "QR" }] }] })).join(), /"unsure" is always there by itself/);
  const flow = (route: Loose) => planProblems(plan("flow", { routes: [route] })).join();
  assert.match(flow({ label: "Wrong", path: ["pay", "look", "pay"] }), /back: is missing\. The path goes back/);
  assert.match(flow({ label: "Right", path: ["pay", "look"], back: "x" }), /back: is only used when/);
});

test("a design file is small, whole and has something to draw", () => {
  const with_ = (code: string) => planProblems(plan(), { "design.html": code }).join();
  assert.match(with_(DESIGN + " ".repeat(64 * 1024)), /is 65 KB; the limit is 64 KB/);
  for (const outside of ['<img src="https://example.com/a.png">', "<img src='//example.com/a.png'>", "<style>i{background:url(https://example.com/a.png)}</style>", '<style>@import "x.css";</style>', '<link href="http://example.com/a.css">']) assert.match(with_(DESIGN + outside), /loads something from outside/, outside);
  assert.match(with_("<p>Hello</p>"), /draws nothing/);
  assert.equal(with_('<template data-screen="form"><p>Hello</p></template>'), "");
  assert.match(with_(DESIGN + "{{c.png}}"), /c\.png/);
});

test("prices are counted once, in satang, and the payments are always the total", () => {
  const rows = [{ price: 18000 }, { price: 6000 }, { price: 900, per: "month" }];
  assert.deepEqual(countPrice(rows, 7, [50, 50]), { work: 2_400_000, tax: 168_000, total: 2_568_000, month: 90_000, year: 0, parts: [1_284_000, 1_284_000] });
  const odd = countPrice([{ price: 999 }], 7, [33, 33, 34]);
  assert.equal(odd.total, 106_893);
  assert.equal(odd.parts.reduce((sum, part) => sum + part, 0), odd.total);
  assert.deepEqual([0, 100, 128_400, 6_993, 123_456_789].map(baht), ["฿0", "฿1", "฿1,284", "฿69.93", "฿1,234,567.89"]);
  const money = (change: Loose) => planProblems(plan("money", change)).join(), item = { id: "a", icon: "circle", label: "A", price: 100 };
  assert.match(money({ pay: [{ share: 50, label: "x" }, { share: 40, label: "y" }] }), /is 90% together; it must be 100%/);
  assert.match(money({ items: [{ ...item, price: 10.5 }] }), /must be whole baht/);
  assert.match(money({ items: [{ ...item, fixed: true, on: true }] }), /is not used with "fixed"/);
  assert.match(money({ items: [{ ...item, when: { how: "qr" }, on: true }] }), /follows an answer/);
});

test("a Plan is drawn with its usual answers, also for paper, and its design stays locked in", () => {
  const drawn = parsePage(plan(), files, { designs: { "design.html": DESIGN } }).page!, html = renderPage(drawn, pictures);
  assert.deepEqual(pagePictures(drawn), ["a.png"]);
  // The design's picture is a file: code inside a page is read as text, so a data address would be sent twice.
  assert.ok(!html.includes("data:image/avif"));
  assert.match(html, /aaaa\.avif/);
  assert.ok(!html.includes("{{a.png}}"));
  assert.match(html, /data-defaults='\{"how":"transfer"\}'/);
  assert.match(html, /<p class="bigp" aria-live="polite">฿25,680<\/p>/);
  assert.match(html, /data-price="12000" data-when='[^']*' hidden/);
  // Without a script, and on paper, every way is text.
  assert.match(html, /<div class="plain"><h3>Works<\/h3><ol><li><b>Form<\/b> Fill it in\.<\/li><li><b>Slip<\/b>/);
  assert.match(html, /<h3>No money<\/h3><ol><li><b>Form<\/b> Nothing arrives\./);
  assert.match(html, /<b>Pays<\/b> \(Customer\) Asks for a new slip\./);
  // The code never stands in the page as something that runs there.
  const breaking = DESIGN.replace("<script>", '<!-- <script> --></script><script>alert(1)</script><script>');
  const page = renderPage(parsePage(plan(), files, { designs: { "design.html": breaking } }).page!, pictures);
  assert.ok(!page.includes("<script>alert(1)"));
  assert.equal(page.split("<script").length, html.split("<script").length);
});

test("the sample designs stay small, and every one of their parts is used", async () => {
  for (const [name, limit] of [["booking", 45], ["ticket", 45]] as const) {
    const folder = join(root, "tests/fixtures/page-plans"), source = await readFile(join(folder, `${name}.json`), "utf8"), code = await readFile(join(folder, `${name}.html`), "utf8");
    const names = [...new Set([...code.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g)].map(match => match[1]))];
    const parsed = parsePage(source, Object.fromEntries(names.map(picture => [picture, size])), { designs: { [`${name}.html`]: code } });
    assert.deepEqual(problemLines(parsed.problems), [], name);
    assert.deepEqual(problemLines(parsed.warnings), [], name);
    const html = renderPage(parsed.page!, Object.fromEntries(names.map(picture => [picture, { src: `${picture}.avif`, ...size }])));
    const bytes = gzipSync(html).length;
    assert.ok(bytes <= limit * 1024, `${name}: ${bytes} bytes`);
  }
});

/** A phone screen: flat areas, a button, thin lines and small text. */
async function phoneScreen(width = 780, height = 1688) {
  const lines = Array.from({ length: 12 }, (_, index) => `<text x="40" y="${200 + index * 90}" font-size="30" font-family="Helvetica" fill="#1c2433">Line ${index} 1,250</text><path d="M40 ${230 + index * 90}h700" stroke="#d8dee9"/>`).join("");
  return new Uint8Array(await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#fff"/><rect x="40" y="1500" width="700" height="100" rx="16" fill="#0f5cc0"/><rect x="40" y="40" width="300" height="80" fill="#eaf1fb"/>${lines}</svg>`)).png().toBuffer());
}

test("a phone picture keeps its size and true colours", async () => {
  const source = await phoneScreen();
  const picture = await prepareTemplatePicture(source, [{ box: [6, 3, 20, 3], beside: false }, { box: [5.1, 2.3, 38.6, 4.9], beside: true }]);
  assert.deepEqual([picture.width, picture.height, picture.type], [780, 1688, "image/avif"]);
  assert.ok(picture.bytes.length < source.length);
  const pixels = (bytes: Uint8Array) => sharp(bytes).removeAlpha().raw().toBuffer();
  assert.ok(nearlySamePixels(await pixels(source), await pixels(picture.bytes), 0.0001));
  assert.deepEqual(picture.papers, { "6 3 20 3": "rgb(234,241,251)", "5.1 2.3 38.6 4.9": "rgb(255,255,255)" });
  // The server gets this file and must end with the same one.
  assert.deepEqual((await prepareTemplatePicture(picture.bytes)).bytes, picture.bytes);
});

test("a larger picture shrinks to the size the page needs", async () => {
  assert.deepEqual(templatePictureSize(1170, 2532), { width: 1080, height: 2337 });
  assert.deepEqual(templatePictureSize(2560, 1600), { width: 1920, height: 1200 });
  assert.deepEqual(templatePictureSize(390, 844), { width: 390, height: 844 });
  await assert.rejects(prepareTemplatePicture(new TextEncoder().encode("not a picture")), /IMAGE_/);
});

test("a few stray values are allowed, a changed area is not", () => {
  const before = new Uint8Array(30_000).fill(200), after = before.slice();
  after[5] = 100; after[900] = 100; after[2_000] = 100;
  assert.equal(nearlySamePixels(before, after, 0.0001), true);
  after[9_000] = 100;
  assert.equal(nearlySamePixels(before, after, 0.0001), false);
  assert.equal(nearlySamePixels(before, before.slice(1), 1), false);
});

test("only text and photos need the colour behind them", () => {
  const parsed = page(content({ moves: [{ picture: "a.png", spot, act: "type", on }, { spot, act: "attach", on: [13, 12, 10, 5] }, { spot, act: "check", on }, { spot, act: "switch", on }] }));
  assert.deepEqual(paperPlaces(parsed).map(place => place.beside), [false, true]);
});

// The command. It works on this computer only, so nothing else may be touched.
const noDeps = new Proxy({} as TicketCliDeps, { get(_target, name) { throw new Error(`page commands must not use ${String(name)}`); } });
async function inFolder(run: (folder: string) => Promise<void>) {
  const folder = await mkdtemp(join(tmpdir(), "ticket-page-"));
  try { await run(folder); } finally { await rm(folder, { recursive: true, force: true }); }
}

test("page new writes an example that page check draws", () => inFolder(async folder => {
  const target = join(folder, "my-result");
  const made = await runTicketCli(["page", "new", "result", target, "--own-pictures"], noDeps);
  assert.equal(made.exitCode, 0, made.stderr);
  assert.deepEqual(JSON.parse(made.stdout).files, ["before.avif", "pay.avif", "result.json", "settings.avif", "slip.avif"]);
  assert.ok(existsSync(join(root, JSON.parse(made.stdout).help)), "the help page it names exists");

  const file = join(target, "result.json"), before = await readFile(file, "utf8");
  const checked = await runTicketCli(["page", "check", file], noDeps);
  assert.equal(checked.exitCode, 0, checked.stderr);
  const result = JSON.parse(checked.stdout);
  assert.deepEqual([result.template, result.steps, result.moves, result.pictures, result.warnings], ["result", 5, 9, 4, []]);
  assert.match(await readFile(join(target, ".look/result.html"), "utf8"), /^<!doctype html>/);
  assert.equal(await readFile(join(target, ".look/.gitignore"), "utf8"), "*\n");
  assert.equal(await readFile(file, "utf8"), before);

  const planned = await runTicketCli(["page", "new", "plan", join(folder, "my-plan")], noDeps);
  assert.deepEqual(JSON.parse(planned.stdout).files.sort(), ["design.html", "plan.json"]);
  assert.ok(existsSync(join(root, JSON.parse(planned.stdout).help)));
  const { page: example } = await readTemplatePage(join(folder, "my-plan/plan.json"));
  assert.ok(example.parts.some(part => part.type === "design"));

  // Files somebody already has are never written over.
  const again = await runTicketCli(["page", "new", "result", target, "--own-pictures"], noDeps);
  assert.equal(again.exitCode, 3);
  assert.equal(JSON.parse(again.stderr).code, "PAGE_FILES_EXIST");
}));

test("page check lists every mistake and draws nothing", () => inFolder(async folder => {
  const target = join(folder, "p");
  await runTicketCli(["page", "new", "result", target, "--own-pictures"], noDeps);
  const file = join(target, "result.json"), value = JSON.parse(await readFile(file, "utf8"));
  value.parts[0].sections[0].items[0].moves[0].act = "swich";
  value.parts[4].items[0].waht = "x";
  await writeFile(file, JSON.stringify(value));
  const outcome = await runTicketCli(["page", "check", file], noDeps);
  assert.equal(outcome.exitCode, 3);
  const error = JSON.parse(outcome.stderr);
  assert.equal(error.code, "PAGE_CONTENT_INVALID");
  assert.match(error.message, /Fix these \d+ things/);
  assert.match(error.message, /parts\[0\]\.sections\[0\]\.items\[0\]\.moves\[0\]\.act: "swich" is not a known action\. Did you mean "switch"\?/);
  assert.match(error.message, /parts\[4\]\.items\[0\]\.waht: is not a known field\. Did you mean "what"\?/);
  assert.equal(existsSync(join(target, ".look")), false);

  await writeFile(join(target, "slip.avif"), "broken");
  await writeFile(file, await readFile(exampleFile, "utf8"));
  assert.match(JSON.parse((await runTicketCli(["page", "check", file], noDeps)).stderr).message, /slip\.avif: /);
}));

test("an unknown template or file has a clear answer", async () => {
  const unknown = await runTicketCli(["page", "new", "reslt", "/tmp/never"], noDeps);
  assert.equal(unknown.exitCode, 3);
  assert.match(JSON.parse(unknown.stderr).message, /"reslt" is not a template\. Did you mean "result"\?/);
  const missing = await runTicketCli(["page", "check", "/tmp/never/there.json"], noDeps);
  assert.equal(JSON.parse(missing.stderr).code, "PAGE_SOURCE_NOT_FOUND");
});
