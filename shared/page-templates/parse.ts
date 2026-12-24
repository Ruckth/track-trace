import type { PageTitle } from "../ticket-pages";
import { suggestion } from "../ticket-steps";
import { Checker } from "./checker";
import { plainText } from "./html";
import { PAGE_ICONS } from "./icon-names";
import { TEMPLATE_LIMITS as LIMIT } from "./limits";
import { heatOrder } from "./heat";
import { looksOf } from "./looks";
import { HEAT_FIELDS, readHeat } from "./parse-heat";
import { readHelp } from "./parse-help";
import { readMatch } from "./parse-match";
import { readPairs } from "./parse-pairs";
import { checkPlan, PLAN_PARTS } from "./parse-plan";
import { readTasks } from "./parse-tasks";
import {
  ACTS, AREA_KINDS, LANGUAGES, PAGE_DEVICES, STATE_COLOURS, TARGET_KINDS, type Act, type Box, type ChecksPart, type ComparePart, type LinksPart, type Look, type Move, type NeedsPart, type NumbersPart,
  type PageLanguage, type PagePart, type ParsedPage, type PartType, type PictureSize, type Shot, type StartPart, type StatesPart, type Step, type StepsPart, type TemplateName, type TemplatePage, type View,
} from "./types";

export const TEMPLATES: readonly TemplateName[] = ["guide", "plan", "result", "check"];

type PartRule = "must" | "optional";
/** Which parts a template may have. */
export const TEMPLATE_PARTS: Record<TemplateName, Partial<Record<PartType, PartRule>>> = {
  guide: { steps: "must", start: "optional", states: "optional", help: "optional", pairs: "optional" },
  plan: { design: "optional", decisions: "optional", merge: "optional", flow: "optional", numbers: "optional", stages: "optional", money: "optional", chips: "optional", tech: "optional", help: "optional", tasks: "optional", pairs: "optional", match: "optional" },
  result: { steps: "optional", merge: "optional", compare: "optional", numbers: "optional", checks: "must", needs: "optional", links: "optional", tasks: "optional", pairs: "optional", match: "optional" },
  check: { heat: "must", checks: "must", needs: "optional", links: "optional", match: "optional" },
};

/** One of these makes a Plan, or a Result, more than text. */
const PLAN_SHOWS: readonly PartType[] = ["design", "flow", "tasks", "pairs"];
const RESULT_SHOWS: readonly PartType[] = ["steps", "compare", "pairs", "match"];
const oneOf = (types: readonly PartType[]) => types.map(type => `"${type}"`).join(", ").replace(/, (?=[^,]*$)/, " or ");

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
/** The text of every design file next to the content file. */
export type DesignFiles = Readonly<Record<string, string>>;

/** Actions that change a control. On an own picture nobody can find the control by its text. */
const CONTROLS: readonly Act[] = ["switch", "check", "attach"];
/** What the reader of a picture sees was measured, so nobody writes it next to `target`. */
const MEASURED = ["spot", "on", "from"] as const;

class PageReader extends Checker {
  private readonly used = new Set<string>();
  private screen = false;
  /** The picture an agent gave, which later moves of the step use too. */
  private own: string | undefined;
  private opened = false;
  canHaveSteps = true;
  private readonly sectionIds = new Set<string>();
  private readonly toSections: { at: string; id: string }[] = [];

  constructor(private readonly files: PictureSizes, private readonly designs: DesignFiles, readonly toTake: boolean) { super(); }

  design(name: string) { return has(this.designs, name) ? this.designs[name] : undefined; }
  designNames() { return Object.keys(this.designs); }

  readScreen(value: unknown) {
    if (value === undefined) return;
    this.screen = true;
    this.screenFields("screen", value);
  }
  screenFields(at: string, value: unknown) {
    const input = this.fields(at, value, ["as", "device", "lang"]);
    this.choice(`${at}.device`, input.device, PAGE_DEVICES, "device");
    if (input.as !== undefined) this.name(`${at}.as`, input.as, 40);
    if (input.lang !== undefined) this.choice(`${at}.lang`, input.lang, LANGUAGES, "language");
  }

  private name(at: string, value: unknown, limit: number) {
    if (typeof value !== "string" || !value.trim()) this.fail(at, "must be text");
    else if (value.length > limit) this.fail(at, `is ${value.length} characters; the limit is ${limit}`);
  }

  /** The same for both languages, or one entry per language. */
  private each(at: string, value: unknown, read: (at: string, value: unknown) => void) {
    if (!value || typeof value !== "object" || Array.isArray(value)) { read(at, value); return; }
    const given = this.fields(at, value, LANGUAGES);
    for (const language of LANGUAGES) if (given[language] !== undefined) read(`${at}.${language}`, given[language]);
    if (!Object.keys(given).length) this.fail(at, 'needs "th" or "en"');
  }

  sectionId(at: string, value: unknown) {
    if (value === undefined) return undefined;
    if (typeof value !== "string" || value.length > LIMIT.sectionId || !/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(value)) { this.fail(at, `must be a short name such as "send-issue": small letters, numbers and "-", at most ${LIMIT.sectionId}`); return undefined; }
    if (this.sectionIds.has(value)) this.fail(at, `"${value}" is there twice`);
    this.sectionIds.add(value);
    return value;
  }
  /** A jump to a section. The sections can stand further down in the file, so they are compared at the end. */
  toSection(at: string, value: unknown) {
    if (typeof value === "string" && value) this.toSections.push({ at, id: value });
    else this.fail(at, value === undefined ? 'is missing. Write the "id" of a section' : 'must be the "id" of a section');
    return String(value);
  }
  checkSections() {
    const ids = [...this.sectionIds];
    for (const { at, id } of this.toSections) if (!this.sectionIds.has(id)) this.fail(at, ids.length ? `"${id}" is not the "id" of a section.${suggestion(id, ids)}` : `needs a section with "id": "${id}"`);
  }

  /** `button:Save`: what it is, and its exact name on the screen. */
  private target(at: string, value: unknown, kinds: readonly string[], example: string) {
    const [, kind, name] = typeof value === "string" ? /^([a-z]+):([\s\S]*)$/.exec(value) ?? [] : [];
    if (kind === undefined) this.fail(at, `must be a kind and a name, for example "${example}"`);
    else if (!kinds.includes(kind)) this.fail(at, `"${kind}" is not a known kind.${suggestion(kind, kinds)} Use one of: ${kinds.join(", ")}`);
    else this.name(at, name, LIMIT.target);
  }

  open(at: string, value: unknown) {
    this.own = undefined;
    if (value === undefined) return;
    this.opened = true;
    this.name(at, value, LIMIT.open);
    if (typeof value === "string" && !/^(\/|scene:|https?:\/\/)/.test(value)) this.fail(at, 'must be an address in the app, such as "/customer", or a prepared screen, such as "scene:resolved"');
  }

  /**
   * A move the command measures: on the running app, or by a word on an own picture.
   * Returns undefined for a move with places written by hand.
   */
  private takenMove(at: string, input: Record<string, unknown>, act: Act): Move | null | undefined {
    if (input.target === undefined && input.file === undefined) {
      for (const key of ["in", "value", "taken"]) if (input[key] !== undefined) this.fail(`${at}.${key}`, 'is only used together with "target"');
      return undefined;
    }
    const own = this.own !== undefined;
    for (const key of MEASURED) if (input[key] !== undefined) this.fail(`${at}.${key}`, 'is measured by the command. Leave it out, or leave out "target"');
    if (input.target !== undefined) this.each(`${at}.target`, input.target, (place, value) => this.target(place, value, own ? ["text"] : TARGET_KINDS, own ? "text:Save" : "button:Save"));
    if (input.in !== undefined) this.each(`${at}.in`, input.in, (place, value) => this.target(place, value, AREA_KINDS, "dialog:New issue"));
    if (own) {
      for (const key of ["in", "value", "file"]) if (input[key] !== undefined) this.fail(`${at}.${key}`, "is only used on a screen of the app, not on your own picture");
      if (CONTROLS.includes(act)) this.fail(`${at}.target`, `cannot find what changes for "${act}" on your own picture. Write "spot" and "on"`);
    } else {
      if (!this.screen) { this.screen = true; this.fail("screen", 'is missing. The command needs it to open the app: { "as": "customer", "device": "phone" }'); }
      if (!this.opened) { this.opened = true; this.fail(at.replace(/\.moves\[\d+\]$/, ".open"), 'is missing. The first step says where it starts, for example "/customer"'); }
      if (act === "type") this.each(`${at}.value`, input.value, (place, value) => this.name(place, value, LIMIT.value));
      else if (input.value !== undefined) this.fail(`${at}.value`, 'is only for "type"');
      if (act === "attach") this.name(`${at}.file`, input.file, LIMIT.target);
      else if (input.file !== undefined) this.fail(`${at}.file`, 'is only for "attach"');
    }
    if (input.taken === undefined) {
      if (!this.toTake) this.fail(at, "has no picture yet. Run ./ticket page check first");
      return null;
    }
    const both = input.taken as Partial<Record<PageLanguage, unknown>>;
    if (typeof both !== "object" || both === null || both.th === undefined && both.en === undefined) return this.taken(`${at}.taken`, both, act);
    this.fields(`${at}.taken`, both, LANGUAGES);
    const thai = this.taken(`${at}.taken.th`, both.th, act), english = this.taken(`${at}.taken.en`, both.en, act);
    return thai && english ? { ...thai, english } : null;
  }

  /** What the command measured on one screen. */
  private taken(at: string, value: unknown, act: Act): View | null {
    const taken = this.fields(at, value, ["picture", "spot", "act", "on", "from", "was"]);
    const picture = this.picture(`${at}.picture`, taken.picture), spot = this.box(`${at}.spot`, taken.spot);
    const done = taken.act === undefined ? act : this.choice(`${at}.act`, taken.act, ACTS, "action") ?? act;
    const on = taken.on === undefined ? undefined : this.box(`${at}.on`, taken.on, spot), from = taken.from === undefined ? undefined : this.box(`${at}.from`, taken.from);
    if (PLACES[done].on === "must" && !on) this.fail(`${at}.on`, "is missing");
    const was = taken.was;
    if (was !== undefined && (typeof was !== "string" || was.length > LIMIT.was || !/^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/.test(was))) this.fail(`${at}.was`, "is not a small WebP image");
    return spot ? { picture, spot, act: done, ...(on ? { on } : {}), ...(from ? { from } : {}), ...(typeof was === "string" ? { was } : {}) } : null;
  }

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
    const input = this.fields(at, value, ["picture", "spot", "act", "on", "from", "say", "target", "in", "value", "file", "taken"]);
    const measured = input.target !== undefined || input.file !== undefined;
    if (input.picture !== undefined) this.own = measured ? this.picture(`${at}.picture`, input.picture) : String(input.picture);
    const taken = this.takenMove(at, input, input.act === undefined ? "look" : (ACTS as readonly unknown[]).includes(input.act) ? input.act as Act : "look");
    if (taken !== undefined) {
      if (input.act !== undefined) this.choice(`${at}.act`, input.act, ACTS, "action");
      const say = this.maybeWords(`${at}.say`, input.say, LIMIT.say);
      return taken ? { ...taken, ...(say === undefined ? {} : { say }) } : undefined;
    }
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

  /** `more`: what else this part writes beside the place. */
  look(at: string, value: unknown, ownScreen: boolean, more: readonly string[] = []): Look | undefined {
    const input = this.fields(at, value, ["open", "tap", "target", "in", "picture", "spot", "taken", ...more]);
    if (input.picture !== undefined || input.target === undefined) {
      for (const key of ["open", "tap"]) if (input[key] !== undefined) this.fail(`${at}.${key}`, input.picture === undefined ? 'needs a "target": the thing to look at' : "is only used on a screen of the app, not on your own picture");
    } else {
      if (input.open === undefined) this.fail(`${at}.open`, 'is missing. Say where it is, for example "/customer"');
      if (input.tap !== undefined) this.list(`${at}.tap`, input.tap, { max: LIMIT.taps }, (item, place) => this.each(place, item, (where, name) => this.target(where, name, [...TARGET_KINDS, "file"], "button:Settings")));
    }
    this.open(`${at}.open`, input.open);
    this.opened = true;
    if (input.picture !== undefined) this.own = input.target === undefined ? String(input.picture) : this.picture(`${at}.picture`, input.picture);
    const screen = this.screen;
    if (ownScreen) this.screen = true;
    const taken = this.takenMove(at, input, "look");
    if (ownScreen) this.screen = screen;
    if (taken !== undefined) return taken ?? undefined;
    const picture = this.picture(`${at}.picture`, input.picture), spot = this.box(`${at}.spot`, input.spot);
    return spot && { picture, spot, act: "look" };
  }

  step(at: string, value: unknown): Step {
    const input = this.fields(at, value, ["open", "where", "do", "more", "result", "alt", "moves"]);
    this.open(`${at}.open`, input.open);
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
      const section = check.fields(place, value, ["id", "name", "items"]), id = check.sectionId(`${place}.id`, section.id);
      const items = check.list(`${place}.items`, section.items, { max: LIMIT.steps }, (item, step) => check.step(step, item));
      if (items.length > LIMIT.sectionSteps) check.warn(`${place}.items`, `has ${items.length} steps. Up to ${LIMIT.sectionSteps} are easier to follow; make a second section`);
      return { ...(id ? { id } : {}), ...check.optional(place, section, { name: LIMIT.heading }), items };
    });
    const total = sections.reduce((sum, section) => sum + section.items.length, 0);
    if (total > LIMIT.steps) check.fail(`${at}.sections`, `have ${total} steps together; the limit is ${LIMIT.steps}`);
    return { sections };
  } },
  start: { fields: ["items"], read: (check, at, input): Omit<StartPart, "type" | "heading"> => ({
    items: check.list(`${at}.items`, input.items, { max: LIMIT.starts }, (value, place) => {
      const item = check.fields(place, value, ["label", "more", "icon", "section"]);
      return {
        label: check.words(`${place}.label`, item.label, LIMIT.startLabel), ...check.optional(place, item, { more: LIMIT.startMore }),
        icon: check.choice(`${place}.icon`, item.icon, PAGE_ICONS, "icon") ?? "circle", section: check.toSection(`${place}.section`, item.section),
      };
    }),
  }) },
  states: { fields: ["items"], read: (check, at, input): Omit<StatesPart, "type" | "heading"> => ({
    items: check.list(`${at}.items`, input.items, { max: LIMIT.states }, (value, place) => {
      const item = check.fields(place, value, ["name", "means", "colour", "icon"]);
      return {
        name: check.words(`${place}.name`, item.name, LIMIT.stateName), means: check.words(`${place}.means`, item.means, LIMIT.stateMeans),
        colour: check.choice(`${place}.colour`, item.colour, STATE_COLOURS, "colour") ?? "grey", icon: check.choice(`${place}.icon`, item.icon, PAGE_ICONS, "icon") ?? "circle",
      };
    }),
  }) },
  help: { fields: ["items"], read: readHelp },
  ...PLAN_PARTS,
  tasks: { fields: ["items"], read: readTasks },
  pairs: { fields: ["sides", "cases"], read: readPairs },
  match: { fields: ["sides", "here", "there", "fix", "read"], read: readMatch },
  heat: { fields: HEAT_FIELDS, read: readHeat },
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
  check.canHaveSteps = !!rules.steps;
  const seen = new Set<PartType>(), places = new Map<PagePart, string>();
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
    const part = { type: known, ...check.optional(at, input, { heading: LIMIT.heading }), ...rule.read(check, at, input) } as PagePart;
    places.set(part, at);
    return part;
  }).filter((part): part is PagePart => !!part);
  if (Array.isArray(value)) for (const type of allowed) if (rules[type] === "must" && !seen.has(type)) check.fail("parts", `needs a "${type}" part`);
  const shows = template === "result" ? RESULT_SHOWS : template === "plan" ? PLAN_SHOWS : undefined;
  if (shows && Array.isArray(value) && !shows.some(type => seen.has(type))) check.fail("parts", `needs ${oneOf(shows)}. A page is never only text`);
  const needs = read.find(part => part.type === "needs");
  if (needs && seen.has("tasks")) check.fail(places.get(needs)!, '"needs" and "tasks" both say what is left. Keep "tasks"');
  checkPlan(check, read, places);
  return read;
}

/**
 * Checks a content file against the pictures that come with it. Pure, so the
 * command and the server give the same answer.
 */
export function parsePage(source: unknown, files: PictureSizes, { toTake = false, designs = {} }: { designs?: DesignFiles; /** Before the command took its pictures: only the instructions are checked. */ toTake?: boolean } = {}): ParsedPage {
  const check = new PageReader(files, designs, toTake);
  let json = source;
  if (typeof source === "string") {
    if (new TextEncoder().encode(source).length > LIMIT.jsonBytes) return failed(check, "", `is larger than ${LIMIT.jsonBytes / 1024} KB`);
    try { json = JSON.parse(source); } catch (error) { return failed(check, "", `is not valid JSON: ${error instanceof Error ? error.message : "unreadable"}`); }
  }
  const input = check.fields("", json, ["template", "version", "title", "summary", "date", "status", "screen", "parts"]);
  if (!Object.keys(input).length) return { page: undefined, problems: check.problems.length ? check.problems.map(item => ({ ...item, at: item.at || "file" })) : [{ at: "file", problem: "is empty" }], warnings: [] };
  const template = check.choice("template", input.template, TEMPLATES, "template");
  if (input.version !== 1) check.fail("version", input.version === undefined ? "is missing. Write 1" : "must be 1");
  check.readScreen(input.screen);
  const title = check.words("title", input.title, LIMIT.title);
  const summary = check.words("summary", input.summary, LIMIT.summary);
  const date = pageDate(check, input.date);
  const status = input.status === undefined ? undefined : check.list("status", input.status, { max: LIMIT.statuses }, (value, at) => {
    const item = check.fields(at, value, ["label", "done"]);
    return { label: check.words(`${at}.label`, item.label, LIMIT.status), done: check.flag(`${at}.done`, item.done) };
  });
  const list = template ? parts(check, template, input.parts) : [];
  check.checkSections();
  if (template === "guide") check.needsThai();
  const languages = check.languages();
  if (template === "guide" && !check.problems.length && languages[0] !== "th") check.fail("title", 'needs Thai. A guide is always in Thai, with English beside it when you want');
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

/** Whether a page says what something costs. Who can open it deserves a second look then. */
export const hasPrice = (page: TemplatePage) => page.parts.some(part => part.type === "money");

/** What a move looks like in each language of the page. */
export const viewsOf = (move: Look): View[] => move.english ? [move, move.english] : [move];

/** Every place the page can point at, in reading order. These pictures are shown on a stage. */
export function partViews(part: PagePart): View[] {
  if (part.type === "steps") return part.sections.flatMap(section => section.items.flatMap(item => item.moves.flatMap(viewsOf)));
  if (part.type === "heat") return heatOrder(part).flatMap(item => [item.before, ...item.after ? [item.after] : []].flatMap(viewsOf));
  return looksOf(part).flatMap(({ look }) => viewsOf(look));
}

/** Every picture a page shows, in reading order. */
export function pagePictures(page: TemplatePage): string[] {
  const names = page.parts.flatMap(part => part.type === "compare" ? part.items.flatMap(item => [item.before.picture, item.after.picture]) : part.type === "design" ? part.pictures : partViews(part).map(view => view.picture));
  return [...new Set(names)];
}
