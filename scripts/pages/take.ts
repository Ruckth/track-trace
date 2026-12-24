/**
 * Takes the pictures a content file asks for and measures every place. What was
 * taken stays in `.look/`, so changed words never open a browser again.
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import type { Browser } from "playwright";
import sharp from "sharp";
import { TAKEN_FOLDER, type Act, type Box, type PageDevice, type PageLanguage, type PerLanguage, type Taken } from "../../shared/page-templates/types";
import { TEMPLATE_LIMITS } from "../../shared/page-templates/limits";
import { looksOf } from "../../shared/page-templates/looks";
import { prepareTemplatePicture } from "../../shared/node/template-picture";
import { sha256Hex } from "../../shared/ticket-pages";
import { suggestion } from "../../shared/ticket-steps";
import { inputError } from "../ticket/errors";
import { checkoutRoot } from "../ticket/environment";
import { readText, textPlace } from "./find-text";
import { Screen, ScreenStop, startBrowser, type Measured, type ScreenMove } from "./screen";
import { loadStage, type PageStage } from "./stage-file";

type DraftMove = { act?: Act; picture?: string; target?: PerLanguage<string>; in?: PerLanguage<string>; value?: PerLanguage<string>; file?: string; taken?: PerLanguage<Taken> };
type DraftScreen = { as?: string; device: PageDevice; lang?: PageLanguage };
type DraftLook = DraftMove & { open?: string; tap?: PerLanguage<string>[] };
/** A problem of a Check knows its screen and whether it is solved. */
type DraftItem = { place?: string; status?: string };
type Draft = { screen?: DraftScreen; parts: { sections?: { items: { open?: string; moves: DraftMove[] }[] }[]; type?: string; places?: { id: string; screen?: DraftScreen }[] }[] };
/** `loose`: for each move, the places on its picture that are other ones each time. */
type Kept = { taken: Taken[]; warnings: string[]; loose?: Box[][] };
type Memory = Record<string, Kept>;
type Asked = { at: string; move: DraftMove };
/** One screen that is opened, and what happens there. A place that a part looks at is one thing, after `taps`. */
type Visit = { open: string; at: string; moves: Asked[]; screen?: DraftScreen; look?: { side: string; taps: PerLanguage<string>[]; solved: boolean } };

/** Raise it when the same instructions give other pictures or places than before. */
const TOOL = 1;
const SAMPLES = ["slip", "screen", "counter"];
const NAMES_SHOWN = 70;
const STOPPED = "stopped.jpg";
const text = new TextEncoder();
const keyOf = async (...parts: unknown[]) => (await sha256Hex(text.encode(JSON.stringify([TOOL, ...parts])))).slice(0, 24);

/** What is written for one language, or for both. */
function inLanguage(at: string, words: PerLanguage<string> | undefined, language: PageLanguage) {
  if (words === undefined || typeof words === "string") return words?.trim();
  const own = words[language];
  if (own === undefined) throw new ScreenStop(`${at}: needs "${language}" too, because the pictures are taken in ${language === "th" ? "Thai" : "English"}`);
  return own.trim();
}

/** The moves that need the app, one list per opened screen, and the ones that need words found on an own picture. */
function wanted(draft: Draft) {
  const visits: Visit[] = [], words: (Asked & { picture: string })[] = [];
  draft.parts.forEach((part, p) => part.sections?.forEach((section, s) => section.items.forEach((step, i) => {
    const at = `parts[${p}].sections[${s}].items[${i}]`;
    if (step.open !== undefined) visits.push({ open: step.open, at: `${at}.open`, moves: [] });
    let own: string | undefined;
    step.moves.forEach((move, m) => {
      own = move.picture ?? own;
      if (move.target === undefined && move.file === undefined) return;
      const asked = { at: `${at}.moves[${m}]`, move };
      if (own !== undefined) words.push({ ...asked, picture: own }); else visits[visits.length - 1].moves.push(asked);
    });
  })));
  draft.parts.forEach((part, p) => looksOf<DraftLook, DraftItem>(part).forEach(({ at: inside, side, look: move, item }) => {
    const at = `parts[${p}]${inside}`;
    if (move.target === undefined) return;
    if (move.picture !== undefined) words.push({ at, move, picture: move.picture });
    else visits.push({ open: move.open!, at: `${at}.open`, moves: [{ at, move }], screen: part.places?.find(place => place.id === item.place)?.screen, look: { side, taps: move.tap ?? [], solved: part.type === "heat" && item.status !== "planned" } });
  }));
  return { visits: visits.filter(visit => visit.moves.length), words };
}

async function photo(at: string, name: string, folder: string) {
  if (name.startsWith("sample:")) {
    const sample = name.slice(7);
    if (!SAMPLES.includes(sample)) throw new ScreenStop(`"${name}" is not a sample photo.${suggestion(sample, SAMPLES)}`);
    return { name: `${sample}.png`, bytes: await readFile(join(checkoutRoot(), "scripts/pages/samples", `${sample}.png`)) };
  }
  const path = join(folder, name);
  if (name.split(/[\\/]/).includes("..") || !/\.(png|jpe?g|webp)$/i.test(name) || !existsSync(path)) throw new ScreenStop(`"${name}" is not a PNG, JPEG or WebP photo next to the content file. Sample photos: ${SAMPLES.map(sample => `sample:${sample}`).join(", ")}`);
  return { name: `photo${extname(name).toLowerCase()}`, bytes: await readFile(path) };
}

/** The pixels of one place before the action, small enough to travel with the page. */
async function placeBefore(shot: Buffer, [left, top, width, height]: Box) {
  const { width: w, height: h } = await sharp(shot).metadata(), at = (value: number, size: number) => Math.round(value / 100 * size);
  const area = { left: Math.min(w - 1, at(left, w)), top: Math.min(h - 1, at(top, h)), width: Math.max(1, at(width, w)), height: Math.max(1, at(height, h)) };
  area.width = Math.min(area.width, w - area.left);
  area.height = Math.min(area.height, h - area.top);
  const small = await sharp(shot).extract(area).webp({ quality: 88, effort: 6 }).toBuffer();
  const data = `data:image/webp;base64,${small.toString("base64")}`;
  return data.length <= TEMPLATE_LIMITS.was ? data : undefined;
}

const inPhoto = "missing:";
/** The words on an own picture, by the picture itself. */
const wordsKey = async (move: DraftMove, name: string, file: string) => await keyOf("text", name, move.act ?? "look", await sha256Hex(new Uint8Array(await readFile(file))));

type Work = { visit: Visit; key: string; moves: ScreenMove[]; taps: string[]; lang: PageLanguage; both: boolean; /** Why it cannot be done now: a photo is not there. */ stop?: string };
/** A page in two languages shows the app in both, unless it names one. */
const languagesOf = (screen: DraftScreen | undefined, languages: readonly PageLanguage[]) => screen?.lang ? [screen.lang] : languages;

/** Every screen to open, once per language, with the name it is remembered by. */
async function screensOf(draft: Draft, visits: Visit[], folder: string, languages: readonly PageLanguage[], stops: string[]) {
  const all: Work[] = [];
  for (const lang of ["th", "en"] as const) for (const visit of visits) {
    const screen = visit.screen ?? draft.screen!, wantedIn = languagesOf(screen, languages);
    if (!wantedIn.includes(lang)) continue;
    try {
      const moves: ScreenMove[] = [], photos: unknown[] = [];
      let stop: string | undefined;
      for (const { at, move } of visit.moves) {
        const words = { act: move.act ?? "look", target: inLanguage(`${at}.target`, move.target, lang), in: inLanguage(`${at}.in`, move.in, lang), value: typeof move.value === "object" ? inLanguage(`${at}.value`, move.value, lang) : move.value };
        const file = move.file === undefined ? undefined : await photo(at, move.file, folder).catch((error: unknown) => {
          if (!(error instanceof ScreenStop)) throw error;
          stop ??= `${at}: ${error.message}`;
          return undefined;
        });
        moves.push({ ...words, ...(file ? { file } : {}) });
        photos.push([words, file ? await sha256Hex(new Uint8Array(file.bytes)) : move.file && inPhoto + move.file]);
      }
      const taps = (visit.look?.taps ?? []).map((tap, index) => inLanguage(`${visit.moves[0].at}.tap[${index}]`, tap, lang)!);
      // The picture of a problem is a record: what is asked for after the fix never takes its place.
      const key = await keyOf("screen", screen.as ?? "", screen.device, lang, visit.open, photos, ...(visit.look ? [visit.look.side, taps] : []));
      all.push({ visit, key, moves, taps, lang, both: wantedIn.length > 1, ...(stop ? { stop } : {}) });
    } catch (error) { if (error instanceof ScreenStop) stops.push(error.message); else throw error; }
  }
  return all;
}

/**
 * Puts the pictures of a published page back where `takePictures` keeps them, and takes
 * the measured places out of its content file. So the next check takes nothing again.
 * `missing`: photos that were attached on a screen. The page never had them.
 */
export async function rememberTaken(source: string, folder: string, look: string, languages: readonly PageLanguage[]) {
  const draft = JSON.parse(source) as Draft, { visits, words } = wanted(draft), memory: Memory = {}, missing = new Set<string>();
  for (const { at, move, picture } of words) {
    const name = inLanguage(at, move.target, languagesOf(draft.screen, languages)[0])!.slice(5).trim();
    if (move.taken) memory[await wordsKey(move, name, join(folder, ...picture.split("/")))] = { taken: [move.taken as Taken], warnings: [] };
  }
  for (const { visit, key, lang, both } of await screensOf(draft, visits, folder, languages, [])) {
    const taken = visit.moves.map(({ move }) => both ? (move.taken as Partial<Record<PageLanguage, Taken>> | undefined)?.[lang] : move.taken as Taken | undefined);
    if (taken.every(item => item !== undefined)) memory[key] = { taken, warnings: [] };
    for (const { move } of visit.moves) if (move.file && !move.file.startsWith("sample:") && !existsSync(join(folder, move.file))) missing.add(move.file);
  }
  for (const { move } of [...words, ...visits.flatMap(visit => visit.moves)]) delete move.taken;
  await mkdir(look, { recursive: true });
  await writeFile(join(look, "taken.json"), JSON.stringify(memory));
  return { source: JSON.stringify(draft), missing: [...missing] };
}

/** A pixel is another one from this difference in a colour on; compression alone stays below it. */
const OTHER = 40;
/** So many other pixels are a change somebody can see: less than one letter on a phone. */
const SEEN = 30;

/** Whether two pictures of the same move show the same thing to a reader. */
async function sameLook(look: string, before: Taken, now: Taken, loose: readonly Box[]) {
  if ((before.act ?? "") !== (now.act ?? "") || before.spot.some((value, index) => Math.abs(value - now.spot[index]) > 1)) return false;
  if (before.picture === now.picture) return true;
  const [a, b] = await Promise.all([before, now].map(item => sharp(join(look, item.picture)).removeAlpha().raw().toBuffer({ resolveWithObject: true })));
  const { width, height } = a.info;
  if (width !== b.info.width || height !== b.info.height) return false;
  const skip = new Uint8Array(width * height);
  for (const [left, top, wide, high] of loose) {
    const from = Math.floor(left / 100 * width), to = Math.ceil((left + wide) / 100 * width);
    for (let y = Math.floor(top / 100 * height); y < Math.min(height, Math.ceil((top + high) / 100 * height)); y++) skip.fill(1, y * width + from, y * width + Math.min(width, to));
  }
  let other = 0;
  for (let at = 0; at < skip.length; at++) {
    if (skip[at]) continue;
    const p = at * 3;
    if (Math.max(Math.abs(a.data[p] - b.data[p]), Math.abs(a.data[p + 1] - b.data[p + 1]), Math.abs(a.data[p + 2] - b.data[p + 2])) > OTHER && ++other > SEEN) return false;
  }
  return true;
}

/** `changed`: after a retake, the moves whose picture is another one now. */
export type TakeResult = { source: string; warnings: { at: string; problem: string }[]; took: number; changed?: string[] };

/**
 * Fills in `taken` for every move that names a target. `look` is the folder that
 * keeps the pictures between two runs. `retake` opens every screen again and keeps
 * the old picture where nothing changed for a reader.
 */
export async function takePictures(source: string, folder: string, look: string, options: { stage?: PageStage; browser?: () => Promise<Browser>; languages: readonly PageLanguage[]; retake?: boolean }): Promise<TakeResult> {
  const draft = JSON.parse(source) as Draft, { visits, words } = wanted(draft);
  if (!visits.length && !words.length) return { source, warnings: [], took: 0, ...(options.retake ? { changed: [] } : {}) };
  const memoryFile = join(look, "taken.json"), pictures = join(look, TAKEN_FOLDER);
  let memory: Memory = {};
  try { memory = JSON.parse(await readFile(memoryFile, "utf8")) as Memory; } catch { /* Nothing was taken yet. */ }
  const complete = (kept: Kept | undefined, moves: number) => kept?.taken.length === moves && kept.taken.every(item => !item.picture.startsWith(`${TAKEN_FOLDER}/`) || existsSync(join(look, item.picture)));
  const used: Memory = {}, stops: string[] = [], warnings: TakeResult["warnings"] = [];
  let took = 0;
  await rm(join(look, STOPPED), { force: true });
  const languages = languagesOf(draft.screen, options.languages), changed = new Set<string>();
  const fill = (moves: Asked[], kept: Kept, lang?: PageLanguage) => {
    moves.forEach(({ move }, index) => { move.taken = lang ? { ...move.taken as Partial<Record<PageLanguage, Taken>>, [lang]: kept.taken[index] } : kept.taken[index]; });
    for (const problem of kept.warnings) warnings.push({ at: (lang ? `${lang} ` : "") + moves[0].at.replace(/\.moves\[\d+\]$/, ""), problem });
  };

  for (const { at, move, picture } of words) {
    const file = join(folder, ...picture.split("/")), name = inLanguage(at, move.target, languages[0])!.slice(5).trim(), act = move.act ?? "look", key = await wordsKey(move, name, file);
    try {
      if (!complete(memory[key], 1)) {
        const box = textPlace(name, await readText(file, name)), pad = (value: number, size: number, by: number) => [Math.max(0, value - by), Math.min(100, value + size + by)];
        const [left, right] = pad(box[0], box[2], 2), [top, bottom] = pad(box[1], box[3], 0.9), round = (value: number) => Math.round(value * 100) / 100;
        memory[key] = { taken: [{ picture, spot: [round(left), round(top), round(right - left), round(bottom - top)], ...(act === "type" || act === "copy" ? { on: box } : {}) }], warnings: [] };
      }
      used[key] = { ...memory[key], taken: [{ ...memory[key].taken[0], picture }] };
      fill([{ at, move }], used[key]);
    } catch (error) { if (error instanceof ScreenStop) stops.push(`${at}: ${error.message}`); else throw error; }
  }

  if (visits.length) {
    const screenOf = (visit: Visit) => visit.screen ?? draft.screen!;
    const work: Work[] = [];
    for (const screen of await screensOf(draft, visits, folder, options.languages, stops)) {
      const { visit, key, moves, lang, both, stop } = screen, kept = memory[key];
      // The record of a problem is never taken again.
      const again = options.retake && !stop && visit.look?.side !== "before";
      if (complete(kept, moves.length) && !again) { used[key] = kept; fill(visit.moves, kept, both ? lang : undefined); }
      else if (stop) stops.push(stop); else work.push(screen);
    }
    if (work.length) {
      const stage = options.stage ?? await loadStage();
      await mkdir(pictures, { recursive: true });
      const browser = await (options.browser ?? startBrowser)(), open = new Map<string, Screen>(), saved = new Map<string, Promise<string>>();
      /** Encoding goes on beside the browser. The same screen is stored once. */
      let standing = "";
      const save = (shot: Buffer) => {
        const id = createHash("sha256").update(shot).digest("hex");
        const name = saved.get(id) ?? (async () => {
          const { bytes, type } = await prepareTemplatePicture(new Uint8Array(shot));
          const path = `${TAKEN_FOLDER}/${(await sha256Hex(bytes)).slice(0, 16)}.${type === "image/avif" ? "avif" : "webp"}`;
          await writeFile(join(look, path), bytes);
          return path;
        })();
        saved.set(id, name);
        return name;
      };
      try {
        for (const { visit, key, moves, taps, lang, both } of work) {
          let at = visit.at, page: Screen | undefined;
          const screen = screenOf(visit);
          try {
            const url = await Screen.address(stage, visit.open, lang), as = screen.as ?? stage.personFor?.(url.pathname), who = `${as ?? ""} ${screen.device} ${lang}`;
            page = open.get(who) ?? await Screen.open(browser, stage, { as, device: screen.device, lang });
            open.set(who, page);
            // Only looking changes nothing, so the next problem on the same screen needs no new visit.
            const here = visit.look ? JSON.stringify([who, visit.open, taps]) : "";
            if (!here || here !== standing) {
              standing = "";
              await page.go(url);
              if (taps.length) { at = `${visit.moves[0].at}.tap`; await doTaps(page, taps, folder); }
            }
            standing = here;
            const measured: Measured[] = [];
            for (const [index, move] of moves.entries()) {
              at = visit.moves[index].at;
              measured.push(await page.perform(move));
            }
            const taken = await Promise.all(measured.map(async ({ act, shot, spot, on, from, before }, index): Promise<Taken> => {
              const was = before && on ? await placeBefore(before, on) : undefined;
              return { picture: await save(shot), spot, ...(act === moves[index].act ? {} : { act }), ...(on ? { on } : {}), ...(from ? { from } : {}), ...(was ? { was } : {}) };
            }));
            const old = options.retake && complete(memory[key], moves.length) ? memory[key] : undefined, loose = measured.map(item => item.loose);
            if (old) for (const [index, now] of taken.entries()) {
              if (await sameLook(look, old.taken[index], now, [...loose[index], ...old.loose?.[index] ?? []])) { taken[index] = old.taken[index]; loose[index] = old.loose?.[index] ?? loose[index]; }
              else changed.add(visit.moves[index].at);
            } else for (const { at } of visit.moves) changed.add(at);
            used[key] = { taken, warnings: [...new Set(measured.flatMap(item => item.warnings))], loose };
            fill(visit.moves, used[key], both ? lang : undefined);
            took += moves.length;
            if (visit.look?.side === "before" && visit.look.solved) warnings.push({ at: visit.moves[0].at, problem: "was taken just now, but the problem is not \"planned\" any more. Look at the sheet: does it still show the problem?" });
          } catch (error) {
            if (!(error instanceof ScreenStop)) throw error;
            standing = "";
            let more = "";
            if (page && at !== visit.at) {
              const { names } = await page.listed();
              more = `\n    on the screen now: ${names.slice(0, NAMES_SHOWN).join(" | ")}${names.length > NAMES_SHOWN ? ` | and ${names.length - NAMES_SHOWN} more` : ""}`;
              if (!stops.length) await writeFile(join(look, STOPPED), await sharp(await page.stopped()).resize({ width: 500, withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer());
            }
            stops.push(`${at}${both ? ` (${lang})` : ""}: ${error.message}${more}`);
          }
        }
        await Promise.allSettled(saved.values());
      } finally {
        await Promise.all([...open.values()].map(page => page.close()));
        if (!options.browser) await browser.close();
      }
    }
  }

  await mkdir(look, { recursive: true });
  // After a stop the other screens stay, so the next run only takes what is new.
  const keep = stops.length ? { ...memory, ...used } : used;
  await writeFile(memoryFile, JSON.stringify(keep));
  if (!stops.length && existsSync(pictures)) {
    const names = new Set(Object.values(keep).flatMap(kept => kept.taken.map(item => item.picture)));
    for (const file of await readdir(pictures)) if (!names.has(`${TAKEN_FOLDER}/${file}`)) await rm(join(pictures, file));
  }
  if (stops.length) {
    throw inputError("PAGE_SCREEN_STOPPED", `The pictures stopped at ${stops.length === 1 ? "this place" : `these ${stops.length} places`}:\n${stops.map(stop => `  ${stop}`).join("\n")}${existsSync(join(look, STOPPED)) ? `\n  picture: ${join(look, STOPPED)}` : ""}`);
  }
  return { source: JSON.stringify(draft), warnings, took, ...(options.retake ? { changed: [...changed] } : {}) };
}

/** Every name, once the screen has loaded. */
export async function namesWhenReady(screen: Screen) {
  // The first names can come a moment after the page.
  let listed = await screen.listed();
  for (let tries = 0; tries < (listed.names.length ? 20 : 80) && listed.names.length < 3; tries++) { await new Promise(done => setTimeout(done, 250)); listed = await screen.listed(); }
  if (!listed.names.length) throw new ScreenStop("this screen shows nothing yet. Is the app still starting? Try again");
  // A part that loads later must not be missing.
  for (let tries = 0, before = ""; tries < 10 && before !== JSON.stringify(listed); tries++) {
    before = JSON.stringify(listed);
    await new Promise(done => setTimeout(done, 300));
    await screen.settle();
    listed = await screen.listed();
  }
  return listed;
}

/** What stands in `--tap`: press something, type into a field, or attach a photo. */
export async function doTaps(screen: Screen, taps: readonly string[], folder = process.cwd()) {
  for (const target of taps) {
    const [, field, value] = /^(field:[^=]+)=([\s\S]*)$/.exec(target) ?? [];
    await screen.perform(target.startsWith("file:") ? { act: "attach", file: await photo("--tap", target.slice(5), folder) } : field ? { act: "type", target: field, value } : { act: "tap", target });
  }
}

/** The names on one screen, ready to copy into a page file. */
export async function screenNames(address: string, options: { as?: string; device: PageDevice; lang: PageLanguage; taps: string[] }, stage?: PageStage) {
  const project = stage ?? await loadStage(), browser = await startBrowser();
  try {
    const url = await Screen.address(project, address, options.lang), as = options.as ?? project.personFor?.(url.pathname);
    const screen = await Screen.open(browser, project, { as, device: options.device, lang: options.lang });
    await screen.go(url);
    await doTaps(screen, options.taps);
    const listed = await namesWhenReady(screen);
    return { address: url.pathname + url.search, ...(as ? { as } : {}), device: options.device, lang: options.lang, scenes: Object.keys(project.scenes ?? {}), groups: listed.groups };
  } catch (error) {
    throw error instanceof ScreenStop ? inputError("PAGE_SCREEN_STOPPED", error.message) : error;
  } finally { await browser.close(); }
}
