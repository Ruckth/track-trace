// The command that takes pictures for a page: it finds a thing by its name, does
// what a person does and measures the place. A small page with fixed positions
// proves the numbers; the component gallery proves it on real controls.
import assert from "node:assert/strict";
import { existsSync, statSync } from "node:fs";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test as nodeTest } from "node:test";
import { capture } from "../../scripts/browser-evidence";
import sharp from "sharp";
import type { PageStage } from "../../scripts/pages/stage-file";
import { grabScreen } from "../../scripts/pages/grab";
import { screenNames } from "../../scripts/pages/take";
import { checkPage, readTemplatePage, writePage } from "../../scripts/ticket/page-template";
import type { Box, Move, PageDevice } from "../../shared/page-templates/types";
import { baseURL, copy, type Language } from "./harness";

const test = (name: string, run: () => Promise<void>) => nodeTest(`page tools: ${name}`, () => capture("page-tools", name, run));

const PIXEL = "data:image/svg+xml;utf8," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#357"/></svg>');
/** Every control at a place this file knows: [left, top, width, height] in points. */
const PLACES = {
  save: [20, 80, 120, 44], name: [20, 140, 300, 44], switch: [20, 200, 52, 32], tick: [20, 250, 24, 24], small: [20, 300, 100, 44], large: [130, 300, 100, 44],
  code: [250, 80, 80, 80], account: [20, 360, 200, 24], file: [20, 400, 160, 44], photo: [20, 460, 90, 60], covered: [20, 540, 120, 44], row: [20, 600, 350, 60],
} as const;
const at = (name: keyof typeof PLACES) => { const [left, top, width, height] = PLACES[name]; return `position:absolute;left:${left}px;top:${top}px;width:${width}px;height:${height}px;margin:0;box-sizing:border-box`; };
const fixture = `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><title>Fixture</title><style>body{margin:0;font:16px/24px Arial,sans-serif;height:1400px}button,input{font:inherit}</style>
<h1 style="position:absolute;top:0;left:20px;font-size:20px">Shop settings</h1>
<button style="${at("save")}" onclick="document.title='saved'">Save</button>
<input aria-label="Shop name" placeholder="Name" value="Old" style="${at("name")};padding:0 12px;border:1px solid #888">
<button role="switch" aria-label="Deposits" aria-checked="false" style="${at("switch")};border:0;border-radius:16px;background:#999" onclick="this.ariaChecked='true';this.style.background='#17803d'"></button>
<label style="position:absolute;left:20px;top:250px;height:24px;display:flex;gap:8px"><input type="checkbox" style="width:24px;height:24px;margin:0">Cut and colour</label>
<div role="group" aria-label="Size"><button aria-pressed="true" style="${at("small")}" onclick="pick(this)">Small</button><button aria-pressed="false" style="${at("large")}" onclick="pick(this)">Large</button></div>
<img alt="Payment code" src="${PIXEL}" style="${at("code")}">
<p style="${at("account")}"><span>000-0-00000-0</span></p>
<button style="${at("file")}" onclick="chooser.click()">Choose a photo</button><input type="file" id="chooser" hidden onchange="added(this)">
<button style="${at("covered")}">Hidden thing</button><div style="${at("covered")};background:#ddd">Cover</div>
<div style="${at("row")};background:#eef"><button style="position:static;border:0;background:none" class="wide" onclick="0">Open booking</button><style>.wide::after{content:"";position:absolute;inset:0}</style></div>
<section aria-label="Monday" style="height:20px"><button style="position:absolute;left:20px;top:680px">Edit</button></section><section aria-label="Tuesday" style="height:20px"><button style="position:absolute;left:120px;top:680px">Edit</button></section>
<p style="position:absolute;left:20px;top:720px">Call 081 234 5678</p>
<button aria-label="Open: Rent" style="position:absolute;left:220px;top:720px" onclick="this.remove()">Rent</button><button aria-label="Close" style="position:absolute;left:320px;top:720px;width:32px;height:32px"></button><div style="position:absolute;left:20px;top:760px"><div>Due</div><div>Friday</div></div>
<button style="position:absolute;left:20px;top:820px" onclick="wait.disabled=true;setTimeout(()=>wait.disabled=false,400)">Send</button><button id="wait" style="position:absolute;left:120px;top:820px">Next</button>
<section aria-label="Friday" style="height:20px"><button style="position:absolute;left:20px;top:860px">Copy</button><button style="position:absolute;left:120px;top:860px">Copy</button></section><section aria-label="Saturday" style="height:20px"><button style="position:absolute;left:220px;top:860px">Copy</button></section>
<details style="position:absolute;left:20px;top:900px"><summary>Older bookings (2)</summary><p>March</p></details>
<svg aria-hidden="true" viewBox="0 0 20 20" style="position:fixed;left:350px;top:16px;width:20px;height:20px;z-index:999999999"><path fill="#060" fill-rule="evenodd" d="M0 0h20v20H0zM5 5h10v10H5z"/></svg>
<button style="position:absolute;left:20px;top:1300px;width:120px;height:44px">Far down</button>
<script>const pick=button=>{for(const item of button.parentElement.children)item.ariaPressed=String(item===button)},chooser=document.getElementById("chooser"),added=input=>{const image=new Image;image.alt=input.files[0].name;image.src=URL.createObjectURL(input.files[0]);image.style="${at("photo")}";document.body.append(image)}</script>`;

let server: Promise<{ url: string; server: Server }> | undefined;
const site = () => server ??= (async () => {
  const instance = createServer((_request, response) => { response.setHeader("Content-Type", "text/html; charset=utf-8").end(fixture); });
  await new Promise<void>(resolve => instance.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${(instance.address() as AddressInfo).port}`, server: instance };
})();
after(async () => { if (server) (await server).server.close(); });

async function inFolder(run: (folder: string) => Promise<void>) {
  const folder = await mkdtemp(path.join(tmpdir(), "page-tools-"));
  try { await run(folder); } finally { await rm(folder, { recursive: true, force: true }); }
}
type Draft = Record<string, unknown>;
const content = (moves: Draft[][], { open = "/", device = "phone" as PageDevice, lang = "en" as Language } = {}) => JSON.stringify({
  template: "result", version: 1, title: "Tools", summary: "What the command took.", date: "2026-12-23", screen: { device, lang },
  parts: [{ type: "steps", sections: [{ items: moves.map((list, index) => ({ ...(index ? {} : { open }), do: `Step ${index + 1}`, moves: list })) }] }, { type: "checks", checked: ["Yes"], notChecked: ["No"] }],
});
async function take(folder: string, stage: PageStage, text: string) {
  const file = path.join(folder, "page.json");
  await writeFile(file, text);
  return readTemplatePage(file, { stage });
}
const movesOf = (page: Awaited<ReturnType<typeof readTemplatePage>>["page"]) => page.parts.flatMap(part => part.type === "steps" ? part.sections.flatMap(section => section.items.flatMap(item => item.moves)) : []);
const failure = async (run: Promise<unknown>) => run.then(() => assert.fail("it must stop"), (error: Error & { code?: string }) => error);

const SIZES = { phone: [390, 844], computer: [1280, 800] } as const;
/** At most two points away from where the control really is. */
function near(box: Box | undefined, place: readonly number[], pad: number, device: PageDevice, what: string) {
  const [width, height] = SIZES[device], found = [box![0] * width / 100, box![1] * height / 100, box![2] * width / 100, box![3] * height / 100];
  const wanted = [place[0] - pad, place[1] - pad, place[2] + 2 * pad, place[3] + 2 * pad];
  found.forEach((value, index) => assert.ok(Math.abs(value - wanted[index]) <= 2, `${what}: ${found.map(Math.round).join()} is not ${wanted.join()}`));
}

const EVERY_ACT: Draft[][] = [
  [{ act: "type", target: "field:Shop name", value: "Sample shop" }],
  [{ act: "switch", target: "switch:Deposits" }, { act: "check", target: "check:Cut and colour" }],
  [{ act: "pick", target: "button:Large" }],
  [{ act: "scan", target: "image:Payment code" }, { act: "copy", target: "text:000-0-00000-0" }],
  [{ act: "tap", target: "button:Choose a photo" }, { act: "attach", file: "sample:slip" }],
  [{ act: "tap", target: "button:Open booking" }, { target: "text:Shop settings" }, { act: "tap", target: "button:Save" }],
];

for (const device of ["phone", "computer"] as const) {
  test(`every action is measured on its control (${device})`, () => inFolder(async folder => {
    const stage = { address: (await site()).url };
    const { page, source, html, took, pictures } = await take(folder, stage, content(EVERY_ACT, { device }));
    const moves = movesOf(page), by = (index: number): Move => moves[index];
    assert.equal(took, 11);
    assert.deepEqual(moves.map(move => move.act), ["type", "switch", "check", "pick", "scan", "copy", "tap", "attach", "tap", "look", "tap"]);
    near(by(0).spot, PLACES.name, 5, device, "type");
    // The typed words, not the field: they start after the padding and are much shorter.
    assert.ok(Math.abs(by(0).on![0] * SIZES[device][0] / 100 - 33) <= 2 && by(0).on![2] * SIZES[device][0] / 100 < 110, "only the words");
    near(by(1).on, PLACES.switch, 0, device, "switch");
    near(by(2).on, PLACES.tick, 0, device, "check");
    assert.ok(by(1).was && by(2).was, "the control before the action came along");
    near(by(3).spot, PLACES.large, 5, device, "pick");
    near(by(3).from, PLACES.small, 3, device, "pick from");
    near(by(4).spot, PLACES.code, 5, device, "scan");
    assert.ok(by(5).on![2] * SIZES[device][0] / 100 < 130, "the number, not its line");
    near(by(6).spot, PLACES.file, 5, device, "tap");
    near(by(7).on, PLACES.photo, 0, device, "attach");
    near(by(8).spot, PLACES.row, 5, device, "a button that covers its row");
    near(by(10).spot, PLACES.save, 5, device, "save");
    const [width, height] = device === "phone" ? [780, 1688] : [1920, 1200];
    for (const picture of pictures) assert.deepEqual([picture.width, picture.height], [width, height]);

    // The saved file knows how to take the pictures again. The page a reader gets does not.
    assert.match(source, /"target":"switch:Deposits"/);
    for (const secret of ["switch:Deposits", "sample:slip", "taken\":", stage.address]) assert.ok(!html.includes(secret), secret);
  }));
}

test("the same file twice takes nothing again, and one changed name takes only its screen", () => inFolder(async folder => {
  const stage = { address: (await site()).url };
  const two = (first: string, words: string) => content([[{ act: "tap", target: first, say: words }]]).replace('"parts":[', '"parts":[').replace(/\{"open":"\/","do":"Step 1".*?\]\}/, all => `${all},${all.replace(first, "button:Save").replace("Step 1", "Step 2")}`);
  const first = await take(folder, stage, two("button:Large", "One"));
  assert.equal(first.took, 2);
  const words = await take(folder, { address: "http://127.0.0.1:9" }, two("button:Large", "Other words"));
  assert.equal(words.took, 0);
  assert.deepEqual(movesOf(words.page).map(move => move.spot), movesOf(first.page).map(move => move.spot));
  const changed = await take(folder, stage, two("button:Small", "One"));
  assert.equal(changed.took, 1);
  assert.deepEqual(changed.pictures.map(picture => picture.file).slice(-1), first.pictures.map(picture => picture.file).slice(-1));

  // Taken from nothing again, every place and every picture is the same.
  await rm(path.join(folder, ".look"), { recursive: true });
  const again = await take(folder, stage, two("button:Large", "One"));
  assert.deepEqual([again.source, again.pictures.map(picture => picture.file)], [first.source, first.pictures.map(picture => picture.file)]);
}));

test("it never guesses: every stop says what is there", () => inFolder(async folder => {
  const stage = { address: (await site()).url };
  const stop = async (move: Draft) => (await failure(take(folder, stage, content([[move]])))).message;
  const missing = await stop({ act: "tap", target: "button:Sav" });
  assert.match(missing, /parts\[0\]\.sections\[0\]\.items\[0\]\.moves\[0\]: no "button:Sav" on this screen\. Closest: "button:Save"/);
  assert.match(missing, /on the screen now: .*field:Shop name/);
  assert.ok(existsSync(path.join(folder, ".look/stopped.jpg")));
  assert.match(await stop({ act: "tap", target: "button:Edit" }), /"button:Edit" is there 2 times\. Add "in", for example "in": "/);
  // Only a place that has exactly one of them is worth naming.
  assert.match(await stop({ act: "tap", target: "button:Copy" }), /"button:Copy" is there 3 times\. Add "in", for example "in": "region:Saturday"$/m);
  assert.match(await stop({ act: "tap", target: "button:Copy", in: "region:Friday" }), /"button:Copy" is there 2 times in "region:Friday"\. Add "in", for example "in": "region:Saturday"/);
  assert.match(await stop({ act: "tap", target: "button:Hidden thing" }), /something covers "button:Hidden thing"/);
  const gone = (await failure(take(folder, stage, content([[{ act: "tap", target: "button:Rent" }, { act: "tap", target: "button:Open: Rent" }]])))).message;
  assert.match(gone, /moves\[1\]: no "button:Open: Rent" on this screen/);
  assert.match(await stop({ act: "attach", file: "sample:slp" }), /"sample:slp" is not a sample photo\. Did you mean "slip"\?/);
  const found = await take(folder, stage, content([[{ act: "tap", target: "button:Edit", in: "region:Tuesday" }, { act: "tap", target: "button:Far down" }]]));
  assert.ok(movesOf(found.page)[0].spot[0] > 25, "the second one");
  assert.ok(movesOf(found.page)[1].spot[1] < 95, "it scrolls there first");
  // A control that is busy for a moment, and a part that folds open.
  assert.equal(movesOf((await take(folder, stage, content([[{ act: "tap", target: "button:Send" }, { act: "tap", target: "button:Next" }, { act: "tap", target: "button:Older bookings (2)" }]]))).page).length, 3);
  assert.match(found.warnings.map(item => item.problem).join(), /a phone number is on the screen \(081…\)/);
}));

test("the picture of a problem is taken once, and stays when the fix gets its own", () => inFolder(async folder => {
  const stage = { address: (await site()).url };
  const look = { open: "/", tap: ["switch:Deposits"], target: "button:Large" };
  const check = (status: string, more: Draft = {}) => JSON.stringify({
    template: "check", version: 1, title: "Tools", summary: "What the command took.", date: "2026-12-24", screen: { device: "phone", lang: "en" },
    parts: [{ type: "heat", places: [{ id: "shop", name: "Shop" }, { id: "desk", name: "Desk", screen: { device: "computer", lang: "en" } }], kinds: [{ id: "use", name: "Easy" }], items: [
      { place: "shop", kind: "use", level: "small", status, label: "Large", problem: "Too wide.", fix: "Smaller.", before: look, ...more },
      { place: "shop", kind: "use", level: "small", status: "planned", label: "Small", problem: "Too small.", fix: "Larger.", before: { ...look, target: "button:Small" } },
      { place: "desk", kind: "use", level: "small", status: "planned", label: "Save", problem: "Far away.", fix: "Closer.", before: { open: "/", target: "button:Save" } },
    ] }, { type: "checks", checked: ["Yes"], notChecked: ["No"] }],
  });
  const problemsOf = ({ page }: Awaited<ReturnType<typeof take>>) => page.parts.flatMap(part => part.type === "heat" ? part.items : []);
  const found = await take(folder, stage, check("planned")), [large, small, save] = problemsOf(found);
  const again = (list: typeof found) => list.warnings.filter(warning => warning.problem.startsWith("was taken just now")).map(warning => warning.at);
  assert.equal(found.took, 3);
  assert.deepEqual(again(found), []);
  near(large.before.spot, PLACES.large, 5, "phone", "pressed first");
  near(save.before.spot, PLACES.save, 5, "computer", "the screen of its own place");
  assert.equal(small.before.picture, large.before.picture, "the same screen is one picture");

  // The fix looks at the same thing, but it is a picture of its own.
  const fixed = await take(folder, stage, check("fixed", { after: { open: "/", target: "button:Large" } }));
  assert.equal(fixed.took, 1);
  assert.equal(problemsOf(fixed)[0].before.picture, large.before.picture);
  assert.notEqual(problemsOf(fixed)[0].after!.picture, large.before.picture);
  assert.deepEqual(again(fixed), []);

  // Without its record the command cannot know what the problem looked like.
  await rm(path.join(folder, ".look"), { recursive: true });
  const lost = await take(folder, stage, check("fixed", { after: { open: "/", target: "button:Large" } }));
  assert.deepEqual(again(lost), ["parts[0].items[0].before"]);
  assert.match((await failure(take(folder, stage, check("planned", { before: { ...look, tap: ["button:Larg"] } })))).message, /items\[0\]\.before\.tap: /);
}));

/** Two screens of an app that shows the time and a new Ticket number whenever it opens. */
async function livingApp(run: (stage: PageStage, app: { button: string; busy: number }) => Promise<void>) {
  const app = { button: "Send", busy: 0 };
  let visits = 0;
  const instance = createServer(({ url }, response) => {
    visits++;
    response.setHeader("Content-Type", "text/html; charset=utf-8").end(`<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><title>Fixture</title><style>body{margin:20px;font:18px/28px Arial,sans-serif}button{font:inherit;height:44px}</style>
<h1>Bookings</h1><p>Ticket POS-${String(1000 + visits * 37)} at ${10 + visits % 12}:${String(10 + visits * 7 % 50)}</p><p>${visits % 2 ? "just now" : "yesterday"}</p>
<div id="more" class="spinner">Loading</div><script>setTimeout(()=>{more.className="";more.textContent="Everything is here"},${app.busy})</script>
<p>${url === "/two" ? `<button>${app.button}</button>` : "<button>Open</button>"}</p>`);
  });
  await new Promise<void>(resolve => instance.listen(0, "127.0.0.1", resolve));
  try { await run({ address: `http://127.0.0.1:${(instance.address() as AddressInfo).port}` }, app); } finally { instance.close(); }
}
const twoScreens = (second: string) => JSON.stringify({
  template: "result", version: 1, title: "Tools", summary: "What the command took.", date: "2026-12-24", screen: { device: "phone", lang: "en" },
  parts: [{ type: "steps", sections: [{ items: [{ open: "/", do: "Press **Open**", moves: [{ act: "tap", target: "button:Open" }] }, { open: "/two", do: "Press **Send**", moves: [{ act: "look", target: second }] }] }] }, { type: "checks", checked: ["Yes"], notChecked: ["No"] }],
});

test("a retake names only the step whose screen has changed, and keeps every other picture", () => livingApp((stage, app) => inFolder(async folder => {
  const file = path.join(folder, "page.json"), again = (retake = true) => readTemplatePage(file, { stage, retake });
  await writeFile(file, twoScreens("text:Everything is here"));
  // A screen that is still loading is not a picture yet.
  app.busy = 1200;
  const first = await again(false);
  assert.deepEqual([first.took, first.changed], [2, undefined]);
  app.busy = 0;
  const same = await again();
  assert.deepEqual([same.took, same.changed], [2, []], "the time and the number of a Ticket are no change");
  assert.deepEqual(same.pictures.map(picture => picture.file), first.pictures.map(picture => picture.file));
  assert.equal(same.html, first.html);

  app.button = "Send it";
  const changed = await again();
  assert.deepEqual(changed.changed, ['parts[0].sections[0].items[1].moves[0] "Press Send"']);
  assert.equal(changed.pictures[0].file, first.pictures[0].file);
  assert.notEqual(changed.pictures[1].file, first.pictures[1].file);
  assert.deepEqual([(await again(false)).took, (await again()).changed], [0, []], "the new picture is the one to compare with now");
  // A thing that is gone still stops, and says what is there.
  await writeFile(file, twoScreens("button:Send it"));
  await again(false);
  app.button = "Deliver";
  assert.match((await failure(again())).message, /items\[1\]\.moves\[0\].*Deliver/s);
})));

test("a page that comes back takes nothing again and is the same page", () => inFolder(async folder => {
  const stage = { address: (await site()).url }, own = path.join(folder, "own.png"), fresh = path.join(folder, "back");
  await writeFile(own, await sharp({ create: { width: 90, height: 60, channels: 3, background: "#a33" } }).png().toBuffer());
  const sent = await take(folder, stage, content([[{ act: "type", target: "field:Shop name", value: "New" }, { act: "tap", target: "button:Choose a photo" }, { act: "attach", file: "own.png" }], [{ act: "switch", target: "switch:Deposits" }]]));
  const files = new Map(sent.pictures.map(picture => [picture.file, picture.bytes])), source = { template: "result", content: sent.source, pictures: Object.fromEntries(sent.pictures.map(picture => [picture.name, picture.file])) };
  const written = await writePage(source, fresh, async name => files.get(name)!);
  assert.deepEqual(written.missing, ["own.png"], "a photo that was only attached was never part of the page");
  const text = await readFile(path.join(fresh, "result.json"), "utf8");
  assert.doesNotMatch(text, /taken/);
  const back = await readTemplatePage(path.join(fresh, "result.json"), { stage });
  assert.deepEqual([back.took, back.html, back.source], [0, sent.html, sent.source]);
  // Other words need no screen; another name on that screen needs the photo.
  await writeFile(path.join(fresh, "result.json"), text.replace("Step 2", "Turn it on"));
  assert.equal((await readTemplatePage(path.join(fresh, "result.json"), { stage })).took, 0);
  await writeFile(path.join(fresh, "result.json"), text.replace('"New"', '"Newer"'));
  assert.match((await failure(readTemplatePage(path.join(fresh, "result.json"), { stage }))).message, /"own\.png" is not a PNG/);
  await copyFile(own, path.join(fresh, "own.png"));
  assert.equal((await readTemplatePage(path.join(fresh, "result.json"), { stage })).took, 4);
}));

test("only this computer, and a clear word when the app is not running", () => inFolder(async folder => {
  const stage = { address: (await site()).url };
  const code = async (address: string, on: PageStage = stage) => (await failure(take(folder, on, content([[{ act: "tap", target: "button:Save" }]], { open: address })))).code;
  assert.equal(await code("https://example.com/"), "PAGE_ADDRESS_NOT_LOCAL");
  assert.equal(await code("http://127.0.0.1.example.com/"), "PAGE_ADDRESS_NOT_LOCAL");
  assert.equal(await code("/", { address: "http://127.0.0.1:9", start: "pnpm dev" }), "PAGE_STAGE_CLOSED");
  assert.match((await failure(take(folder, stage, content([[{ act: "tap", target: "button:Save" }]], { open: "scene:home" })))).message, /"home" is not a prepared screen/);
}));

test("one check takes, plays and makes the sheet", () => inFolder(async folder => {
  const file = path.join(folder, "page.json");
  await writeFile(file, content(EVERY_ACT));
  const result = await checkPage(file, { stage: { address: (await site()).url } });
  assert.deepEqual([result.played, result.steps, result.moves], [true, 6, 11]);
  assert.ok(statSync(path.join(folder, ".look/sheet.jpg")).size > 10_000);
  assert.equal(await readFile(file, "utf8"), content(EVERY_ACT), "the agent's own file stays as it was");
}));

test("the parts that are words get their own picture, with everything open", () => inFolder(async folder => {
  const file = path.join(folder, "page.json"), say = { to: "The shop", text: "Hello,\nplease paste the key." };
  const words = async (...parts: object[]) => {
    await writeFile(file, JSON.stringify({ template: "plan", version: 1, title: "What is left", summary: "Two things.", date: "2026-12-24", parts }));
    const result = await checkPage(file);
    assert.deepEqual([result.played, result.sheet?.map(name => path.basename(name))], [true, ["words.jpg"]]);
    return (await sharp(await readFile(path.join(folder, ".look/words.jpg"))).metadata());
  };
  const tasks = (count: number) => ({ type: "tasks", items: Array.from({ length: count }, (_, index) => ({ id: `t${index}`, title: `Task ${index}`, who: ["The shop"], say })) });
  const help = { type: "help", items: [{ ask: "Paper is out", answer: "Change the roll" }, { ask: "It is offline", open: { ask: "Who do we call?", who: "Beam" } }] };
  const short = await words(tasks(2), help), long = await words(tasks(12), help);
  assert.ok(short.width! > 390 && short.width! < 800, "two parts, two columns");
  assert.ok(long.width! > short.width! && long.height! <= 1400, "a long part goes on in the next column");
}));

/** The production controls, as the app draws them. */
for (const [language, device] of [["th", "phone"], ["en", "computer"]] as const) {
  test(`the app's own controls are found and marked (${language}, ${device})`, () => inFolder(async folder => {
    const say = (key: Parameters<typeof copy>[1], values?: Record<string, string>) => copy(language, key, values), gallery = (only: string) => `/tests/browser/gallery.html?only=${only}&lang=${language}`;
    const text = content([], { device, lang: language }).replace('"items":[]', `"items":${JSON.stringify([
      { open: gallery("fields"), do: "Fields", moves: [
        { act: "type", target: `field:${say("password")}`, value: "sample-password" }, { act: "switch", target: `switch:${say("inboxAssignments")}` }, { act: "pick", target: `radio:${say("activeTickets")} (12)` }] },
      { open: gallery("attachments"), do: "Photo", moves: [{ act: "tap", target: `button:${say("chooseFiles")}` }, { act: "attach", file: "sample:slip" }] },
      { open: gallery("buttons"), do: "Button", moves: [{ act: "tap", target: `button:${say("submitTicket")}` }] },
    ])}`);
    const { page, warnings } = await take(folder, { address: baseURL }, text), moves = movesOf(page);
    assert.deepEqual(warnings.filter(item => /screen/.test(item.problem)), []);
    // The app draws its switch as a tick box, so the page shows a tick.
    assert.deepEqual(moves.map(move => move.act), ["type", "check", "pick", "tap", "attach", "tap"]);
    assert.ok(moves[1].on![2] * SIZES[device][0] / 100 < 40, "the box alone");
    assert.ok(moves[2].from, "the choice before");
  }));
}

test("the names of a screen are ready to copy", async () => {
  const listed = await screenNames("/", { device: "phone", lang: "en", taps: ["button:Save"] }, { address: (await site()).url });
  const names = listed.groups.flatMap(group => group.names.map(item => `${group.area}>${item.name}`));
  for (const name of [">button:Save", ">field:Shop name", ">switch:Deposits", ">check:Cut and colour", "group:Size>button:Large", "region:Monday>button:Edit", ">text:Shop settings", ">image:Payment code"]) assert.ok(names.includes(name), `${name} in ${names.join(" | ")}`);
  assert.equal(listed.groups.flatMap(group => group.names).some(item => item.name === "button:Rent"), true, "what people read");
  assert.deepEqual(listed.groups.flatMap(group => group.names).filter(item => item.icon).map(item => item.name), ["button:Close"]);
  assert.ok(names.includes(">button:Older bookings (2)"), "a part that folds open");
  assert.equal(listed.groups.flatMap(group => group.names).find(item => item.name === "field:Shop name")?.shows, "Name");
  assert.ok(!names.some(name => name.includes("Due Friday")), "only words that can be a target");
});

test("the names of a screen that needs typing and a photo first", async () => {
  const stage = { address: (await site()).url }, options = { device: "phone", lang: "en" } as const;
  const listed = await screenNames("/", { ...options, taps: ["field:Shop name=A = B", "button:Choose a photo", "file:sample:slip"] }, stage);
  assert.ok(listed.groups.flatMap(group => group.names).some(item => item.name === "image:slip.png"), "the photo is there");
  assert.match((await failure(screenNames("/", { ...options, taps: ["field:Shop nam=A"] }, stage))).message, /no "field:Shop nam" on this screen\. Closest: "field:Shop name"/);
});

const planOf = (screens: Record<string, object>, path_: (string | object)[] = Object.keys(screens)) => JSON.stringify({ template: "plan", version: 1, title: "A plan", summary: "Try it.", date: "2026-12-24", parts: [{ type: "design", file: "design.html", screens: Object.fromEntries(Object.entries(screens).map(([id, screen]) => [id, { on: "phone", name: id, note: "Look here.", ...screen }])), routes: [{ name: "Works", path: path_ }, { name: "Again", path: [path_[0]] }] }] });

test("a screen of the app becomes the start of a design that plays", () => inFolder(async folder => {
  const stage = { address: (await site()).url }, options = { out: folder, device: "phone", lang: "en", taps: [] as string[] } as const, file = path.join(folder, "design.html");
  const first = await grabScreen("/", { ...options, name: "before" }, stage);
  assert.ok(first.different! <= 5, `${first.different}% looks different`);
  for (const name of ["Save", "Shop name", "Deposits", "Large", "Edit", "Edit 2"]) assert.ok(first.names.includes(name), `${name} in ${first.names.join(", ")}`);
  assert.ok(statSync(path.join(folder, ".look/grab-before.png")).size > 5_000);
  const second = await grabScreen("/", { ...options, name: "after", taps: ["button:Large", "switch:Deposits"] }, stage);
  assert.ok(second.different! <= 5, `${second.different}% looks different`);
  assert.deepEqual(second.pictures, first.pictures, "the same picture is one file");
  const code = await readFile(file, "utf8");
  assert.ok(Buffer.byteLength(code) < 64 * 1024);
  assert.match(code, /z-index:\d{9,}[;}]/, "a number a style may have");
  assert.match(code, /<path[^>]* fill-rule="evenodd"/, "the hole in an icon");
  assert.doesNotMatch(code, /<script|\bon\w+=|https?:|class="wide"/, "looks, not code");
  // What somebody wrote since then is never overwritten.
  assert.equal((await failure(grabScreen("/", { ...options, name: "before" }, stage))).code, "PAGE_FILES_EXIST");
  assert.equal(await readFile(file, "utf8"), code);

  const page = path.join(folder, "plan.json");
  await writeFile(page, planOf({ before: { do: ["Shop name", "Large", "Save"] }, after: {} }));
  const checked = await checkPage(page, { stage });
  assert.deepEqual(checked.warnings, []);
  assert.ok(statSync(path.join(folder, ".look/design.jpg")).size > 5_000);
}));

for (const [only, device] of [["fields", "phone"], ["buttons", "computer"]] as const) test(`a copy of the app's own ${only} looks the same (${device})`, () => inFolder(async folder => {
  const { different, warnings, bytes } = await grabScreen(`/tests/browser/gallery.html?only=${only}&lang=th`, { out: folder, name: "a", device, lang: "th", taps: [] }, { address: baseURL });
  assert.ok(different! <= 5, `${different}% looks different`);
  assert.ok(bytes < 64 * 1024 && !warnings.some(item => /limit/.test(item)));
}));

test("the check names the screen and the button that is wrong in a design", () => inFolder(async folder => {
  const file = path.join(folder, "plan.json"), stage = { address: (await site()).url };
  const check = async (design: string, screens: Record<string, object>) => { await writeFile(path.join(folder, "design.html"), design); await writeFile(file, planOf(screens)); return checkPage(file, { stage }); };
  const screen = (id: string, inside: string) => `<template data-screen="${id}">${inside}</template>`, end = screen("end", "<h1>End</h1>");
  const stops = async (design: string, screens: Record<string, object>) => (await failure(check(design, screens))).message;
  assert.match(await stops(screen("go", '<button data-a="save">Save</button>') + end, { go: { do: ["svae"] }, end: {} }), /screens\.go: there is no visible data-a="svae"\. Did you mean "save"\? On the screen: save/);
  assert.match(await stops(screen("go", '<button data-a="save" style="position:absolute;left:600px">Save</button>') + end, { go: { do: ["save"] }, end: {} }), /screens\.go: "save" is outside the phone/);
  assert.match(await stops(screen("go", '<button data-a="save">Save</button>') + screen("end", "<div></div>"), { go: { do: ["save"] }, end: {} }), /screens\.end: the design draws nothing here/);
  const wide = await check(screen("go", '<button data-a="save" data-go="other">Save</button><div style="width:500px;height:9px">wide</div>') + end, { go: { do: ["save"] }, end: {} });
  assert.match(wide.warnings.join("\n"), /screens\.go: after "save" the design goes to "other", but the path goes on to "end"/);
}));
