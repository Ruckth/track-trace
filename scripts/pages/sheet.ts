/** One picture with every move and its marks, so an agent looks once and not once per step. */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import sharp, { type OverlayOptions } from "sharp";
import { heatOrder } from "../../shared/page-templates/heat";
import { plainText } from "../../shared/page-templates/html";
import { TALL } from "../../shared/page-templates/limits";
import type { Box, PageLanguage, TemplatePage, View, Words } from "../../shared/page-templates/types";

type Picture = { name: string; bytes: Uint8Array; width: number; height: number };
const TALL_WIDTH = 260, WIDE_WIDTH = 528, GAP = 8, LABEL = 82, SHEET_WIDTH = 5 * TALL_WIDTH + 4 * GAP;
/** More than this is too small to judge on one picture. */
const PER_SHEET = 20;
/** A longer part goes on in the next column. */
const COLUMN = 1400, CUT_AGAIN = 40, COLUMNS = 4;

const escape = (text: string) => text.replace(/[&<>]/g, letter => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[letter]!);
const one = (words: Words | undefined, language: PageLanguage) => plainText(words === undefined ? "" : typeof words === "string" ? words : words[language] ?? words.th ?? words.en ?? "");

/** The words in at most `most` lines; Thai vowels above and below take no room, and Thai breaks anywhere. */
function wrapped(text: string, width: number, most: number) {
  const fits = Math.floor(width / 7.2), found: string[] = [];
  let letters: string[] = text.match(/\P{M}\p{M}*/gu) ?? [];
  while (letters.length > fits && found.length < most - 1) {
    const space = letters.lastIndexOf(" ", fits), at = space > fits / 2 ? space : fits;
    found.push(letters.slice(0, at).join(""));
    letters = letters.slice(letters[at] === " " ? at + 1 : at);
  }
  return [...found, letters.length > fits ? `${letters.slice(0, fits - 1).join("")}…` : letters.join("")];
}

function marks({ spot, on, from }: View, width: number, height: number, [label, words]: readonly [string, string]) {
  const frame = ([left, top, wide, high]: Box, colour: string, line: number, more = "") =>
    `<rect x="${left * width / 100}" y="${top * height / 100}" width="${wide * width / 100}" height="${high * height / 100}" rx="4" fill="none" stroke="${colour}" stroke-width="${line}" ${more}/>`;
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height + LABEL}">${frame(spot, "#e11d48", 3)}${on ? frame(on, "#2563eb", 1.5) : ""}${from ? frame(from, "#e11d48", 1.5, 'stroke-dasharray="4 3"') : ""}${lines(width, height, label, words)}</svg>`);
}
const lines = (width: number, height: number, label: string, more: string) => `<rect y="${height}" width="${width}" height="${LABEL}" fill="#111827"/><g font-family="Thonburi,Noto Sans Thai,Helvetica,Arial,sans-serif"><text x="7" y="${height + 19}" font-size="14" fill="#fff">${escape(wrapped(label, width, 1)[0])}</text>${wrapped(more, width, 3).map((line, index) => `<text x="7" y="${height + 38 + index * 17}" font-size="12.5" fill="#cbd5e1">${escape(line)}</text>`).join("")}</g>`;
const words = (width: number, height: number, label: string, more: string) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height + LABEL}">${lines(width, height, label, more)}</svg>`);

type Cell = { input: Buffer; width: number; height: number; /** Stands beside the cell before it. */ beside?: boolean };
async function putTogether(cells: readonly Cell[], file: string, most = SHEET_WIDTH) {
  const placed: OverlayOptions[] = [];
  let left = 0, top = 0, row = 0, widest = 0;
  for (const [index, { input, width, height }] of cells.entries()) {
    const next = cells[index + 1];
    if (left && left + width + (next?.beside ? GAP + next.width : 0) > most) { left = 0; top += row + GAP; row = 0; }
    placed.push({ input, left, top });
    left += width + GAP;
    row = Math.max(row, height);
    widest = Math.max(widest, left - GAP);
  }
  await writeFile(file, await sharp({ create: { width: widest, height: top + row, channels: 3, background: "#6b7280" } }).composite(placed).jpeg({ quality: 82 }).toBuffer());
}

/** Every screen of the live design, with its name. */
export async function drawDesignSheet(page: TemplatePage, shots: readonly { screen: string; choice?: string; picture: Buffer }[], folder: string) {
  const design = page.parts.find(part => part.type === "design");
  if (design?.type !== "design" || !shots.length) return [];
  const cells = await Promise.all(shots.map(async ({ screen, choice, picture }) => {
    const { on, name } = design.screens[screen], width = on === "phone" ? TALL_WIDTH : WIDE_WIDTH, size = await sharp(picture).metadata(), height = Math.round(width * size.height! / size.width!);
    const input = await sharp(picture).resize(width, height).extend({ bottom: LABEL, background: "#111827" }).composite([{ input: words(width, height, choice ? `${screen} · ${choice}` : screen, one(name, page.languages[0])) }]).png().toBuffer();
    return { input, width, height: height + LABEL };
  }));
  await putTogether(cells, join(folder, "design.jpg"));
  return ["design.jpg"];
}

/** Parts that are words more than pictures, as a phone shows them, in columns. */
export async function drawWordsSheet(shots: readonly Buffer[], folder: string) {
  const cells: Cell[] = [];
  for (const shot of shots) {
    const { width, height } = await sharp(shot).metadata();
    // A little of the end stands at the top of the next column, so no line is lost in the cut.
    for (let top = 0; top === 0 || top + CUT_AGAIN < height!; top += COLUMN - CUT_AGAIN) {
      const tall = Math.min(COLUMN, height! - top);
      cells.push({ input: await sharp(shot).extract({ left: 0, top, width: width!, height: tall }).png().toBuffer(), width: width!, height: tall });
    }
  }
  const files: string[] = [];
  for (let start = 0; start < cells.length; start += COLUMNS) {
    const file = files.length ? `words-${files.length + 1}.jpg` : "words.jpg";
    await putTogether(cells.slice(start, start + COLUMNS), join(folder, file), COLUMNS * (390 + GAP));
    files.push(file);
  }
  return files;
}

/** Red: what the reader looks at. Blue: what changes. Dashed: the choice before. Below: the words of the page. */
export async function drawSheets(page: TemplatePage, pictures: readonly Picture[], folder: string) {
  const steps = page.parts.flatMap(part => part.type === "steps" ? part.sections.flatMap(section => section.items) : []);
  // First the whole page in Thai, then the English pictures when they are other ones.
  const inEnglish = steps.some(step => step.moves.some(move => move.english));
  const moves: { move: View; words: string; label: string; beside?: boolean }[] = page.languages.filter((language, index) => index === 0 || inEnglish).flatMap(language => steps.flatMap((step, index) => step.moves.map((move, at) => {
    const view = language === "en" && move.english || move;
    return { move: view, words: at < step.moves.length - 1 || step.result === undefined ? one(step.do, language) : `→ ${one(step.result, language)}`, label: `${index + 1}${step.moves.length > 1 ? "abcd"[at] : ""} ${view.act}${move.say === undefined ? "" : ` · ${one(move.say, language)}`}` };
  })));
  // A problem stands next to its fix.
  const problems = page.parts.flatMap(part => part.type === "heat" ? heatOrder(part) : []), language = page.languages[0];
  problems.forEach((item, index) => {
    const label = `${index + 1} ${one(item.label, language)} · ${item.level}`;
    moves.push({ move: item.before, words: one(item.problem, language), label });
    if (item.after) moves.push({ move: item.after, words: one(item.fix, language), label: `→ ${item.status}` });
  });
  // One place for each answer, with what the page says about it.
  for (const part of page.parts) if (part.type === "help") for (const { ask, answer, open, look } of part.items) if (look) moves.push({ move: look, words: one(answer ?? open?.ask, language), label: one(ask, language) });
  // The same fact in both systems, side by side.
  for (const part of page.parts) if (part.type === "pairs") for (const item of part.cases) for (const fact of item.facts) {
    let beside = false;
    [fact.here, fact.there].forEach((side, index) => {
      if ("none" in side) return;
      moves.push({ move: side, words: one(side.shows, language), label: `${one(item.name, language)} · ${one(fact.label, language)} · ${one(part.sides[index], language)}`, beside });
      beside = true;
    });
  }
  const files: string[] = [];
  for (let start = 0; start < moves.length; start += PER_SHEET) {
    const cells = await Promise.all(moves.slice(start, start + PER_SHEET).map(async ({ move, label, words, beside }) => {
      const picture = pictures.find(item => item.name === move.picture)!, tall = picture.height > picture.width * TALL;
      const width = tall ? TALL_WIDTH : WIDE_WIDTH, height = Math.round(width * picture.height / picture.width);
      const input = await sharp(picture.bytes).resize(width, height).extend({ bottom: LABEL, background: "#111827" }).composite([{ input: marks(move, width, height, [label, words]) }]).png().toBuffer();
      return { input, width, height: height + LABEL, beside };
    }));
    const file = files.length ? `sheet-${files.length + 1}.jpg` : "sheet.jpg";
    await putTogether(cells, join(folder, file));
    files.push(file);
  }
  return files;
}
