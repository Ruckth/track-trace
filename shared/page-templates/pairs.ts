/** The sign between two sides. It comes from what both show, so nobody can write a wrong one. */
import { plainText } from "./html";
import type { PageLanguage, PairFact, Words } from "./types";

export type PairSign = "=" | "≠" | "→" | "…";

const inLanguage = (words: Words, language: PageLanguage) => plainText(typeof words === "string" ? words : words[language] ?? "").replace(/\s+/g, " ").trim();
const BAHT = /฿|บาท|baht|THB/gi, MONEY = /[$€£¥]|USD|EUR|GBP|JPY/gi;
/** An amount or a count, with its money. A number that starts with 0, such as 0012, is a name. "755.-" is how shops write whole baht. */
function numberIn(text: string) {
  const units = [...new Set([...text.matchAll(MONEY)].map(([unit]) => unit.toUpperCase()))], plain = text.replace(/−/g, "-").replace(BAHT, "").replace(MONEY, "").replace(/\s+/g, "").replace(/\.-$/, "");
  const [, open, sign, whole, part, close] = /^(\()?([+-])?(0|[1-9]\d*|[1-9]\d{0,2}(?:,\d{3})+)(\.\d+)?(\))?$/.exec(plain) ?? [];
  // 1.500 is 1.50 for one reader and 1,500 for another.
  if (whole === undefined || !!open !== !!close || units.length > 1 || /^\d{1,3}$/.test(whole) && part?.length === 4) return undefined;
  // Kept as text: a computer rounds the long numbers of a bank, and then two of them would be the same.
  const size = whole.replace(/,/g, "") + (part ?? "").replace(/\.?0+$/, "");
  return { size: size !== "0" && (open || sign === "-") ? `-${size}` : size, unit: units[0] ?? (text.match(BAHT) ? "฿" : "") };
}

function signBetween(a: string, b: string): "=" | "≠" | "→" {
  if (a === b) return "=";
  const one = numberIn(a), other = numberIn(b);
  if (!one || !other || one.unit && other.unit && one.unit !== other.unit) return "→";
  return one.size === other.size ? "=" : "≠";
}

export function signOf({ here, there }: PairFact): PairSign {
  if ("none" in here || "none" in there) return "…";
  // Each reader sees one language, so what differs in one of them decides.
  const signs = (["th", "en"] as const).map(language => [here.shows, there.shows].map(words => inLanguage(words, language))).filter(([a, b]) => a && b).map(([a, b]) => signBetween(a, b));
  return signs.includes("≠") ? "≠" : signs.includes("→") || !signs.length ? "→" : "=";
}
