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
import type { PageProblem, PictureSize, TemplateName, TemplatePage } from "../../shared/page-templates/types";
import { inputError, mapInputError } from "./errors";
import { checkoutRoot } from "./environment";

/** Everything the command makes goes here. The agent's own files never change. */
export const LOOK_FOLDER = ".look";
const PICTURE = /\.(png|jpe?g|webp|avif)$/i;

const shown = (path: string) => { const short = relative(process.cwd(), path); return short.startsWith("..") ? path : short || "."; };

export async function newPage(template: string, target: string) {
  if (!(TEMPLATES as readonly string[]).includes(template)) throw inputError("PAGE_TEMPLATE_UNKNOWN", `"${template}" is not a template.${suggestion(template, TEMPLATES)}`);
  const source = join(checkoutRoot(), "scripts/ticket/examples", template), folder = resolve(target);
  const files = (await readdir(source)).sort();
  const taken = files.filter(file => existsSync(join(folder, file)));
  if (taken.length) throw inputError("PAGE_FILES_EXIST", `${shown(folder)} already has ${taken.join(", ")}. Choose an empty folder.`);
  await mkdir(folder, { recursive: true });
  for (const file of files) await copyFile(join(source, file), join(folder, file));
  return { template: template as TemplateName, file: shown(join(folder, `${template}.json`)), files, help: "docs/page-templates.md" };
}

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

/** Reads, checks and draws one content file. All mistakes come back together. */
export async function readTemplatePage(path: string): Promise<CheckedPage> {
  const file = resolve(path), stat = await lstat(file).catch(() => null);
  if (!stat?.isFile()) throw inputError("PAGE_SOURCE_NOT_FOUND", `"${path}" is not a JSON file.`);
  if (stat.size > TEMPLATE_LIMITS.jsonBytes) throw contentError([{ at: "file", problem: `is larger than ${TEMPLATE_LIMITS.jsonBytes / 1024} KB` }]);
  const source = await readFile(file, "utf8"), folder = dirname(file);
  const sizes: Record<string, PictureSize> = {};
  for (const name of await picturesBeside(folder)) sizes[name] = { width: 0, height: 0 };
  const parsed = parsePage(source, sizes);
  if (!parsed.page) throw contentError(parsed.problems);
  const { page } = parsed, warnings = [...parsed.warnings], places = paperPlaces(page), names = pagePictures(page);
  const pictures: PreparedPicture[] = [], forPage: Record<string, PagePicture> = {}, inside = firstPicture(page);
  // Encoding uses every core by itself; a few at a time keeps memory low.
  const queue = names.map((name, index) => ({ name, index })), problems: PageProblem[] = [];
  const work = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const { name, index } = next, absolute = join(folder, ...name.split("/"));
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
  return { page, source, html, pictures, warnings, codeBytes: gzipSync(first ? html.split(first).join("") : html).length };
}

export function contentError(problems: readonly PageProblem[]) {
  return inputError("PAGE_CONTENT_INVALID", `Fix ${problems.length === 1 ? "this" : `these ${problems.length} things`} in the content file:\n${problemLines(problems).map(line => `  ${line}`).join("\n")}`);
}

/** Draws the page next to its content file, exactly as it will be published. */
export async function checkPage(path: string) {
  const checked = await readTemplatePage(path);
  const look = join(dirname(resolve(path)), LOOK_FOLDER), name = `${basename(path).replace(/\.json$/i, "")}.html`;
  await rm(look, { recursive: true, force: true });
  await mkdir(look, { recursive: true });
  await writeFile(join(look, ".gitignore"), "*\n");
  await writeFile(join(look, name), checked.html);
  for (const picture of checked.pictures) await writeFile(join(look, picture.file), picture.bytes);
  const steps = checked.page.parts.flatMap(part => part.type === "steps" ? part.sections.flatMap(section => section.items) : []);
  return {
    template: checked.page.template, page: shown(join(look, name)),
    steps: steps.length, moves: steps.reduce((sum, step) => sum + step.moves.length, 0), pictures: checked.pictures.length,
    codeBytes: checked.codeBytes, pictureBytes: checked.pictures.reduce((sum, picture) => sum + picture.bytes.length, 0),
    warnings: problemLines(checked.warnings), played: false,
  };
}
