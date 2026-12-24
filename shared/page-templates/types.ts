import type { PageIcon } from "./icon-names";

/**
 * The content file of a template page after checking. An agent writes words and
 * places; Track Trace draws the page. Nothing here is HTML.
 */

export const LANGUAGES = ["th", "en"] as const;
export type PageLanguage = (typeof LANGUAGES)[number];

/** The same words for every reader, or one text per language. `**bold**` and `` `code` `` are the only marks. */
export type Words = string | Partial<Record<PageLanguage, string>>;

/** Left, top, width and height in percent of the picture. */
export type Box = [left: number, top: number, width: number, height: number];

/** What a person does on a picture. `look` is only looking: no hand. */
export const ACTS = ["look", "tap", "type", "switch", "check", "pick", "copy", "attach", "scan"] as const;
export type Act = (typeof ACTS)[number];

/** One screen with the place on it. */
export type View = {
  picture: string;
  spot: Box;
  act: Act;
  /** The exact place of the typed text, the switch, the number or the photo. */
  on?: Box;
  /** The choice before, for `pick`. */
  from?: Box;
  /** The place of `on` before the action, as a small image, when the command took the picture. */
  was?: string;
};
export type Move = View & { say?: Words; /** The same moment in the English app, when the page has pictures per language. */ english?: View };

/**
 * How `page check` takes the pictures by itself. These fields stay in the saved
 * content file, so a page can be taken again later. The drawn page never has them.
 */
export const PAGE_DEVICES = ["phone", "computer"] as const;
export type PageDevice = (typeof PAGE_DEVICES)[number];
export type PageScreen = { as?: string; device: PageDevice; lang?: PageLanguage };
/** What a thing on the screen is, before its name: `button:Save`. */
export const TARGET_KINDS = ["button", "field", "switch", "check", "radio", "tab", "link", "menu", "image", "text"] as const;
export type TargetKind = (typeof TARGET_KINDS)[number];
/** The part of the screen to look in, when a name is there twice. */
export const AREA_KINDS = ["dialog", "region", "group", "list", "item", "form", "tabs", "nav"] as const;
export type AreaKind = (typeof AREA_KINDS)[number];
/** What the command measured for one move. It is written by the command, never by hand. */
export type Taken = { picture: string; spot: Box; act?: Act; on?: Box; from?: Box; was?: string };
/** Pictures the command took are here, apart from the agent's own ones. */
export const TAKEN_FOLDER = "taken";
/** A name on the screen, a typed value or a part: the same in both languages, or one per language. */
export type PerLanguage<T> = T | Partial<Record<PageLanguage, T>>;

export type Step = { where?: Words; do: Words; more?: Words; result?: Words; alt?: Words; moves: Move[] };
export type StepSection = { /** The short name that shortcuts and answers use. */ id?: string; name?: Words; items: Step[] };
export type Shot = { picture: string; text: Words };

export type StepsPart = { type: "steps"; heading?: Words; sections: StepSection[] };
export type ComparePart = { type: "compare"; heading?: Words; items: { before: Shot; after: Shot }[] };
export type NumbersPart = { type: "numbers"; heading?: Words; items: { label: Words; now: number; to: number; unit: Words; note?: Words }[] };
export type ChecksPart = { type: "checks"; heading?: Words; checked: Words[]; notChecked: Words[] };
export type NeedsPart = { type: "needs"; heading?: Words; items: { what: Words; why?: Words }[] };
export type LinksPart = { type: "links"; heading?: Words; items: { label: Words; url: string }[] };

/** Up to three tasks people open the guide for. Each one jumps to its section. */
export type StartPart = { type: "start"; heading?: Words; items: { label: Words; more?: Words; icon: PageIcon; section: string }[] };
/** What each status in the app means. */
export type StatesPart = { type: "states"; heading?: Words; items: { name: Words; means: Words; colour: StateColour; icon: PageIcon }[] };
export type HelpPart = { type: "help"; heading?: Words; items: { ask: Words; answer: Words; section?: string }[] };
export const STATE_COLOURS = ["grey", "blue", "amber", "green", "red"] as const;
export type StateColour = (typeof STATE_COLOURS)[number];

export type PagePart = StepsPart | StartPart | StatesPart | HelpPart | ComparePart | NumbersPart | ChecksPart | NeedsPart | LinksPart;
export type PartType = PagePart["type"];

export type TemplateName = "guide" | "result";

export type TemplatePage = {
  template: TemplateName;
  version: 1;
  title: Words;
  summary: Words;
  /** `YYYY-MM-DD`. */
  date: string;
  status?: { label: Words; done: boolean }[];
  parts: PagePart[];
  /** One language, or Thai and English with a switch. */
  languages: PageLanguage[];
};

export type PictureSize = { width: number; height: number };

/** A mistake, with the exact place in the file. */
export type PageProblem = { at: string; problem: string };

export type ParsedPage =
  | { page: TemplatePage; problems: []; warnings: PageProblem[] }
  | { page: undefined; problems: PageProblem[]; warnings: PageProblem[] };
