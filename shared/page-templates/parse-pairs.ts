/** The same fact in two systems: what each side shows, and whether somebody tried it. */
import { plainText } from "./html";
import { TEMPLATE_LIMITS as LIMIT } from "./limits";
import { readLength, type Checker } from "./checker";
import { signOf } from "./pairs";
import type { Look, PairFact, PairSide, PairsPart, Words } from "./types";

/** What this part needs from the reader of the whole file. */
export interface PairsReader extends Checker {
  look(at: string, value: unknown, ownScreen: boolean, more?: readonly string[]): Look | undefined;
}

/** Only these names are what a person reads there. The name of a field says nothing about what is in it. */
const SEEN = /^(text|button|link|tab):/;
const isSeen = (target: unknown): boolean => typeof target === "string" ? SEEN.test(target.trim()) : !!target && typeof target === "object" && Object.values(target).every(isSeen);
/** The words after `text:` or `button:`, as they stand on the screen. */
function nameIn(target: unknown): unknown {
  if (typeof target === "string") return target.slice(target.indexOf(":") + 1).trim();
  return target && typeof target === "object" && !Array.isArray(target) ? Object.fromEntries(Object.entries(target).map(([language, name]) => [language, nameIn(name)])) : undefined;
}
const tooLong = (words: unknown): boolean => typeof words === "string" ? readLength(words) > LIMIT.pairShows : !!words && typeof words === "object" && Object.values(words).some(tooLong);

function side(check: PairsReader, at: string, value: unknown): PairSide | undefined {
  if (value && typeof value === "object" && "none" in value) return { none: check.words(`${at}.none`, check.fields(at, value, ["none"]).none, LIMIT.pairNone) };
  const look = check.look(at, value, false, ["shows"]);
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const { shows: given, target } = value as Record<string, unknown>, name = nameIn(target);
  let shows: Words = "";
  if (given !== undefined) shows = check.words(`${at}.shows`, given, LIMIT.pairShows);
  else if (name === undefined) check.fail(`${at}.shows`, "is missing: the words that stand in this place on the picture");
  else if (!isSeen(target)) check.fail(`${at}.shows`, `is missing: what stands in it now. The name in "target" is not what a person reads there`);
  else if (tooLong(name)) check.fail(`${at}.shows`, 'is missing: the name in "target" is too long to stand under the picture');
  else shows = check.words(`${at}.shows`, name, LIMIT.pairShows);
  return look && { ...look, shows };
}

export function readPairs(check: PairsReader, at: string, input: Record<string, unknown>): Omit<PairsPart, "type" | "heading"> {
  const sides = check.list(`${at}.sides`, input.sides, { min: 2, max: 2 }, (name, place) => check.words(place, name, LIMIT.pairSystem));
  const cases = check.list(`${at}.cases`, input.cases, { max: LIMIT.pairCases }, (value, place) => {
    const item = check.fields(place, value, ["name", "tested", "facts", "result", "sent", "kept"]);
    const tested = item.tested === undefined ? (check.fail(`${place}.tested`, "is missing. Did somebody look at both sides? Write true or false"), false) : check.flag(`${place}.tested`, item.tested);
    const facts = check.list(`${place}.facts`, item.facts, { max: LIMIT.pairFacts }, (entry, where): PairFact | undefined => {
      const fact = check.fields(where, entry, ["label", "here", "there"]), label = check.words(`${where}.label`, fact.label, LIMIT.pairLabel);
      const here = side(check, `${where}.here`, fact.here), there = side(check, `${where}.there`, fact.there);
      if (!here || !there) return undefined;
      const read = { label, here, there };
      if ("none" in here && "none" in there) check.fail(where, "shows nothing on both sides. One side needs a picture");
      else if (!("none" in here) && !("none" in there)) {
        if (here.picture === there.picture && here.spot.join() === there.spot.join()) check.warn(where, "shows the same place of the same picture on both sides");
        if (tested && signOf(read) === "≠") check.warn(where, `is tested, but the numbers differ: ${[here, there].map(({ shows }) => plainText(typeof shows === "string" ? shows : shows.th ?? shows.en ?? "")).join(" and ")}`);
      }
      return read;
    }).filter((fact): fact is PairFact => !!fact);
    const text = (key: "sent" | "kept") => item[key] === undefined ? {} : { [key]: check.words(`${place}.${key}`, item[key], LIMIT.pairText) };
    return { name: check.words(`${place}.name`, item.name, LIMIT.pairName), tested, facts, result: check.words(`${place}.result`, item.result, LIMIT.pairText), ...text("sent"), ...text("kept") };
  });
  return { sides: [sides[0] ?? "", sides[1] ?? ""], cases };
}
