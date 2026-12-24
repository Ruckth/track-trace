/**
 * Turns a screen of the running app into the start of a design file: plain HTML,
 * one small style block, small pictures, and a `data-a` name on everything a
 * person can press. It is a start to change, not a copy of the app's code.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import sharp from "sharp";
import { DESIGN } from "../../shared/page-templates/design.generated";
import { TEMPLATE_LIMITS } from "../../shared/page-templates/limits";
import type { PageDevice, PageLanguage } from "../../shared/page-templates/types";
import { inputError } from "../ticket/errors";
import { doTaps, namesWhenReady } from "./take";
import { Screen, ScreenStop, startBrowser, type ScreenCopy } from "./screen";
import { loadStage, type PageStage } from "./stage-file";

/** The same sizes as the frames of the page, so nothing has to fit twice. */
const SIZE: Record<PageDevice, { width: number; height: number }> = { phone: { width: 390, height: 844 }, computer: { width: 960, height: 620 } };
const DESIGN_FILE = "design.html";
export type GrabOptions = { out: string; name: string; as?: string; device: PageDevice; lang: PageLanguage; taps: string[]; part?: string };

export async function grabScreen(address: string, options: GrabOptions, stage?: PageStage) {
  const { name, device } = options, folder = resolve(options.out), file = join(folder, DESIGN_FILE), size = SIZE[device];
  if (!/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(name)) throw inputError("INVALID_INPUT", `--name must be a short name such as "list": letters, numbers, "-" and "_"`);
  const old = existsSync(file) ? await readFile(file, "utf8") : "";
  // The agent may have changed that screen already.
  if (old.includes(`data-screen="${name}"`)) throw inputError("PAGE_FILES_EXIST", `${DESIGN_FILE} already has a screen "${name}". Choose another --name, or take that part out of the file first.`);
  const project = stage ?? await loadStage(), browser = await startBrowser();
  try {
    const url = await Screen.address(project, address, options.lang), as = options.as ?? project.personFor?.(url.pathname);
    const screen = await Screen.open(browser, project, { as, device, lang: options.lang }, size);
    await screen.go(url);
    await doTaps(screen, options.taps);
    await namesWhenReady(screen);
    const letter = String.fromCharCode(97 + (old.match(/<template data-screen/g)?.length ?? 0) % 26);
    const { copy, shot, pictures: found, warnings } = await screen.copy(letter, DESIGN.css, options.part);
    await mkdir(join(folder, ".look"), { recursive: true });
    await writeFile(join(folder, ".look/.gitignore"), "*\n");
    const pictures: { file: string; bytes: Buffer }[] = [];
    const known = await Promise.all([...new Set([...old.matchAll(/\{\{([^{}]+)\}\}/g)].map(match => match[1]))].map(async file => ({ file, bytes: await readFile(join(folder, file)).catch(() => Buffer.alloc(0)) })));
    for (const [index, { bytes, width, height }] of found.entries()) {
      const small = await sharp(bytes).rotate().resize(Math.ceil(width * 2), Math.ceil(height * 2), { fit: "cover", withoutEnlargement: true }).webp({ quality: 84 }).toBuffer().catch(() => Buffer.alloc(0));
      // The same wallpaper on every screen is one file.
      pictures.push(known.find(picture => small.length && picture.bytes.equals(small)) ?? { file: `${name}-${index + 1}.webp`, bytes: small });
    }
    const named = (text: string) => text.replace(/\{\{(\d+)\}\}/g, (_all, index: string) => pictures[Number(index)].bytes.length ? `{{${pictures[Number(index)].file}}}` : "");
    const part = `<style data-screen="${name}">\n${named(copy.css)}\n</style>\n<template data-screen="${name}">\n${named(copy.html)}\n</template>\n`;
    for (const picture of pictures) if (picture.bytes.length) await writeFile(join(folder, picture.file), picture.bytes);
    await writeFile(file, old + (old && !old.endsWith("\n") ? "\n" : "") + part);

    const seen = await screen.redraw(designPage(part, name, pictures), size);
    const different = options.part ? undefined : await differentPixels(shot, seen), look = join(folder, ".look", `grab-${name}.png`);
    await sharp({ create: { width: size.width * 2 + 10, height: size.height, channels: 3, background: "#888" } }).composite([{ input: await (options.part ? sharp(shot).resize(size.width, size.height, { fit: "inside" }) : flat(shot, size)).png().toBuffer(), left: 0, top: 0 }, { input: await flat(seen, size).png().toBuffer(), left: size.width + 10, top: 0 }]).png().toFile(look);
    const bytes = Buffer.byteLength(old + part), short = (path: string) => { const from = relative(process.cwd(), path); return from.startsWith("..") ? path : from; };
    if (bytes > TEMPLATE_LIMITS.designBytes) warnings.push(`${DESIGN_FILE} is ${Math.ceil(bytes / 1024)} KB now; the limit is ${TEMPLATE_LIMITS.designBytes / 1024} KB. Take one part with --part, or delete rows nobody needs`);
    return { file: short(file), screen: name, on: device, bytes, limit: TEMPLATE_LIMITS.designBytes, pictures: pictures.filter(picture => picture.bytes.length).map(picture => picture.file), names: copy.names, ...(different === undefined ? {} : { different }), look: short(look), warnings };
  } catch (error) {
    throw error instanceof ScreenStop ? inputError("PAGE_SCREEN_STOPPED", error.message) : error;
  } finally { await browser.close(); }
}

const flat = (picture: Buffer, { width, height }: { width: number; height: number }) => sharp(picture).resize(width, height, { fit: "fill" }).removeAlpha();

/** The design's screen alone, like the page shows it. */
function designPage(part: string, name: string, pictures: readonly { file: string; bytes: Buffer }[]) {
  const code = part.replace(/\{\{([^{}]+)\}\}/g, (_all, file: string) => `data:image/webp;base64,${pictures.find(picture => picture.file === file)!.bytes.toString("base64")}`);
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${DESIGN.css}</style>${code}<div id="app"></div><script>app.innerHTML='<div style="height:100%;overflow:auto"></div>';app.firstChild.append(document.querySelector('template[data-screen=${JSON.stringify(name)}]').content)</script>`;
}

/** How much of the screen looks different, in percent. */
export async function differentPixels(one: Buffer, other: Buffer) {
  const { width = 1, height = 1 } = await sharp(one).metadata();
  const [a, b] = await Promise.all([one, other].map(picture => flat(picture, { width, height }).raw().toBuffer()));
  let count = 0;
  for (let at = 0; at < a.length; at += 3) if (Math.max(Math.abs(a[at] - b[at]), Math.abs(a[at + 1] - b[at + 1]), Math.abs(a[at + 2] - b[at + 2])) > 24) count++;
  return Math.round(count / (a.length / 3) * 1000) / 10;
}
export type { ScreenCopy };
