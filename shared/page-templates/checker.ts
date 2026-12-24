import { suggestion } from "../ticket-steps";
import { LANGUAGES, type Box, type PageLanguage, type PageProblem, type Words } from "./types";

type Fields = Record<string, unknown>;

/** Letters a reader sees: Thai vowel and tone marks sit on their letter, and `**` is not shown. */
export function readLength(text: string) {
  return [...text.replace(/\*\*|`/g, "").replace(/\p{M}/gu, "")].length;
}

/** Without the baht sign: a price is no Thai word. */
const THAI = /[\u0e01-\u0e3a\u0e40-\u0e7f]/;
export const isThai = (text: string) => THAI.test(text);

/**
 * Reads the content file field by field and keeps every mistake with its place,
 * so an agent can fix all of them in one round.
 */
export class Checker {
  readonly problems: PageProblem[] = [];
  readonly warnings: PageProblem[] = [];
  /** Where each kind of text was used, for the language rule at the end. */
  private readonly texts: { at: string; words: Words }[] = [];

  fail(at: string, problem: string) {
    this.problems.push({ at, problem });
  }

  warn(at: string, problem: string) {
    this.warnings.push({ at, problem });
  }

  /** An object with only the known fields; an unknown one names the closest. */
  fields(at: string, value: unknown, known: readonly string[]): Fields {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      this.fail(at, value === undefined ? "is missing" : "must be an object { … }");
      return {};
    }
    for (const key of Object.keys(value)) if (!known.includes(key)) this.fail(at ? `${at}.${key}` : key, /^languages?$/.test(key) ? "is not needed: the language of the page comes from its words. Write every text in one language, or as { \"th\": \"…\", \"en\": \"…\" }" : `is not a known field.${suggestion(key, known)}`);
    return value as Fields;
  }

  list<T>(at: string, value: unknown, { min = 1, max }: { min?: number; max: number }, read: (item: unknown, at: string, index: number) => T): T[] {
    if (!Array.isArray(value)) {
      if (value !== undefined || min > 0) this.fail(at, value === undefined ? "is missing" : "must be a list [ … ]");
      return [];
    }
    if (value.length < min) this.fail(at, min === 1 ? "needs at least one entry" : `needs at least ${min} entries`);
    if (value.length > max) this.fail(at, `has ${value.length} entries; the limit is ${max}`);
    return value.slice(0, max).map((item, index) => read(item, `${at}[${index}]`, index));
  }

  choice<T extends string>(at: string, value: unknown, options: readonly T[], what: string): T | undefined {
    if (typeof value === "string" && (options as readonly string[]).includes(value)) return value as T;
    this.fail(at, value === undefined ? `is missing.${suggestion("", options)}` : `${JSON.stringify(value)} is not a known ${what}.${suggestion(String(value), options)}`);
    return undefined;
  }

  number(at: string, value: unknown, { min = 0, max = Number.MAX_SAFE_INTEGER }: { min?: number; max?: number } = {}) {
    if (typeof value === "number" && Number.isFinite(value) && value >= min && value <= max) return value;
    this.fail(at, value === undefined ? "is missing" : `must be a number from ${min}${max === Number.MAX_SAFE_INTEGER ? "" : ` to ${max}`}`);
    return 0;
  }

  flag(at: string, value: unknown) {
    if (typeof value !== "boolean") this.fail(at, value === undefined ? "is missing" : "must be true or false");
    return value === true;
  }

  private text(at: string, value: unknown, limit: number) {
    if (typeof value !== "string") {
      this.fail(at, "must be text");
      return "";
    }
    // A text cut at a length can end in half an emoji. No browser can send that on.
    if (/\p{Surrogate}/u.test(value)) this.fail(at, "has half a letter in it, such as an emoji that was cut. Write it again");
    const text = value.normalize("NFC").trim();
    if (!text) this.fail(at, "is empty");
    const length = readLength(text);
    if (length > limit) this.fail(at, `is ${length} characters; the limit is ${limit}`);
    return text;
  }

  /** Text for the reader. Two languages are `{ "th": "…", "en": "…" }`. */
  words(at: string, value: unknown, limit: number): Words {
    if (value === undefined || value === null) {
      this.fail(at, "is missing");
      return "";
    }
    if (typeof value !== "object") {
      const words = this.text(at, value, limit);
      this.texts.push({ at, words });
      return words;
    }
    const given = this.fields(at, value, LANGUAGES);
    const words: Partial<Record<PageLanguage, string>> = {};
    for (const language of LANGUAGES) if (given[language] !== undefined) words[language] = this.text(`${at}.${language}`, given[language], limit);
    if (!Object.keys(words).length && !Array.isArray(value)) this.fail(at, 'needs "th" or "en"');
    this.texts.push({ at, words });
    return words;
  }

  maybeWords(at: string, value: unknown, limit: number) {
    return value === undefined ? undefined : this.words(at, value, limit);
  }

  /** A place on a picture. It must stay inside the picture and, for `on`, inside `within`. */
  box(at: string, value: unknown, within?: Box): Box | undefined {
    if (!Array.isArray(value) || value.length !== 4 || value.some(item => typeof item !== "number" || !Number.isFinite(item))) {
      this.fail(at, value === undefined ? "is missing. Give [left, top, width, height] in percent of the picture" : "must be [left, top, width, height] in percent of the picture");
      return undefined;
    }
    const [left, top, width, height] = value as Box;
    if (left < 0 || top < 0) this.fail(at, "starts outside the picture");
    else if (width <= 0 || height <= 0) this.fail(at, "needs a width and a height above 0");
    else if (left + width > 100.01) this.fail(at, `goes past the right edge (${left} + ${width} > 100)`);
    else if (top + height > 100.01) this.fail(at, `goes past the bottom edge (${top} + ${height} > 100)`);
    // Half a percent of slack: a frame may sit exactly on the control it marks.
    else if (within && (left < within[0] - 0.5 || top < within[1] - 0.5
      || left + width > within[0] + within[2] + 0.5 || top + height > within[1] + within[3] + 0.5)) this.fail(at, "must be inside spot");
    return [left, top, width, height];
  }

  /** A guide is for customers, so every text can be read in Thai. A name or a number is the same for everybody. */
  needsThai() {
    for (const { at, words } of this.texts) {
      if (typeof words === "object" ? words.th === undefined && Object.keys(words).length : !isThai(words) && /[a-z]{2,}(\W+[a-z]{2,}){2}/i.test(words)) this.fail(at, 'needs Thai. Give Thai text, or { "th": "…", "en": "…" }');
    }
  }

  /**
   * One language, or two with nothing left out. Plain text is the same for every
   * reader, so a name or a number needs no translation.
   */
  languages(): PageLanguage[] {
    const translated = this.texts.filter((item): item is { at: string; words: Partial<Record<PageLanguage, string>> } => typeof item.words === "object");
    const used = LANGUAGES.filter(language => translated.some(item => item.words[language] !== undefined));
    if (used.length === 2) {
      for (const { at, words } of translated) for (const language of LANGUAGES) {
        if (words[language] === undefined && Object.keys(words).length) this.fail(at, `needs "${language}" too, because other texts have both languages`);
      }
      for (const { at, words } of this.texts) {
        if (typeof words === "string" && isThai(words)) this.fail(at, 'is only in Thai. Give { "th": "…", "en": "…" }, because other texts have both languages');
      }
      return ["th", "en"];
    }
    if (used.length === 1) return used;
    return [this.texts.some(item => typeof item.words === "string" && isThai(item.words)) ? "th" : "en"];
  }
}
