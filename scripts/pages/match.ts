/**
 * Reads the two exports of a `match`. Only the columns the content file names are taken; everything else in an
 * export, such as a person's name, never leaves this function. Amounts are whole satang from the first moment.
 */
import { lstat, readFile, realpath } from "node:fs/promises";
import { basename, join, sep } from "node:path";
import { TEMPLATE_LIMITS as LIMIT } from "../../shared/page-templates/limits";
import { baht, kindOf } from "../../shared/page-templates/match";
import type { MatchFile, MatchRead, MatchRow, MatchSide, PageProblem } from "../../shared/page-templates/types";
import { suggestion } from "../../shared/ticket-steps";

/** A file that cannot be used as it is, in the words of the person who has to change it. */
export class MatchStop extends Error {}

/** UTF-8, Excel's UTF-16, or the old Thai encoding. A wrong guess shows at once, because the named column is then not there. */
export function decodeText(bytes: Uint8Array) {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b || bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new MatchStop("is an Excel file. Save it as CSV first");
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return new TextDecoder("windows-874").decode(bytes); }
}

/**
 * Every line that has something in it, with its number in the file. Quoted fields keep their commas and line breaks.
 * A quote in the wrong place stops: read on, it would swallow whole rows, and the rest would seem to agree.
 */
export function parseCsv(text: string, separator: string, most = Infinity) {
  const rows: { line: number; cells: string[] }[] = [];
  let cells: string[] = [], cell = "", quoted = false, closed = false, line = 1, start = 1;
  const endRow = () => {
    cells.push(cell);
    if (cells.some(value => value.trim())) rows.push({ line: start, cells });
    cells = []; cell = ""; closed = false; start = line;
  };
  for (let at = 0; at < text.length && rows.length < most; at++) {
    const letter = text[at];
    if (quoted) {
      if (letter === '"') { if (text[at + 1] === '"') { cell += '"'; at++; } else { quoted = false; closed = true; } continue; }
      if (letter === "\n") line++;
      cell += letter;
    } else if (letter === '"' && !cell.trim()) { quoted = true; cell = ""; }
    else if (letter === separator) { cells.push(cell); cell = ""; closed = false; }
    else if (letter === "\n" || letter === "\r") { if (letter === "\r" && text[at + 1] === "\n") at++; line++; endRow(); }
    else if (closed) { if (letter.trim()) throw new MatchStop(`line ${line} has text after a closing quote. Is a quote missing or too many?`); }
    else cell += letter;
  }
  if (quoted) throw new MatchStop(`has a quote that never ends, from line ${start}`);
  if (rows.length < most && (cell || cells.length)) endRow();
  return rows;
}

const tidy = (text: string) => text.normalize("NFC").replace(/[\s\u00a0\u200b\ufeff]+/g, " ").trim();

/** A dot with three digits behind it is 1.50 in one country and 1,500 in another. */
const UNCLEAR = /^\(?[-−]?\d{1,3}\.\d{3}\)?$/;
/** Satang, or undefined when it is no amount. "-" is how a book writes nothing. */
export function satang(text: string): number | undefined {
  const plain = tidy(text).replace(/฿|บาท|THB|baht| /gi, "");
  if (plain === "-") return 0;
  const [, open, minus, whole, part = "", close] = /^(\()?([-−])?(\d+|\d{1,3}(?:,\d{3})+)(?:\.(\d+))?(\))?$/.exec(plain) ?? [];
  if (whole === undefined || UNCLEAR.test(plain) || !!open !== !!close || /[1-9]/.test(part.slice(2))) return undefined;
  const size = Number(whole.replace(/,/g, "")) * 100 + Number(part.slice(0, 2).padEnd(2, "0"));
  if (!Number.isSafeInteger(size)) return undefined;
  return size && (open || minus) ? -size : size;
}

type Entry = { amount: number; name: string; note: string; times: number };
type Side = { entries: Map<string, Entry>; skipped: number; warnings: string[]; /** Rows that have a number, so they can have a partner. */ named: number };
/** The word of a line that adds up the others. */
const TOTAL = /^(?:ยอด)?รวม(?:ยอด|เงิน)?(?:ทั้งสิ้น|ทั้งหมด)?\s*:?$|^(?:ทั้งสิ้น|ทั้งหมด)$|^(?:grand |sub[ -]?)?totals?\s*:?$/i;
/** It may also say of what: "รวมวันที่ 1/12". Then only the sum can tell. */
const TOTAL_OF = /^(?:ยอด)?รวม|^(?:grand |sub[ -]?)?totals?(?![\p{L}\p{M}])/iu;
/** R-12 and R-7 look alike; "Bangkok" does not. */
const shape = (text: string) => text.replace(/\p{L}[\p{L}\p{M}]*/gu, "A").replace(/\d+/g, "9");
/** The two halves of 1,234.50. */
const HEAD_HALF = /^\(?[-−]?\d{1,3}$/, TAIL_HALF = /^\d{3}(\.\d+)?\)?$/;
const bare = (text: string) => tidy(text).replace(/฿|บาท|THB|baht| /gi, "");/** What may be said about a cell that is no amount. Anything else could be a person in the wrong column. */
const SAFE = /^[\d.,()฿]{1,20}\p{L}?$/u;
/** A head further down than this is not a head. Exports often start with the name of the shop. */
const HEAD_LINES = 20;
const list = (names: readonly string[]) => names.slice(0, 20).join(", ") + (names.length > 20 ? " …" : "");

/** Says which file a stop is about. */
function named<T>(name: string, run: () => T) {
  try { return run(); } catch (error) { if (error instanceof MatchStop) error.message = `${name} ${error.message}`; throw error; }
}

/** The columns this part names, and their lines. */
function table(name: string, text: string, spec: MatchFile) {
  const wanted = [...new Set([spec.key, spec.amount, spec.name, spec.note, ...Object.keys(spec.skip ?? {})].filter((item): item is string => !!item).map(tidy))];
  // What the file has is only said from its first line with several cells. Further down it could be a person.
  let best: { found: number; cells: string[] } = { found: 0, cells: [] }, broken: MatchStop | undefined;
  /** With a separator that is not the one of this file, quotes seem to stand anywhere. */
  const first = (separator: string) => { try { return parseCsv(text, separator, HEAD_LINES); } catch (error) { if (!(error instanceof MatchStop)) throw error; broken ??= error; return []; } };
  for (const separator of [",", ";", "\t"]) for (const [index, { cells }] of first(separator).filter((row, at, all) => row.cells.filter(value => value.trim()).length > 1 || all.length === 1 && !at).entries()) {
    const names = cells.map(tidy), found = wanted.filter(column => names.includes(column)).length;
    if (!index && found > best.found) best = { found, cells: names };
    if (found < wanted.length) continue;
    const double = wanted.find(column => names.indexOf(column) !== names.lastIndexOf(column));
    if (double) throw new MatchStop(`${name} has the column "${double}" twice. Give one of them another name`);
    const rows = named(name, () => parseCsv(text, separator, LIMIT.matchLines + HEAD_LINES + 1)), head = rows.findIndex(row => row.cells.map(tidy).join("\n") === names.join("\n"));
    if (rows.length - head - 1 > LIMIT.matchLines) throw new MatchStop(`${name} has more than ${LIMIT.matchLines.toLocaleString("en")} rows`);
    return { names, separator, rows: rows.slice(head + 1) };
  }
  if (broken && !best.found) throw new MatchStop(`${name} ${broken.message}`);
  if (!best.found) throw new MatchStop(`${name} has none of the columns ${wanted.map(column => `"${column}"`).join(", ")} in its first ${HEAD_LINES} lines. Is the line with the names of the columns there?`);
  const there = best.cells.filter(Boolean), missing = wanted.find(column => !there.includes(column))!;
  throw new MatchStop(`${name} has no column "${missing}".${suggestion(missing, there)} It has: ${list(there)}`);
}

function side(name: string, text: string, spec: MatchFile, place: "here" | "there"): Side {
  const { names, separator, rows } = table(name, text, spec), at = (column: string | undefined) => column === undefined ? -1 : names.indexOf(tidy(column));
  const key = at(spec.key), amount = at(spec.amount), title = at(spec.name), note = at(spec.note), skip = Object.entries(spec.skip ?? {}).map(([column, values]) => [at(column), values.map(tidy)] as const);
  const result: Side = { entries: new Map(), skipped: 0, warnings: [], named: 0 }, short = (value: string) => value.length > LIMIT.matchText ? `${value.slice(0, LIMIT.matchText - 1)}…` : value;
  // Some exports end every line with a separator. A line that is wider than most was cut in the wrong place.
  const widths = new Map<number, number>();
  for (const { cells } of rows) widths.set(cells.length, (widths.get(cells.length) ?? 0) + 1);
  const width = Math.max(names.length, [...widths].reduce((most, one) => one[1] > most[1] ? one : most, [0, 0])[0]);
  const isHead = (cells: readonly string[]) => [key, amount].every(index => tidy(cells[index] ?? "") === names[index]);
  const shapes = new Set(rows.flatMap(({ cells }) => satang(cells[amount] ?? "") === undefined || TOTAL_OF.test(tidy(cells[key] ?? "")) ? [] : [shape(tidy(cells[key] ?? ""))]));
  /** Whether the cells of one line are a row of this table: a number like the others, and an amount. */
  const isRow = (cells: readonly string[]) => shapes.has(shape(tidy(cells[key] ?? ""))) && !!cells[key]?.trim() && satang(cells[amount] ?? "") !== undefined;
  // A column of amounts beside this one has other values too. A cut amount always leaves three digits there.
  const beside = rows.some(({ cells }) => { const next = bare(cells[amount + 1] ?? ""); return satang(next) !== undefined && next !== "-" && !TAIL_HALF.test(next); });
  /** Everything above a line, for a line that adds it up: all of it or since the last such line, and with what was skipped. */
  const sums = { counted: 0, all: 0, part: 0, partAll: 0 };
  const totals: number[] = [];
  let lines = 0, without = 0;
  for (const { line, cells } of rows) {
    const cell = (index: number) => index < 0 ? "" : tidy(cells[index] ?? "");
    if (isHead(cells)) continue;
    const next = bare(cell(amount + 1)), cut = HEAD_HALF.test(bare(cell(amount))) && TAIL_HALF.test(next) && (cells.length > names.length || next.includes(".") && !beside);
    if (cut || cells.length > width || cells.slice(names.length).some(value => value.trim())) throw new MatchStop(`${name} line ${line} was cut in the wrong place. An amount or a name with a "${separator}" in it needs quotes`);
    for (const [index, value] of cells.entries()) {
      const pieces = value.split(/\r\n?|\n/), last = pieces.length - 1;
      if (!last || !isRow([...cells.slice(0, index), ...pieces[0].split(separator)])) continue;
      if (pieces.some((piece, at) => at && isRow([...piece.split(separator), ...(at === last ? cells.slice(index + 1) : [])]))) throw new MatchStop(`${name} line ${line} has a quote that takes in the lines after it. Is a quote missing or too many?`);
    }
    if (skip.some(([column, values]) => values.includes(cell(column)))) { result.skipped++; const size = satang(cell(amount)) ?? 0; sums.all += size; sums.partAll += size; continue; }
    // Excel keeps a long number whole when it is written ="0012".
    const written = cell(key).replace(/^="?([^"]*)"?$/, "$1").replace(/^'/, ""), id = /[\p{L}\p{N}]/u.test(written) ? written : "";
    // A footer, or the day above its receipts. A number like the others that lost its amount is a mistake.
    if (!cell(amount) && (!id || !shapes.has(shape(id)) && cells.filter(value => value.trim()).length === 1)) { without++; continue; }
    if (/^\d+(\.\d+)?E\+\d+$/i.test(id)) throw new MatchStop(`${name} line ${line}: "${id}" is a number that Excel shortened. Export the file again and do not open it in Excel first`);
    if (id.length > LIMIT.matchText) throw new MatchStop(`${name} line ${line}: "${spec.key}" is longer than ${LIMIT.matchText} characters. Is this the right column?`);
    const size = satang(cell(amount));
    if (size === undefined) throw new MatchStop(`${name} line ${line}: "${spec.amount}" ${cell(amount) ? `${SAFE.test(cell(amount)) ? `is "${cell(amount)}", ` : "is "}${UNCLEAR.test(cell(amount)) ? "which can be read in two ways. Export it with two decimals" : "not an amount"}` : "is empty"}`);
    if (TOTAL_OF.test(id) || !id && cells.some(value => TOTAL_OF.test(tidy(value)))) {
      if (lines && Object.values(sums).includes(size)) { totals.push(line); sums.part = 0; sums.partAll = 0; continue; }
      if (TOTAL.test(id)) throw new MatchStop(`${name} line ${line}: "${id}" looks like a total, but the lines above it come to ${baht(sums.counted)}. Leave it out with "skip": { "${spec.key}": ["${id}"] }`);
    }
    for (const which of ["counted", "all", "part", "partAll"] as const) sums[which] += size;
    lines++;
    // Without a number it has no partner. It must show, or the page would say that all agree.
    if (!id) { result.entries.set(`${place}:${line}`, { amount: size, name: short(cell(title)) || short(`${basename(name)}:${line}`), note: short(cell(note)), times: 1 }); result.warnings.push(`${name} line ${line} has no "${spec.key}", so it shows as only on this side. Is it no document? Leave it out with "skip"`); continue; }
    const known = result.entries.get(id);
    if (known) { known.amount += size; known.times++; } else result.entries.set(id, { amount: size, name: short(cell(title)), note: short(cell(note)), times: 1 });
  }
  result.named = [...result.entries.keys()].filter(id => !id.startsWith(`${place}:`)).length;
  if (totals.length) result.warnings.unshift(`${name} ${totals.length === 1 ? "line" : "lines"} ${totals.slice(0, 5).join(", ")}${totals.length > 5 ? " …" : ""}: ${totals.length === 1 ? "the total" : "totals"} of the lines above. Not counted`);
  if (without) result.warnings.unshift(`${name} has ${without === 1 ? "a line" : `${without} lines`} without an amount, such as a heading. Not counted`);
  if (result.warnings.length > 5) result.warnings.splice(5, Infinity, `${name}: and ${result.warnings.length - 5} more like these`);
  if (!result.entries.size) throw new MatchStop(`${name} has no rows${result.skipped ? ` after ${result.skipped} were skipped` : ""}`);
  const repeated = [...result.entries.values()].filter(entry => entry.times > 1).length;
  if (!spec.sum && repeated >= 5 && repeated * 10 > result.entries.size) throw new MatchStop(`${name}: ${repeated} numbers are there more than once. Are they lines of one receipt? Then write "sum": true`);
  return result;
}

const packed = (entry: Entry | undefined, sum: boolean | undefined): MatchSide | null => {
  if (!entry) return null;
  const row = [entry.amount, entry.name || null, entry.note || null, sum || entry.times < 2 ? undefined : entry.times];
  while (row.length > 1 && (row.at(-1) === undefined || row.at(-1) === null)) row.pop();
  return row as unknown as MatchSide;
};

/** Joins the two files. `date` is the day they were read. */
export function joinFiles(here: { spec: MatchFile; text: string }, there: { spec: MatchFile; text: string }, date: string): { read: MatchRead; warnings: string[] } {
  const a = side(here.spec.file, here.text, here.spec, "here"), b = side(there.spec.file, there.text, there.spec, "there");
  const both = [...a.entries.keys()].filter(key => b.entries.has(key)).length, fewer = Math.min(a.named, b.named);
  const first = (entries: Map<string, Entry>) => `"${entries.keys().next().value}"`;
  if (both * 2 < fewer) throw new MatchStop(`only ${both} of ${fewer} are on both sides. "${here.spec.key}" looks like ${first(a.entries)}, "${there.spec.key}" looks like ${first(b.entries)}. Is this the right column?`);
  const rows = [...new Set([...a.entries.keys(), ...b.entries.keys()])].map((key): MatchRow => [key, packed(a.entries.get(key), here.spec.sum), packed(b.entries.get(key), there.spec.sum)]);
  const good = rows.filter(row => kindOf(row) === "same"), wrong = rows.length - good.length;
  if (wrong > LIMIT.matchWrong) throw new MatchStop(`${wrong} of ${rows.length} rows do not agree. A page shows up to ${LIMIT.matchWrong}. Is this the right column, and the same days in both files?`);
  const many = good.length > LIMIT.matchRows;
  return {
    read: {
      date, skipped: [a.skipped, b.skipped], rows: many ? rows.filter(row => kindOf(row) !== "same") : rows,
      ...(many ? { same: { count: good.length, amount: good.reduce((sum, row) => sum + row[1]![0], 0) } } : {}),
    },
    warnings: [...a.warnings, ...b.warnings],
  };
}

const today = () => { const now = new Date(), two = (value: number) => String(value).padStart(2, "0"); return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`; };

/**
 * Puts what the files say into the copy of the content file that is sent. The agent's own file never changes. A page
 * that was fetched back has no files; then the rows from last time are used, and the warning says from when they are.
 */
export async function readMatches(source: string, folder: string, date = today()): Promise<{ source: string; warnings: PageProblem[]; problems: PageProblem[] }> {
  const draft = JSON.parse(source) as { parts: { type?: string; here: MatchFile; there: MatchFile; read?: MatchRead }[] }, warnings: PageProblem[] = [], problems: PageProblem[] = [];
  for (const [index, part] of draft.parts.entries()) if (part.type === "match") {
    const at = `parts[${index}]`, texts: string[] = [], missing: string[] = [];
    for (const key of ["here", "there"] as const) {
      const file = part[key].file, path = join(folder, ...file.split("/")), stat = await lstat(path).catch(() => null);
      if (!stat?.isFile()) { missing.push(file); if (!part.read) problems.push({ at: `${at}.${key}.file`, problem: `"${file}" is not next to the content file` }); continue; }
      // A linked folder can lead out of the folder of the content file.
      if (!(await realpath(path)).startsWith(`${await realpath(folder)}${sep}`)) { problems.push({ at: `${at}.${key}.file`, problem: "is not in the folder of the content file" }); continue; }
      if (stat.size > LIMIT.matchBytes) { problems.push({ at: `${at}.${key}.file`, problem: `is larger than ${LIMIT.matchBytes / 1024 / 1024} MB` }); continue; }
      try { texts.push(decodeText(new Uint8Array(await readFile(path)))); } catch (error) { if (!(error instanceof MatchStop)) throw error; problems.push({ at: `${at}.${key}.file`, problem: error.message }); }
    }
    if (missing.length && part.read) { warnings.push({ at, problem: `${missing.join(" and ")} ${missing.length === 1 ? "is" : "are"} not here, so the page shows the rows read on ${part.read.date}` }); continue; }
    if (texts.length < 2) continue;
    try {
      const { read, warnings: seen } = joinFiles({ spec: part.here, text: texts[0] }, { spec: part.there, text: texts[1] }, date);
      part.read = read;
      warnings.push(...seen.map(problem => ({ at, problem })));
    } catch (error) { if (!(error instanceof MatchStop)) throw error; problems.push({ at, problem: error.message }); }
  }
  return { source: JSON.stringify(draft), warnings, problems };
}
