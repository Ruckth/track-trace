// What a content file may ask of the app, and what the page tools do with it. The
// browser part is in tests/browser/page-tools.test.ts.
import assert from "node:assert/strict";
import { existsSync, lstatSync, readFileSync, readdirSync, readlinkSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import sharp from "sharp";
import { parsePage, problemLines } from "../shared/page-templates/parse";
import { renderPage } from "../shared/page-templates/render";
import { readText, textPlace } from "../scripts/pages/find-text";
import { closestNames, ScreenStop } from "../scripts/pages/screen";
import { localAddress } from "../scripts/pages/stage-file";
import { readTemplatePage } from "../scripts/ticket/page-template";

const root = resolve(import.meta.dirname, "..");
type Fields = Record<string, unknown>;
const page = (items: Fields[], more: Fields = {}) => ({
  template: "result", version: 1, title: "Page", summary: "A page.", date: "2026-12-23", screen: { as: "customer", device: "phone", lang: "en" },
  parts: [{ type: "steps", sections: [{ items }] }, { type: "checks", checked: ["Yes"], notChecked: ["No"] }], ...more,
});
const step = (moves: Fields[], more: Fields = {}) => ({ open: "/customer", do: "Do it", moves, ...more });
const problems = (value: unknown, toTake = true) => problemLines(parsePage(value, {}, { toTake }).problems).map(line => line.replace("parts[0].sections[0].items[0].", ""));

test("a file that names buttons is right before any picture exists, but cannot be published yet", () => {
  const draft = page([step([{ act: "tap", target: "button:Save" }, { act: "type", target: "field:Name", in: "dialog:New", value: "Sample" }, { act: "attach", file: "sample:slip" }])]);
  assert.deepEqual(problems(draft), []);
  assert.match(problems(draft, false)[0], /^moves\[0\]: has no picture yet\. Run \.\/ticket page check first/);
});

test("every mistake in the instructions is named at its place", () => {
  assert.match(problems(page([step([{ act: "tap", target: "buton:Save" }])]))[0], /^moves\[0\]\.target: "buton" is not a known kind\. Did you mean "button"\?/);
  assert.match(problems(page([step([{ act: "tap", target: "Save" }])]))[0], /^moves\[0\]\.target: must be a kind and a name, for example "button:Save"/);
  assert.match(problems(page([step([{ act: "type", target: "field:Name" }])]))[0], /^moves\[0\]\.value: must be text/);
  assert.match(problems(page([step([{ act: "tap", target: "button:Save", spot: [1, 1, 2, 2] }])]))[0], /^moves\[0\]\.spot: is measured by the command/);
  assert.match(problems(page([step([{ act: "tap", target: "button:Save", value: "x" }])]))[0], /^moves\[0\]\.value: is only for "type"/);
  assert.match(problems(page([step([{ act: "tap", target: "button:Save" }], { open: "customer" })]))[0], /^open: must be an address in the app/);
  assert.match(problems(page([step([{ act: "tap", target: "button:Save" }], { open: undefined })]))[0], /^open: is missing\. The first step says where it starts/);
  assert.match(problems(page([step([{ act: "tap", target: "button:Save" }])], { screen: undefined }))[0], /^screen: is missing/);
  assert.match(problems(page([step([{ act: "tap", target: "button:Save" }])], { screen: { device: "phon" } }))[0], /^screen\.device: "phon" is not a known device\. Did you mean "phone"\?/);
  assert.match(problems(page([step([{ act: "tap", spot: [1, 1, 2, 2], in: "dialog:New" }])])).join("\n"), /moves\[0\]\.in: is only used together with "target"/);
  const own = parsePage(page([step([{ picture: "a.png", act: "switch", target: "text:On" }])]), { "a.png": { width: 0, height: 0 } }, { toTake: true });
  assert.match(problemLines(own.problems)[0], /cannot find what changes for "switch" on your own picture\. Write "spot" and "on"/);
});

test("what the command measured is checked like everything else, and stays out of the page", () => {
  const files = { "taken/a.avif": { width: 780, height: 1688 } };
  const was = "data:image/webp;base64,UklGRg==";
  const filled = (taken: Fields) => page([step([{ act: "switch", target: "switch:Secret name", say: "On", taken: { picture: "taken/a.avif", spot: [10, 10, 30, 5], on: [12, 11, 10, 3], was, ...taken } }])]);
  const parsed = parsePage(filled({}), files);
  assert.deepEqual(parsed.problems, []);
  const html = renderPage(parsed.page!, { "taken/a.avif": { src: "x.avif", width: 780, height: 1688 } });
  assert.ok(html.includes(was));
  for (const hidden of ["Secret name", "/customer", '"target"', '"open"']) assert.ok(!html.includes(hidden), hidden);
  const wrong = (taken: Fields) => problemLines(parsePage(filled(taken), files).problems).join("\n");
  assert.match(wrong({ was: "https://example.com/x.webp" }), /taken\.was: is not a small WebP image/);
  assert.match(wrong({ was: `data:image/webp;base64,AAAA" onload="x` }), /taken\.was: is not a small WebP image/);
  assert.match(wrong({ was: `data:image/webp;base64,${"A".repeat(9000)}` }), /taken\.was: is not a small WebP image/);
  assert.match(wrong({ picture: "other.avif" }), /taken\.picture: "other\.avif" is not one of the pictures/);
  assert.match(wrong({ on: [80, 80, 5, 5] }), /taken\.on: must be inside spot/);
});

test("pictures are only taken on this computer", () => {
  assert.equal(localAddress("http://127.0.0.1:4073/customer").port, "4073");
  assert.equal(localAddress("http://localhost:3000/").hostname, "localhost");
  for (const address of ["https://example.com/", "http://127.0.0.1.example.com/", "http://127.0.0.1@example.com/", "file:///etc/passwd", "http://192.168.1.4/", "javascript:alert(1)"]) {
    assert.throws(() => localAddress(address), (error: Error & { code?: string }) => error.code === "PAGE_ADDRESS_NOT_LOCAL", address);
  }
});

test("a wrong name shows the closest ones", () => {
  assert.equal(closestNames("button:Sav", ["button:Cancel", "button:Save", "button:Save and close", "link:Home"]), ' Closest: "button:Save", "button:Save and close", "link:Home"');
});

test("words on an own picture: one place, or a clear stop", () => {
  const found = [{ text: "Save", exact: true, box: [10, 20, 30, 4] as [number, number, number, number] }, { text: "Save", exact: false, box: [50, 60, 9, 4] as [number, number, number, number] }, { text: "Cancel", exact: false }];
  assert.deepEqual(textPlace("Save", found), [10, 20, 30, 4]);
  const stop = (words: string, list: typeof found) => { try { textPlace(words, list); } catch (error) { assert.ok(error instanceof ScreenStop); return error.message; } assert.fail("it must stop"); };
  assert.match(stop("Save", [found[0], found[0]]), /is on this picture 2 times\. Write "spot"/);
  assert.match(stop("Cancl", [{ text: "Cancel", exact: false }] as typeof found), /no "text:Cancl" on this picture\. Closest: "text:Cancel"/);
});

test("a Mac does not take a part of a number for the number", { skip: process.platform !== "darwin" && "needs the text recognition of macOS" }, async () => {
  const folder = await mkdtemp(join(tmpdir(), "page-number-")), file = join(folder, "own.png");
  try {
    for (const [shown, asked, there] of [["-1,500.00", "500.00", false], ["(500.00)", "500.00", false], ["17,055.00", "7,055.00", false], ["-฿500.00", "500.00", false], ["-฿500.00", "฿500.00", false], ["(฿500.00)", "500.00", false], ["Total: - 500.00", "500.00", false], ["500.00-", "500.00", false], ["Cash ฿500.00", "500.00", true], ["Total 500.00 THB", "500.00", true], ["(500.00)", "(500.00)", true]] as const) {
      await writeFile(file, await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="780" height="300"><rect width="780" height="300" fill="#fff"/><text x="60" y="160" font-family="Arial" font-size="52">${shown}</text></svg>`)).png().toBuffer());
      assert.equal((await readText(file, asked)).some(item => item.box), there, `${asked} in ${shown}`);
    }
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test("a Mac finds words in Thai and English on an own picture", { skip: process.platform !== "darwin" && "needs the text recognition of macOS" }, async () => {
  const folder = await mkdtemp(join(tmpdir(), "page-text-"));
  try {
    await writeFile(join(folder, "own.png"), await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="780" height="1688"><rect width="780" height="1688" fill="#fff"/><g font-family="Thonburi" font-size="44"><text x="60" y="300">Settings</text><text x="60" y="800">บันทึก</text></g></svg>`)).png().toBuffer());
    await writeFile(join(folder, "page.json"), JSON.stringify(page([{ do: "Look", moves: [{ picture: "own.png", target: "text:Settings" }, { act: "tap", target: "text:บันทึก" }] }], { screen: undefined })));
    const { page: drawn, source } = await readTemplatePage(join(folder, "page.json"));
    const moves = drawn.parts.flatMap(part => part.type === "steps" ? part.sections[0].items[0].moves : []);
    // The words start at 60 of 780 and end just above their line.
    assert.ok(Math.abs(moves[0].spot[0] - (60 / 7.8 - 2)) < 1.5, String(moves[0].spot));
    for (const [index, line] of [[0, 300], [1, 800]] as const) assert.ok(moves[index].spot[1] < line / 16.88 && moves[index].spot[1] + moves[index].spot[3] > line / 16.88 - 1, String(moves[index].spot));
    assert.match(source, /"taken":\{"picture":"own\.png"/);
    assert.equal(await readFile(join(folder, "page.json"), "utf8").then(text => text.includes("taken")), false);
  } finally { await rm(folder, { recursive: true, force: true }); }
});

test("the skill is short, both programs find it, and its example is right", () => {
  const folder = join(root, ".agents/skills/ticket-page"), skill = readFileSync(join(folder, "SKILL.md"), "utf8");
  assert.ok(skill.split("\n").length <= 100);
  assert.match(skill, /^---\nname: ticket-page\ndescription: .{40,}\n---\n/);
  const link = join(root, ".claude/skills/ticket-page");
  assert.ok(lstatSync(link).isSymbolicLink() && existsSync(join(link, "SKILL.md")), readlinkSync(link));
  for (const [, file] of skill.matchAll(/\]\((\w+\.md)\)/g)) {
    assert.ok(existsSync(join(folder, file)), file);
    // Parts of several templates have no example folder: the ones in the text make one right page together.
    if (file === "parts.md") {
      const parts = [...readFileSync(join(folder, file), "utf8").matchAll(/```json\n([\s\S]*?)\n```/g)].map(([, code]) => JSON.parse(code) as { type?: string }).map(part => part.type ? part : { type: "help", items: [part] });
      assert.deepEqual(parts.map(part => part.type), ["tasks", "help", "pairs", "match"]);
      const pictures = Object.fromEntries(["todo.png", "receipt.png", "document.png"].map(name => [name, { width: 1280, height: 800 }]));
      const page = JSON.stringify({ template: "plan", version: 1, title: "Parts", summary: "All of them.", date: "2026-12-24", parts });
      assert.deepEqual(problemLines(parsePage(page, pictures, { toTake: true }).problems), [], file);
      continue;
    }
    // The example that `page new` writes for it names things on the app's screens, and nothing measured.
    const examples = join(root, `scripts/ticket/examples/${file.replace(".md", "-app")}`), example = readFileSync(join(examples, file.replace(".md", ".json")), "utf8");
    const designs = Object.fromEntries(readdirSync(examples).filter(name => name.endsWith(".html")).map(name => [name, readFileSync(join(examples, name), "utf8")]));
    assert.deepEqual(problemLines(parsePage(example, {}, { toTake: true, designs }).problems), [], file);
    // A place is always a list of numbers. The screens of a plan also have an "on": the device.
    assert.doesNotMatch(example, /"(?:spot|on|from)":\s*\[|"(?:picture|taken)":/);
  }
});
