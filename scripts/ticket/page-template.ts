/**
 * Template pages on this computer: `page new` writes a small example, and
 * `page check` names every mistake and draws the page the server will draw.
 */
import { existsSync } from "node:fs";
import { copyFile, lstat, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { IMAGE_SOURCE_BYTES } from "../../shared/image-optimization";
import { normalizePagePath, sha256Hex } from "../../shared/ticket-pages";
import { suggestion } from "../../shared/ticket-steps";
import { prepareTemplatePicture } from "../../shared/node/template-picture";
import type { PagePicture } from "../../shared/page-templates/draw";
import { isLeft } from "../../shared/page-templates/heat";
import { TEMPLATE_LIMITS } from "../../shared/page-templates/limits";
import { countMatch } from "../../shared/page-templates/match";
import { pagePictures, parsePage, problemLines, TEMPLATES } from "../../shared/page-templates/parse";
import { firstPicture, paperPlaces, renderPage } from "../../shared/page-templates/render";
import { TAKEN_FOLDER, type PageLanguage, type PageProblem, type PictureSize, type TemplateName, type TemplatePage } from "../../shared/page-templates/types";
import type { PageStage } from "../pages/stage-file";
import { inputError, mapInputError } from "./errors";
import { fillFromSteps, followsSteps } from "./page-steps";
import type { TicketSteps } from "./remote";
import { checkoutRoot } from "./environment";

/** Everything the command makes goes here. The agent's own files never change. */
export const LOOK_FOLDER = ".look";
const PICTURE = /\.(png|jpe?g|webp|avif)$/i;

const shown = (path: string) => { const short = relative(process.cwd(), path); return short.startsWith("..") ? path : short || "."; };

export async function newPage(template: string, target: string, ownPictures = false) {
  if (!(TEMPLATES as readonly string[]).includes(template)) throw inputError("PAGE_TEMPLATE_UNKNOWN", `"${template}" is not a template.${suggestion(template, TEMPLATES)}`);
  const source = join(checkoutRoot(), "scripts/ticket/examples", ownPictures ? template : `${template}-app`), folder = resolve(target);
  if (!existsSync(source)) throw inputError("PAGE_EXAMPLE_MISSING", `There is no example of a ${template} with pictures of your own. ${template === "check" ? `Its help says how to use them: ${helpFile(template)}` : "The steps are written like in: ./ticket page new result <folder> --own-pictures"}`);
  const files = (await readdir(source)).sort();
  const taken = files.filter(file => existsSync(join(folder, file)));
  if (taken.length) throw inputError("PAGE_FILES_EXIST", `${shown(folder)} already has ${taken.join(", ")}. Choose an empty folder.`);
  await mkdir(folder, { recursive: true });
  for (const file of files) await copyFile(join(source, file), join(folder, file));
  return { template: template as TemplateName, file: shown(join(folder, `${template}.json`)), files, help: helpFile(template) };
}

/** The short help of one template: all an agent needs to read. */
const helpFile = (template: string) => shown(join(checkoutRoot(), ".agents/skills/ticket-page", `${template}.md`));

/** The pictures next to the JSON file, by the path the file uses for them. */
async function picturesBeside(folder: string) {
  const found: string[] = [];
  async function walk(inside: string) {
    for (const item of await readdir(join(folder, inside), { withFileTypes: true })) {
      if (item.name.startsWith(".") || item.name === "node_modules") continue;
      const path = inside ? `${inside}/${item.name}` : item.name;
      if (item.isSymbolicLink()) continue;
      if (item.isDirectory()) { if (path.split("/").length < 4) await walk(path); } else if (PICTURE.test(item.name)) found.push(path.normalize("NFC"));
      if (found.length > 2_000) throw inputError("PAGE_FOLDER_TOO_LARGE", "There are more than 2,000 pictures beside this file. Put the page in a folder of its own.");
    }
  }
  await walk("");
  return found;
}

/** The design files next to the JSON file. A saved web page can be large; nothing that large is a design. */
async function designsBeside(folder: string) {
  const names = (await readdir(folder, { withFileTypes: true })).filter(item => item.isFile() && !item.name.startsWith(".") && /\.html$/i.test(item.name)).slice(0, 50).map(item => item.name);
  const read = await Promise.all(names.map(async name => (await lstat(join(folder, name))).size > 1024 * 1024 ? [] : [[name.normalize("NFC"), await readFile(join(folder, name), "utf8")] as const]));
  return Object.fromEntries(read.flat());
}

export type PreparedPicture = { name: string; file: string; type: string; bytes: Uint8Array<ArrayBuffer> } & PictureSize;
export type DesignCode = { name: string; code: string };
export type CheckedPage = { page: TemplatePage; source: string; html: string; pictures: PreparedPicture[]; /** The design file the page uses. */ designs: DesignCode[]; warnings: PageProblem[]; codeBytes: number };

type ReadOptions = { stage?: PageStage; /** Every screen is looked at again. */ retake?: boolean; /** The steps of the Ticket, asked only when the file follows them. */ steps?: () => Promise<TicketSteps> };

/** The pictures the command took earlier. */
const takenPath = (folder: string, name: string) => join(folder, LOOK_FOLDER, ...name.split("/"));
const isTaken = (name: string) => name.startsWith(`${TAKEN_FOLDER}/`);

/**
 * Reads, checks and draws one content file. All mistakes come back together. A file
 * that names controls of the app gets its pictures first; the returned `source`
 * then has every measured place, so the server needs no browser.
 */
export async function readTemplatePage(path: string, options: ReadOptions = {}): Promise<CheckedPage & { took: number; changed?: string[] }> {
  const file = resolve(path), stat = await lstat(file).catch(() => null);
  if (!stat?.isFile()) throw inputError("PAGE_SOURCE_NOT_FOUND", `"${path}" is not a JSON file.`);
  if (stat.size > TEMPLATE_LIMITS.jsonBytes) throw contentError([{ at: "file", problem: `is larger than ${TEMPLATE_LIMITS.jsonBytes / 1024} KB` }]);
  let source = await readFile(file, "utf8");
  const folder = dirname(file), seen: PageProblem[] = [];
  if (followsSteps(source)) {
    const filled = fillFromSteps(source, await options.steps?.());
    if (filled.problems.length) throw contentError(filled.problems);
    ({ source } = filled);
    seen.push(...filled.warnings);
  }
  const sizes: Record<string, PictureSize> = {};
  for (const name of await picturesBeside(folder)) sizes[name] = { width: 0, height: 0 };
  const designs = await designsBeside(folder), draft = parsePage(source, sizes, { toTake: true, designs });
  if (draft.problems.length) throw contentError(draft.problems);
  let took = 0, changed: string[] | undefined = options.retake ? [] : undefined;
  if (asksForPictures(source)) {
    const { takePictures } = await import("../pages/take");
    const result = await takePictures(source, folder, join(folder, LOOK_FOLDER), { ...options, languages: draft.page?.languages ?? ["th"] });
    ({ source, took, changed } = result);
    seen.push(...result.warnings);
    for (const name of await readdir(join(folder, LOOK_FOLDER, TAKEN_FOLDER)).catch(() => [])) sizes[`${TAKEN_FOLDER}/${name}`] = { width: 0, height: 0 };
  }
  if (draft.page?.parts.some(part => part.type === "match")) {
    const { readMatches } = await import("../pages/match"), result = await readMatches(source, folder);
    if (result.problems.length) throw contentError(result.problems);
    ({ source } = result);
    seen.push(...result.warnings);
  }
  const parsed = parsePage(source, sizes, { designs });
  if (!parsed.page) throw contentError(parsed.problems);
  const { page } = parsed, warnings = [...parsed.warnings, ...seen], places = paperPlaces(page), names = pagePictures(page);
  const pictures: PreparedPicture[] = [], forPage: Record<string, PagePicture> = {}, inside = firstPicture(page);
  // Encoding uses every core by itself; a few at a time keeps memory low.
  const queue = names.map((name, index) => ({ name, index })), problems: PageProblem[] = [];
  const work = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const { name, index } = next, absolute = isTaken(name) ? takenPath(folder, name) : join(folder, ...name.split("/"));
      try {
        if ((await lstat(absolute)).size > IMAGE_SOURCE_BYTES) throw new Error("IMAGE_INVALID");
        const picture = await prepareTemplatePicture(new Uint8Array(await readFile(absolute)), places.filter(place => place.picture === name));
        const stored = `${(await sha256Hex(picture.bytes)).slice(0, 16)}.${picture.type === "image/avif" ? "avif" : "webp"}`;
        pictures[index] = { name, file: stored, type: picture.type, bytes: picture.bytes, width: picture.width, height: picture.height };
        const data = name === inside ? { data: `data:${picture.type};base64,${Buffer.from(picture.bytes).toString("base64")}` } : {};
        forPage[name] = { src: stored, ...data, width: picture.width, height: picture.height, papers: picture.papers };
        for (const box of picture.uneven) warnings.push({ at: name, problem: `the background around [${box.join(", ")}] is not one colour, so hiding the text shows a patch. Use "tap" or "look" there` });
      } catch (error) {
        problems.push({ at: name, problem: mapInputError(error).message });
      }
    }
  };
  await Promise.all([work(), work(), work()]);
  if (problems.length) throw contentError(problems);
  const html = renderPage(page, forPage);
  const first = inside && forPage[inside].data;
  const used = page.parts.flatMap(part => part.type === "design" ? [{ name: part.file, code: part.code }] : []);
  const codeBytes = gzipSync(first ? html.split(first).join("") : html).length, most = TEMPLATE_LIMITS.pageBytes[page.template];
  if (codeBytes > most) warnings.push({ at: "parts", problem: `make a page of ${Math.ceil(codeBytes / 1024)} KB without its pictures; up to ${most / 1024} KB opens quickly on a phone. Take out a part, or make a second page` });
  return { page, source, took, ...(changed ? { changed: changed.map(at => shownPlace(source, at)) } : {}), html, pictures, designs: used, warnings, codeBytes };
}

/** The step or the problem behind `parts[0].sections[0].items[2].moves[0]`, in the words of the file. */
function shownPlace(source: string, at: string) {
  const item = at.replace(/\.(moves\[\d+\]|before|after|look|here|there)$/, "");
  const found = item.split(/[.[\]]+/).filter(Boolean).reduce<unknown>((value, key) => (value as Record<string, unknown> | undefined)?.[key], JSON.parse(source)) as { do?: unknown; label?: unknown; ask?: unknown } | undefined;
  const words = found?.do ?? found?.label ?? found?.ask, text = typeof words === "string" ? words : words ? String(Object.values(words)[0]) : "";
  return `${at}${text ? ` "${text.replace(/\*\*/g, "")}"` : ""}`;
}

/** Whether the file names something on a screen, so pictures have to be taken or were taken. */
const asksForPictures = (source: string) => /"target"\s*:|"act"\s*:\s*"attach"/.test(source);

export function contentError(problems: readonly PageProblem[]) {
  return inputError("PAGE_CONTENT_INVALID", `Fix ${problems.length === 1 ? "this" : `these ${problems.length} things`} in the content file:\n${problemLines(problems).map(line => `  ${line}`).join("\n")}`);
}

/** A file opened from the disk may not show other files inside a design's frame, so there its pictures are part of the page. */
const forLooking = ({ page, html, pictures }: CheckedPage) => pictures.filter(picture => page.parts.some(part => part.type === "design" && part.pictures.includes(picture.name)))
  .reduce((text, picture) => text.split(picture.file).join(`data:${picture.type};base64,${Buffer.from(picture.bytes).toString("base64")}`), html);

/** Draws the page next to its content file, exactly as it will be published. */
export async function checkPage(path: string, options: ReadOptions = {}) {
  const checked = await readTemplatePage(path, options);
  const look = join(dirname(resolve(path)), LOOK_FOLDER), name = `${basename(path).replace(/\.json$/i, "")}.html`;
  await mkdir(look, { recursive: true });
  const sheetsNow = async () => (await Promise.all((await readdir(look)).filter(file => /^(sheet.*|design|words.*)\.jpg$/.test(file)).sort().map(async file => sha256Hex(new Uint8Array(await readFile(join(look, file))))))).join();
  const sheetsBefore = await sheetsNow();
  // What was taken stays, so the next check is quick. Everything else is made again.
  for (const old of await readdir(look)) if (old !== TAKEN_FOLDER && old !== "taken.json") await rm(join(look, old), { recursive: true });
  await writeFile(join(look, ".gitignore"), "*\n");
  await writeFile(join(look, name), forLooking(checked));
  for (const picture of checked.pictures) await writeFile(join(look, picture.file), picture.bytes);
  const { drawSheets, drawDesignSheet, drawWordsSheet } = await import("../pages/sheet");
  const [sheets, { played, problems, warnings, shots, words }] = await Promise.all([drawSheets(checked.page, checked.pictures, look), play(checked)]);
  sheets.push(...await drawDesignSheet(checked.page, shots, look), ...await drawWordsSheet(words, look));
  if (problems.length) throw inputError("PAGE_DOES_NOT_PLAY", `The page is drawn, but it does not play:\n${problems.map(problem => `  ${problem}`).join("\n")}\n  page: ${shown(join(look, name))}`);
  const steps = checked.page.parts.flatMap(part => part.type === "steps" ? part.sections.flatMap(section => section.items) : []);
  const matched = checked.page.parts.flatMap(part => part.type === "match" ? [countMatch(part)] : [])[0];
  const problemsFound = checked.page.parts.flatMap(part => part.type === "heat" ? part.items : []);
  return {
    template: checked.page.template, page: shown(join(look, name)),
    steps: steps.length, moves: steps.reduce((sum, step) => sum + step.moves.length, 0), ...(problemsFound.length ? { found: problemsFound.length, left: problemsFound.filter(isLeft).length } : {}), ...(matched ? { match: { same: matched.same, of: matched.of, apart: matched.apart } } : {}), pictures: checked.pictures.length,
    codeBytes: checked.codeBytes, pictureBytes: checked.pictures.reduce((sum, picture) => sum + picture.bytes.length, 0),
    ...(sheets.length ? { sheet: sheets.map(sheet => shown(join(look, sheet))) } : {}), took: checked.took, ...(!checked.took && checked.pictures.some(picture => isTaken(picture.name)) ? { kept: true as const } : {}), ...(checked.changed ? { changed: checked.changed } : {}), sameSheet: sheetsBefore !== "" && sheetsBefore === await sheetsNow(),
    warnings: [...problemLines(checked.warnings), ...warnings], played,
  };
}

export type PageSource = { template: string; content: string; pictures: Record<string, string>; designs?: Record<string, string> };

/**
 * Writes a published page back into a folder: the content file, its pictures and its
 * design. Pictures the command took go where it keeps them, so `page check` takes
 * nothing again until the file or the app changes.
 */
export async function writePage(source: PageSource, target: string, picture: (file: string) => Promise<Uint8Array>) {
  const folder = resolve(target), designs = Object.entries(source.designs ?? {}), pictures = Object.entries(source.pictures), file = `${source.template}.json`;
  const pathOf = (name: string) => isTaken(name) ? takenPath(folder, normalizePagePath(name)) : join(folder, ...normalizePagePath(name).split("/"));
  if (!(TEMPLATES as readonly string[]).includes(source.template) || pictures.some(([name]) => !PICTURE.test(name)) || designs.some(([name]) => !/\.html$/i.test(name))) throw inputError("PAGE_TEMPLATE_UNKNOWN", "This page was made with a newer version of Track Trace. Update this folder first.");
  const names = [file, ...[...pictures, ...designs].map(([name]) => name).filter(name => !isTaken(name))], there = [...names, LOOK_FOLDER].filter(name => existsSync(join(folder, name)));
  if (there.length) throw inputError("PAGE_FILES_EXIST", `${shown(folder)} already has ${there.slice(0, 5).join(", ")}. Choose an empty folder.`);
  // Everything is here before anything is written.
  const queue = [...pictures], loaded: { path: string; bytes: Uint8Array | string }[] = designs.map(([name, code]) => ({ path: pathOf(name), bytes: code }));
  await Promise.all(Array.from({ length: 6 }, async () => { for (let next = queue.shift(); next; next = queue.shift()) loaded.push({ path: pathOf(next[0]), bytes: await picture(next[1]) }); }));
  for (const { path, bytes } of loaded) { await mkdir(dirname(path), { recursive: true }); await writeFile(path, bytes); }
  const { page } = parsePage(source.content, Object.fromEntries(pictures.map(([name]) => [name, { width: 0, height: 0 }])), { designs: source.designs ?? {} });
  const { rememberTaken } = await import("../pages/take"), look = join(folder, LOOK_FOLDER);
  const { source: content, missing } = await rememberTaken(source.content, folder, look, page?.languages ?? ["th"]);
  await writeFile(join(look, ".gitignore"), "*\n");
  // Places stay on one line, as people write them.
  await writeFile(join(folder, file), `${JSON.stringify(JSON.parse(content), null, 2).replace(/\[\n\s*((?:-?[\d.]+(?:,\n\s*)?)+)\n\s*\]/g, (_all, numbers: string) => `[${numbers.replace(/,\n\s*/g, ", ")}]`)}\n`);
  return { template: source.template as TemplateName, file: shown(join(folder, file)), files: names, pictures: pictures.length, help: helpFile(source.template), ...(missing.length ? { missing } : {}) };
}

/** Without the browser the page is still right; it only was not seen moving. */
async function play({ html, pictures, page }: CheckedPage) {
  const [{ startBrowser }, { playPage, photographWords }, { playDesign }] = await Promise.all([import("../pages/screen"), import("../pages/play"), import("../pages/play-design")]);
  const browser = await startBrowser().catch(() => undefined);
  if (!browser) return { played: false, problems: [], warnings: [], shots: [], words: [] };
  try {
    const [problems, design, words] = await Promise.all([playPage(browser, html, pictures), playDesign(browser, html, pictures, page), photographWords(browser, html, pictures)]);
    return { played: true, problems: [...new Set([...problems, ...design.problems])], warnings: design.warnings, shots: design.shots, words };
  } finally { await browser.close(); }
}

/** What `page names` answers. */
export async function pageNames(address: string, options: { as?: string; device: "phone" | "computer"; lang: PageLanguage; taps: string[] }) {
  return await (await import("../pages/take")).screenNames(address, options);
}

/** What `page grab` answers. */
export async function pageGrab(address: string, options: { out: string; name: string; as?: string; device: "phone" | "computer"; lang: PageLanguage; taps: string[]; part?: string }) {
  return await (await import("../pages/grab")).grabScreen(address, options);
}
