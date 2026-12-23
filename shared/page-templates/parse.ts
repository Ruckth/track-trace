import type { PageTitle } from "../ticket-pages";
import { suggestion } from "../ticket-steps";
import { Checker } from "./checker";
import { plainText } from "./html";
import { TEMPLATE_LIMITS as LIMIT } from "./limits";
import {
  ACTS, type Act, type Box, type ChecksPart, type ComparePart, type LinksPart, type Move, type NeedsPart, type NumbersPart,
  type PageLanguage, type PagePart, type ParsedPage, type PartType, type PictureSize, type Shot, type Step, type StepsPart, type TemplateName, type TemplatePage,
} from "./types";

export const TEMPLATES: readonly TemplateName[] = ["result"];

type PartRule = "must" | "optional";
/** Which parts a template may have. */
export const TEMPLATE_PARTS: Record<TemplateName, Partial<Record<PartType, PartRule>>> = {
  result: { steps: "optional", compare: "optional", numbers: "optional", checks: "must", needs: "optional", links: "optional" },
};

/** Which extra places an action needs. */
const PLACES: Record<Act, { on: PartRule | "never"; from: "optional" | "never" }> = {
  look: { on: "never", from: "never" },
  tap: { on: "never", from: "never" },
  type: { on: "must", from: "never" },
  switch: { on: "must", from: "never" },
  check: { on: "must", from: "never" },
  copy: { on: "must", from: "never" },
  attach: { on: "must", from: "never" },
  pick: { on: "never", from: "optional" },
  scan: { on: "optional", from: "never" },
};

const has = (object: object, key: string) => Object.prototype.hasOwnProperty.call(object, key);

export type PictureSizes = Readonly<Record<string, PictureSize>>;

class PageReader extends Checker {
  private readonly used = new Set<string>();

  constructor(private readonly files: PictureSizes) { super(); }

  picture(at: string, value: unknown): string {
    if (typeof value !== "string" || !value) {
      this.fail(at, value === undefined ? "is missing" : "must be the path of a picture next to the JSON file");
      return "";
    }
    const name = value.normalize("NFC").replace(/^\.\//, "");
    if (!has(this.files, name)) this.fail(at, `"${value}" is not one of the pictures.${suggestion(name, Object.keys(this.files))}`);
    this.used.add(name);
    return name;
  }

  move(at: string, value: unknown, before: string | undefined): Move | undefined {
    const input = this.fields(at, value, ["picture", "spot", "act", "on", "from", "say"]);
    const picture = input.picture === undefined && before !== undefined ? before : this.picture(`${at}.picture`, input.picture);
    const act = input.act === undefined ? "look" : this.choice(`${at}.act`, input.act, ACTS, "action") ?? "look";
    const spot = this.box(`${at}.spot`, input.spot);
    const places = PLACES[act];
    let on: Box | undefined;
    let from: Box | undefined;
    if (input.on !== undefined && places.on === "never") this.fail(`${at}.on`, `is not used with "${act}"`);
    else if (input.on !== undefined || places.on === "must") {
      if (input.on === undefined) this.fail(`${at}.on`, `is missing. "${act}" needs the exact place that changes`);
      else on = this.box(`${at}.on`, input.on, spot);
    }
    if (input.from !== undefined) {
      if (places.from === "never") this.fail(`${at}.from`, 'is only for "pick"');
      else from = this.box(`${at}.from`, input.from);
    }
    const say = this.maybeWords(`${at}.say`, input.say, LIMIT.say);
    return spot && { picture, spot, act, ...(on ? { on } : {}), ...(from ? { from } : {}), ...(say === undefined ? {} : { say }) };
  }

  step(at: string, value: unknown): Step {
    const input = this.fields(at, value, ["where", "do", "more", "result", "alt", "moves"]);
    let before: string | undefined;
    const moves = this.list(`${at}.moves`, input.moves, { max: LIMIT.moves }, (item, place) => {
      const move = this.move(place, item, before);
      before = move?.picture ?? before;
      return move;
    }).filter((move): move is Move => !!move);
    return {
      do: this.words(`${at}.do`, input.do, LIMIT.stepDo), moves,
      ...this.optional(at, input, { where: LIMIT.stepWhere, more: LIMIT.stepMore, result: LIMIT.stepMore, alt: LIMIT.alt }),
    };
  }

  /** The optional texts that were given. */
  optional<K extends string>(at: string, input: Record<string, unknown>, limits: Record<K, number>) {
    const result: Partial<Record<K, Step["do"]>> = {};
    for (const key of Object.keys(limits) as K[]) {
      const words = this.maybeWords(at ? `${at}.${key}` : key, input[key], limits[key]);
      if (words !== undefined) result[key] = words;
    }
    return result;
  }

  shot(at: string, value: unknown): Shot {
    const input = this.fields(at, value, ["picture", "text"]);
    return { picture: this.picture(`${at}.picture`, input.picture), text: this.words(`${at}.text`, input.text, LIMIT.compareText) };
  }

  /** Too many pictures make a page slow to publish and to look after. */
  countPictures() {
    if (this.used.size > LIMIT.pictures) this.fail("parts", `use ${this.used.size} pictures; the limit is ${LIMIT.pictures}`);
  }
}

type Reader<T extends PagePart> = { fields: readonly string[]; read: (check: PageReader, at: string, input: Record<string, unknown>) => Omit<T, "type" | "heading"> };
const PARTS: { [K in PartType]: Reader<Extract<PagePart, { type: K }>> } = {
  steps: { fields: ["sections"], read: (check, at, input): Omit<StepsPart, "type" | "heading"> => {
    const sections = check.list(`${at}.sections`, input.sections, { max: LIMIT.sections }, (value, place) => {
      const section = check.fields(place, value, ["name", "items"]);
      const items = check.list(`${place}.items`, section.items, { max: LIMIT.steps }, (item, step) => check.step(step, item));
      if (items.length > LIMIT.sectionSteps) check.warn(`${place}.items`, `has ${items.length} steps. Up to ${LIMIT.sectionSteps} are easier to follow; make a second section`);
      return { ...check.optional(place, section, { name: LIMIT.heading }), items };
    });
    const total = sections.reduce((sum, section) => sum + section.items.length, 0);
    if (total > LIMIT.steps) check.fail(`${at}.sections`, `have ${total} steps together; the limit is ${LIMIT.steps}`);
    return { sections };
  } },
  compare: { fields: ["items"], read: (check, at, input): Omit<ComparePart, "type" | "heading"> => ({
    items: check.list(`${at}.items`, input.items, { max: LIMIT.compares }, (value, place) => {
      const item = check.fields(place, value, ["before", "after"]);
      return { before: check.shot(`${place}.before`, item.before), after: check.shot(`${place}.after`, item.after) };
    }),
  }) },
  numbers: { fields: ["items"], read: (check, at, input): Omit<NumbersPart, "type" | "heading"> => ({
    items: check.list(`${at}.items`, input.items, { max: LIMIT.numbers }, (value, place) => {
      const item = check.fields(place, value, ["label", "now", "to", "unit", "note"]);
      const now = check.number(`${place}.now`, item.now), to = check.number(`${place}.to`, item.to);
      if (item.now === 0 && item.to === 0) check.fail(place, "has nothing to compare: both numbers are 0");
      return {
        label: check.words(`${place}.label`, item.label, LIMIT.numberLabel), now, to,
        unit: check.words(`${place}.unit`, item.unit, LIMIT.unit), ...check.optional(place, item, { note: LIMIT.numberNote }),
      };
    }),
  }) },
  checks: { fields: ["checked", "notChecked"], read: (check, at, input): Omit<ChecksPart, "type" | "heading"> => {
    const lines = (key: "checked" | "notChecked") => check.list(`${at}.${key}`, input[key], { max: LIMIT.checks }, (line, place) => check.words(place, line, LIMIT.line));
    if (Array.isArray(input.notChecked) && !input.notChecked.length) {
      check.fail(`${at}.notChecked`, "can never be empty. Say what nobody looked at yet");
      return { checked: lines("checked"), notChecked: [] };
    }
    return { checked: lines("checked"), notChecked: lines("notChecked") };
  } },
  needs: { fields: ["items"], read: (check, at, input): Omit<NeedsPart, "type" | "heading"> => ({
    items: check.list(`${at}.items`, input.items, { max: LIMIT.needs }, (value, place) => {
      const item = check.fields(place, value, ["what", "why"]);
      return { what: check.words(`${place}.what`, item.what, LIMIT.line), ...check.optional(place, item, { why: LIMIT.line }) };
    }),
  }) },
  links: { fields: ["items"], read: (check, at, input): Omit<LinksPart, "type" | "heading"> => ({
    items: check.list(`${at}.items`, input.items, { max: LIMIT.links }, (value, place) => {
      const item = check.fields(place, value, ["label", "url"]);
      return { label: check.words(`${place}.label`, item.label, LIMIT.linkLabel), url: webAddress(check, `${place}.url`, item.url) };
    }),
  }) },
};

function webAddress(check: Checker, at: string, value: unknown) {
  if (typeof value === "string" && value.length <= LIMIT.url) {
    try {
      const url = new URL(value);
      if (url.protocol === "https:" && !url.username && !url.password) return url.href;
    } catch { /* Reported below. */ }
  }
  check.fail(at, value === undefined ? "is missing" : "must be a web address that starts with https://");
  return "";
}

function pageDate(check: Checker, value: unknown) {
  const text = typeof value === "string" ? value : "";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(`${text}T00:00:00Z`) : undefined;
  if (!date || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== text) check.fail("date", value === undefined ? "is missing. Write it as 2026-12-23" : "must be a real date written as 2026-12-23");
  return text;
}

function parts(check: PageReader, template: TemplateName, value: unknown): PagePart[] {
  const rules = TEMPLATE_PARTS[template];
  const allowed = Object.keys(rules) as PartType[];
  const seen = new Set<PartType>();
  const read = check.list("parts", value, { max: LIMIT.parts }, (item, at): PagePart | undefined => {
    const type = item && typeof item === "object" && !Array.isArray(item) ? (item as { type?: unknown }).type : undefined;
    if (item && typeof item === "object" && !Array.isArray(item) && type !== undefined && has(PARTS, String(type)) && !allowed.includes(type as PartType)) {
      check.fail(`${at}.type`, `"${String(type)}" does not belong in a ${template}. It can have: ${allowed.join(", ")}`);
      return undefined;
    }
    const known = check.choice(`${at}.type`, type, allowed, "part");
    if (!known) return undefined;
    // Two players or two lists of checks on one page would compete with each other.
    if (seen.has(known)) check.fail(`${at}.type`, `"${known}" is there twice. Put everything in one part`);
    seen.add(known);
    const rule = PARTS[known];
    const input = check.fields(at, item, ["type", "heading", ...rule.fields]);
    return { type: known, ...check.optional(at, input, { heading: LIMIT.heading }), ...rule.read(check, at, input) } as PagePart;
  }).filter((part): part is PagePart => !!part);
  if (Array.isArray(value)) for (const type of allowed) if (rules[type] === "must" && !seen.has(type)) check.fail("parts", `needs a "${type}" part`);
  if (template === "result" && Array.isArray(value) && !seen.has("steps") && !seen.has("compare")) check.fail("parts", 'needs "steps" or "compare". A page is never only text');
  return read;
}

/**
 * Checks a content file against the pictures that come with it. Pure, so the
 * command and the server give the same answer.
 */
export function parsePage(source: unknown, files: PictureSizes): ParsedPage {
  const check = new PageReader(files);
  let json = source;
  if (typeof source === "string") {
    if (new TextEncoder().encode(source).length > LIMIT.jsonBytes) return failed(check, "", `is larger than ${LIMIT.jsonBytes / 1024} KB`);
    try { json = JSON.parse(source); } catch (error) { return failed(check, "", `is not valid JSON: ${error instanceof Error ? error.message : "unreadable"}`); }
  }
  const input = check.fields("", json, ["template", "version", "title", "summary", "date", "status", "parts"]);
  if (!Object.keys(input).length) return { page: undefined, problems: check.problems.length ? check.problems.map(item => ({ ...item, at: item.at || "file" })) : [{ at: "file", problem: "is empty" }], warnings: [] };
  const template = check.choice("template", input.template, TEMPLATES, "template");
  if (input.version !== 1) check.fail("version", input.version === undefined ? "is missing. Write 1" : "must be 1");
  const title = check.words("title", input.title, LIMIT.title);
  const summary = check.words("summary", input.summary, LIMIT.summary);
  const date = pageDate(check, input.date);
  const status = input.status === undefined ? undefined : check.list("status", input.status, { max: LIMIT.statuses }, (value, at) => {
    const item = check.fields(at, value, ["label", "done"]);
    return { label: check.words(`${at}.label`, item.label, LIMIT.status), done: check.flag(`${at}.done`, item.done) };
  });
  const list = template ? parts(check, template, input.parts) : [];
  const languages = check.languages();
  check.countPictures();
  if (!template || check.problems.length) return { page: undefined, problems: check.problems, warnings: check.warnings };
  const page: TemplatePage = { template, version: 1, title, summary, date, ...(status ? { status } : {}), parts: list, languages };
  return { page, problems: [], warnings: check.warnings };
}

function failed(check: Checker, at: string, problem: string): ParsedPage {
  check.fail(at || "file", problem);
  return { page: undefined, problems: check.problems, warnings: [] };
}

/** `parts[0].items[1].spot: goes past the right edge (97 + 8 > 100)` */
export function problemLines(problems: readonly { at: string; problem: string }[]) {
  return problems.map(({ at, problem }) => `${at}: ${problem}`);
}

/** The page's name for lists and tabs, without the marks for bold and code. */
export function pageTitle({ title, languages }: TemplatePage): PageTitle {
  if (typeof title === "string") return plainText(title);
  const words = (language: PageLanguage) => plainText(title[language] ?? title[languages[0]] ?? "");
  return languages.length === 2 ? { th: words("th"), en: words("en") } : words(languages[0]);
}

/** Every picture a page shows, in reading order. */
export function pagePictures(page: TemplatePage): string[] {
  const names = page.parts.flatMap(part => part.type === "steps" ? part.sections.flatMap(section => section.items.flatMap(item => item.moves.map(move => move.picture)))
    : part.type === "compare" ? part.items.flatMap(item => [item.before.picture, item.after.picture]) : []);
  return [...new Set(names)];
}
