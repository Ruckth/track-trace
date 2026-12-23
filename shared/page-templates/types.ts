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

export type Move = {
  picture: string;
  spot: Box;
  act: Act;
  /** The exact place of the typed text, the switch, the number or the photo. */
  on?: Box;
  /** The choice before, for `pick`. */
  from?: Box;
  say?: Words;
};

export type Step = { where?: Words; do: Words; more?: Words; result?: Words; alt?: Words; moves: Move[] };
export type StepSection = { name?: Words; items: Step[] };
export type Shot = { picture: string; text: Words };

export type StepsPart = { type: "steps"; heading?: Words; sections: StepSection[] };
export type ComparePart = { type: "compare"; heading?: Words; items: { before: Shot; after: Shot }[] };
export type NumbersPart = { type: "numbers"; heading?: Words; items: { label: Words; now: number; to: number; unit: Words; note?: Words }[] };
export type ChecksPart = { type: "checks"; heading?: Words; checked: Words[]; notChecked: Words[] };
export type NeedsPart = { type: "needs"; heading?: Words; items: { what: Words; why?: Words }[] };
export type LinksPart = { type: "links"; heading?: Words; items: { label: Words; url: string }[] };

export type PagePart = StepsPart | ComparePart | NumbersPart | ChecksPart | NeedsPart | LinksPart;
export type PartType = PagePart["type"];

export type TemplateName = "result";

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
