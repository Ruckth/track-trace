/** Two exports and the column that joins them. What the command read from them is checked row by row and counted again. */
import type { Checker } from "./checker";
import { TEMPLATE_LIMITS as LIMIT } from "./limits";
import { kindOf } from "./match";
import type { MatchFile, MatchPart, MatchRead, MatchRow, MatchSide, Words } from "./types";

/** What this part needs from the reader of the whole file. */
export interface MatchReader extends Checker {
  /** Before the command read the files. */
  readonly toTake: boolean;
}

export const MATCH_FILE = /^(?!\/)(?!.*(?:^|\/)\.)[^\\:]+\.(csv|tsv|txt)$/i;

function column(check: Checker, at: string, value: unknown) {
  if (typeof value !== "string" || !value.trim()) check.fail(at, value === undefined ? "is missing. Write the name of a column" : "must be the name of a column");
  else if (value.length > LIMIT.matchText) check.fail(at, `is ${value.length} characters; the limit is ${LIMIT.matchText}`);
  return typeof value === "string" ? value.trim() : "";
}

function source(check: Checker, at: string, value: unknown): MatchFile {
  const input = check.fields(at, value, ["file", "key", "amount", "name", "note", "skip", "sum"]), file = typeof input.file === "string" ? input.file.normalize("NFC").replace(/^\.\//, "") : "";
  if (/\.xlsx?$/i.test(file)) check.fail(`${at}.file`, "is an Excel file. Save it as CSV first");
  else if (!MATCH_FILE.test(file)) check.fail(`${at}.file`, input.file === undefined ? "is missing" : "must be a CSV file next to the content file");
  const skip = input.skip === undefined ? undefined : check.fields(`${at}.skip`, input.skip, Object.keys(input.skip && typeof input.skip === "object" ? input.skip : {}));
  return {
    file, key: column(check, `${at}.key`, input.key), amount: column(check, `${at}.amount`, input.amount),
    ...(input.name === undefined ? {} : { name: column(check, `${at}.name`, input.name) }), ...(input.note === undefined ? {} : { note: column(check, `${at}.note`, input.note) }),
    ...(skip ? { skip: Object.fromEntries(Object.entries(skip).map(([name, values]) => [column(check, `${at}.skip`, name), check.list(`${at}.skip.${name}`, values, { max: LIMIT.matchSkips }, (item, place) => column(check, place, item))])) } : {}),
    ...(input.sum === undefined ? {} : { sum: check.flag(`${at}.sum`, input.sum) }),
  };
}

const whole = (value: unknown, min = 0): value is number => Number.isSafeInteger(value) && (value as number) >= min;
const short = (value: unknown): value is string | null | undefined => value === undefined || value === null || typeof value === "string" && value.length <= LIMIT.matchText;

/** One side of a row, or undefined when it is not one. */
function readSide(value: unknown): MatchSide | null | undefined {
  if (value === null) return null;
  if (!Array.isArray(value) || value.length < 1 || value.length > 4) return undefined;
  const [amount, name, note, times] = value as unknown[];
  return Number.isSafeInteger(amount) && short(name) && short(note) && (times === undefined || whole(times, 2)) ? value as MatchSide : undefined;
}

function readRows(check: Checker, at: string, value: unknown): MatchRead {
  const empty: MatchRead = { date: "", skipped: [0, 0], rows: [] };
  const input = check.fields(at, value, ["date", "skipped", "rows", "same"]), known = check.problems.length, wrong = (place: string) => check.fail(`${at}${place}`, "is not what the command wrote. Run ./ticket page check again");
  const { date, skipped, rows, same } = input;
  if (typeof date !== "string" || !/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(date)) wrong(".date");
  if (!Array.isArray(skipped) || skipped.length !== 2 || !skipped.every(count => whole(count))) wrong(".skipped");
  if (!Array.isArray(rows) || !rows.length && same === undefined || rows.length > LIMIT.matchRows + LIMIT.matchWrong) { wrong(".rows"); return empty; }
  const keys = new Set<string>(), list: MatchRow[] = [];
  rows.forEach((row: unknown, index) => {
    const [key, here, there] = Array.isArray(row) && row.length === 3 ? row as unknown[] : [], a = readSide(here), b = readSide(there);
    if (typeof key !== "string" || !key || key.length > LIMIT.matchText || keys.has(key) || a === undefined || b === undefined || !a && !b) { wrong(`.rows[${index}]`); return; }
    keys.add(key);
    list.push([key, a, b]);
  });
  const good = list.filter(row => kindOf(row) === "same").length;
  if (good > LIMIT.matchRows || list.length - good > LIMIT.matchWrong) wrong(".rows");
  let more: MatchRead["same"];
  if (same !== undefined) {
    const { count, amount } = check.fields(`${at}.same`, same, ["count", "amount"]);
    // Rows that agree are either all listed, or all counted because there are too many.
    if (good || !whole(count, LIMIT.matchRows + 1) || !Number.isSafeInteger(amount)) wrong(".same");
    else more = { count, amount: amount as number };
  }
  return check.problems.length > known ? empty : { date: date as string, skipped: skipped as [number, number], rows: list, ...(more ? { same: more } : {}) };
}

export function readMatch(check: MatchReader, at: string, input: Record<string, unknown>): Omit<MatchPart, "type" | "heading"> {
  const sides = check.list(`${at}.sides`, input.sides, { min: 2, max: 2 }, (name, place) => check.words(place, name, LIMIT.pairSystem));
  const here = source(check, `${at}.here`, input.here), there = source(check, `${at}.there`, input.there);
  const given = input.fix === undefined ? {} : check.fields(`${at}.fix`, input.fix, ["amount", "missing", "twice"]), fix: Partial<Record<"amount" | "missing" | "twice", Words>> = {};
  for (const key of ["amount", "missing", "twice"] as const) if (given[key] !== undefined) fix[key] = check.words(`${at}.fix.${key}`, given[key], LIMIT.matchFix);
  if (input.read === undefined && !check.toTake) check.fail(`${at}.read`, "is missing: nobody read the two files yet. Run ./ticket page check first");
  const read = input.read === undefined ? { date: "", skipped: [0, 0] as [number, number], rows: [] } : readRows(check, `${at}.read`, input.read);
  return { sides: [sides[0] ?? "", sides[1] ?? ""], here, there, fix, read };
}
