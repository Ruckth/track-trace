/**
 * Template pages on this computer: `page new` writes a small example, and
 * `page check` names every mistake and draws the page the server will draw.
 */
import { existsSync } from "node:fs";
import { copyFile, lstat, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { IMAGE_SOURCE_BYTES } from "../../shared/image-optimization";
import { sha256Hex } from "../../shared/ticket-pages";
import { suggestion } from "../../shared/ticket-steps";
import { prepareTemplatePicture } from "../../shared/node/template-picture";
import type { PagePicture } from "../../shared/page-templates/draw";
import { TEMPLATE_LIMITS } from "../../shared/page-templates/limits";
import { pagePictures, parsePage, problemLines, TEMPLATES } from "../../shared/page-templates/parse";
import { firstPicture, paperPlaces, renderPage } from "../../shared/page-templates/render";
import { TAKEN_FOLDER, type PageLanguage, type PageProblem, type PictureSize, type TemplateName, type TemplatePage } from "../../shared/page-templates/types";
import type { PageStage } from "../pages/stage-file";
import { inputError, mapInputError } from "./errors";
import { checkoutRoot } from "./environment";

/** Everything the command makes goes here. The agent's own files never change. */
export const LOOK_FOLDER = ".look";
const PICTURE = /\.(png|jpe?g|webp|avif)$/i;

const shown = (path: string) => { const short = relative(process.cwd(), path); return short.startsWith("..") ? path : short || "."; };

export async function newPage(template: string, target: string, ownPictures = false) {
  if (!(TEMPLATES as readonly string[]).includes(template)) throw inputError("PAGE_TEMPLATE_UNKNOWN", `"${template}" is not a template.${suggestion(template, TEMPLATES)}`);
  const source = join(checkoutRoot(), "scripts/ticket/examples", ownPictures ? template : `${template}-app`), folder = resolve(target);
  if (!existsSync(source)) throw inputError("PAGE_EXAMPLE_MISSING", `There is no example of a ${template} with pictures of your own. The steps are written like in: ./ticket page new result <folder> --own-pictures`);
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

export type PreparedPicture = { name: string; file: string; type: string; bytes: Uint8Array<ArrayBuffer> } & PictureSize;
export type CheckedPage = { page: TemplatePage; source: string; html: string; pictures: PreparedPicture[]; warnings: PageProblem[]; codeBytes: number };

/** The pictures the command took earlier. */
const takenPath = (folder: string, name: string) => join(folder, LOOK_FOLDER, ...name.split("/"));
const isTaken = (name: string) => name.startsWith(`${TAKEN_FOLDER}/`);

/**
 * Reads, checks and draws one content file. All mistakes come back together. A file
 * that names controls of the app gets its pictures first; the returned `source`
 * then has every measured place, so the server needs no browser.
 */
export async function readTemplatePage(path: string, options: { stage?: PageStage } = {}): Promise<CheckedPage & { took: number }> {
  const file = resolve(path), stat = await lstat(file).catch(() => null);
  if (!stat?.isFile()) throw inputError("PAGE_SOURCE_NOT_FOUND", `"${path}" is not a JSON file.`);
  if (stat.size > TEMPLATE_LIMITS.jsonBytes) throw contentError([{ at: "file", problem: `is larger than ${TEMPLATE_LIMITS.jsonBytes / 1024} KB` }]);
  let source = await readFile(file, "utf8");
  const folder = dirname(file);
  const sizes: Record<string, PictureSize> = {};
  for (const name of await picturesBeside(folder)) sizes[name] = { width: 0, height: 0 };
  const draft = parsePage(source, sizes, { toTake: true });
  if (draft.problems.length) throw contentError(draft.problems);
  let took = 0;
  const seen: PageProblem[] = [];
  if (asksForPictures(source)) {
    const { takePictures } = await import("../pages/take");
    const result = await takePictures(source, folder, join(folder, LOOK_FOLDER), { ...options, languages: draft.page?.languages ?? ["th"] });
    ({ source, took } = result);
    seen.push(...result.warnings);
    for (const name of await readdir(join(folder, LOOK_FOLDER, TAKEN_FOLDER)).catch(() => [])) sizes[`${TAKEN_FOLDER}/${name}`] = { width: 0, height: 0 };
  }
  const parsed = parsePage(source, sizes);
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
  return { page, source, took, html, pictures, warnings, codeBytes: gzipSync(first ? html.split(first).join("") : html).length };
}

/** Whether the file names something on a screen, so pictures have to be taken or were taken. */
const asksForPictures = (source: string) => /"(?:target|file)"\s*:/.test(source);

export function contentError(problems: readonly PageProblem[]) {
  return inputError("PAGE_CONTENT_INVALID", `Fix ${problems.length === 1 ? "this" : `these ${problems.length} things`} in the content file:\n${problemLines(problems).map(line => `  ${line}`).join("\n")}`);
}

/** Draws the page next to its content file, exactly as it will be published. */
export async function checkPage(path: string, options: { stage?: PageStage } = {}) {
  const checked = await readTemplatePage(path, options);
  const look = join(dirname(resolve(path)), LOOK_FOLDER), name = `${basename(path).replace(/\.json$/i, "")}.html`;
  await mkdir(look, { recursive: true });
  const sheetsNow = async () => (await Promise.all((await readdir(look)).filter(file => /^sheet.*\.jpg$/.test(file)).sort().map(async file => sha256Hex(new Uint8Array(await readFile(join(look, file))))))).join();
  const sheetsBefore = await sheetsNow();
  // What was taken stays, so the next check is quick. Everything else is made again.
  for (const old of await readdir(look)) if (old !== TAKEN_FOLDER && old !== "taken.json") await rm(join(look, old), { recursive: true });
  await writeFile(join(look, ".gitignore"), "*\n");
  await writeFile(join(look, name), checked.html);
  for (const picture of checked.pictures) await writeFile(join(look, picture.file), picture.bytes);
  const { drawSheets } = await import("../pages/sheet"), sheets = await drawSheets(checked.page, checked.pictures, look);
  const { played, problems } = await play(checked);
  if (problems.length) throw inputError("PAGE_DOES_NOT_PLAY", `The page is drawn, but it does not play:\n${problems.map(problem => `  ${problem}`).join("\n")}\n  page: ${shown(join(look, name))}`);
  const steps = checked.page.parts.flatMap(part => part.type === "steps" ? part.sections.flatMap(section => section.items) : []);
  return {
    template: checked.page.template, page: shown(join(look, name)),
    steps: steps.length, moves: steps.reduce((sum, step) => sum + step.moves.length, 0), pictures: checked.pictures.length,
    codeBytes: checked.codeBytes, pictureBytes: checked.pictures.reduce((sum, picture) => sum + picture.bytes.length, 0),
    ...(sheets.length ? { sheet: sheets.map(sheet => shown(join(look, sheet))) } : {}), took: checked.took, sameSheet: sheetsBefore !== "" && sheetsBefore === await sheetsNow(),
    warnings: problemLines(checked.warnings), played,
  };
}

/** Without the browser the page is still right; it only was not seen moving. */
async function play({ html, pictures }: CheckedPage) {
  const [{ startBrowser }, { playPage }] = await Promise.all([import("../pages/screen"), import("../pages/play")]);
  const browser = await startBrowser().catch(() => undefined);
  if (!browser) return { played: false, problems: [] };
  try { return { played: true, problems: await playPage(browser, html, pictures) }; } finally { await browser.close(); }
}

/** What `page names` answers. */
export async function pageNames(address: string, options: { as?: string; device: "phone" | "computer"; lang: PageLanguage; taps: string[] }) {
  return await (await import("../pages/take")).screenNames(address, options);
}
