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
/** If this happens: a question, its answer, and what to do. */
export type HelpItem = {
  ask: Words; /** Left out only when nobody knows it yet and `open` says who can. */ answer?: Words; icon?: PageIcon; steps?: Words[]; look?: Look; section?: string;
  /** Left out: the page says nothing about it. */
  tested?: boolean;
  /** What nobody can answer yet, and who should. */
  open?: { ask: Words; who: Words };
};
export type HelpPart = { type: "help"; heading?: Words; items: HelpItem[] };
export const STATE_COLOURS = ["grey", "blue", "amber", "green", "red"] as const;
export type StateColour = (typeof STATE_COLOURS)[number];

/** What the design file remembers between screens. The page can set it, so a step always starts from the same place. */
export type DesignState = Record<string, string | number | boolean | null>;
/** Shown only while the reader's choices are these. */
export type When = Record<string, string>;
/** One screen of a live design. `do` names the buttons and fields a person uses there, in order. */
export type DesignScreen = { on: PageDevice; name: Words; note: Words; set?: DesignState; do?: string[]; when?: When };
export type DesignStop = { id: string; note?: Words; set?: DesignState; do?: string[] };
export type DesignPart = {
  type: "design"; heading?: Words;
  /** The one file of code an agent writes, next to the content file. */
  file: string;
  /** Its text, and the pictures it uses as `{{name.png}}`. */
  code: string;
  pictures: string[];
  /** The phone the design was made for, in points. */
  size: [width: number, height: number];
  screens: Record<string, DesignScreen>;
  /** What can happen, one after the other. The first one is the normal way. */
  routes: { name: Words; icon: PageIcon; when?: When; path: DesignStop[] }[];
};
export type DecisionsPart = { type: "decisions"; heading?: Words; questions: {
  id: string; prompt: Words; /** The screen of the design that shows this choice best. */ show?: string;
  options: { id: string; label: Words; hint?: Words; icon?: PageIcon; colour?: string; recommended: boolean }[];
}[] };
export type MergeSide = { name: Words; note?: Words };
export type MergePart = {
  type: "merge"; heading?: Words; from: MergeSide; to: MergeSide; has: Words[]; items: Words[];
  after?: { from?: MergeSide; to?: MergeSide }; rules: { do: MergeRule; what: Words }[];
};
/** Moves today, is added first, or stays behind. */
export const MERGE_RULES = ["moves", "first", "stays"] as const;
export type MergeRule = (typeof MERGE_RULES)[number];
export type FlowPart = {
  type: "flow"; heading?: Words; lanes: Words[];
  nodes: { id: string; lane: number; icon: PageIcon; label: Words; note: Words }[];
  /** `back` is said when the path returns to an earlier box. */
  routes: { label: Words; path: string[]; back?: Words; when?: When }[];
};
export type StagesPart = { type: "stages"; heading?: Words; items: { icon: PageIcon; title: Words; get: Words; done: Words }[] };
/** Prices in whole baht. The page counts, so a total can never be wrong. */
export type MoneyPart = {
  type: "money"; heading?: Words; note?: Words; vat: number;
  items: { id: string; icon: PageIcon; label: Words; hint?: Words; price: number; per?: MoneyPer; fixed: boolean; on: boolean; when?: When }[];
  pay: { share: number; label: Words }[];
};
export const MONEY_PER = ["month", "year"] as const;
export type MoneyPer = (typeof MONEY_PER)[number];
export type ChipsPart = { type: "chips"; heading?: Words; items: { icon: PageIcon; label: Words }[] };
export type TechPart = { type: "tech"; heading?: Words; rows: { what: Words; how: Words }[] };

/** What is left before something can open. `now` and `waiting` are counted in `tasks.ts`, never written. */
export type SubTask = { what: Words; /** Yes or no, or so many out of `of`. */ done: boolean | number; of?: number; note?: Words };
export type TaskItem = {
  id: string; title: Words; who: Words[]; doneWhen?: Words; done: boolean; after: string[]; sub: SubTask[];
  /** A message somebody can send, with its line breaks. */
  say?: { to: Words; text: Words };
};
/** `idea`: somebody thought of it, but nobody decided. */
export type GateAnswer = { words: Words; idea: boolean };
export type GateItem = { gate: Words; decides?: GateAnswer; stop?: GateAnswer; back?: GateAnswer; open: boolean };
export type TasksPart = { type: "tasks"; heading?: Words; items: (TaskItem | GateItem)[] };

/** How much a problem hurts. */
export const HEAT_LEVELS = ["serious", "medium", "small"] as const;
export type HeatLevel = (typeof HEAT_LEVELS)[number];
export const HEAT_STATUSES = ["fixed", "half", "planned"] as const;
export type HeatStatus = (typeof HEAT_STATUSES)[number];
/** A screen with one place on it, in each language of the app when they are different pictures. */
export type Look = View & { english?: View };
/** One fact, where it stands in two systems. */
export type PairSide = (Look & { shows: Words }) | { none: Words };
export type PairFact = { label: Words; here: PairSide; there: PairSide };
export type PairCase = { name: Words; /** Whether somebody looked at both sides. */ tested: boolean; facts: PairFact[]; result: Words; sent?: Words; kept?: Words };
export type PairsPart = { type: "pairs"; heading?: Words; sides: [Words, Words]; cases: PairCase[] };
/** One export: the column both files share, the amount, and what else may leave the computer. */
export type MatchFile = { file: string; key: string; amount: string; name?: string; note?: string; /** Rows that do not count, by column and value. */ skip?: Record<string, string[]>; /** Several lines belong to one number. */ sum?: boolean };
/** Satang, then the other number, the note, and how often it is there when that is more than once. */
export type MatchSide = [amount: number, name?: string | null, note?: string | null, times?: number];
export type MatchRow = [key: string, here: MatchSide | null, there: MatchSide | null];
/** What the command read. `same`: rows that agree when they are too many to list. */
export type MatchRead = { date: string; skipped: [number, number]; rows: MatchRow[]; same?: { count: number; amount: number } };
export type MatchPart = { type: "match"; heading?: Words; sides: [Words, Words]; here: MatchFile; there: MatchFile; fix: { amount?: Words; missing?: Words; twice?: Words }; read: MatchRead };
export type HeatItem = {
  place: string; kind: string; level: HeatLevel; label: Words; problem: Words; fix: Words; status: HeatStatus;
  before: Look; /** Always there for what is fixed, also when it is half fixed. */ after?: Look;
};
/** What is wrong, by screen and by kind. The page counts, so a total can never be wrong. */
export type HeatPart = {
  type: "heat"; heading?: Words; note?: Words;
  places: { id: string; name: Words; who?: Words }[]; kinds: { id: string; name: Words }[]; items: HeatItem[];
};

export type PagePart = StepsPart | StartPart | StatesPart | HelpPart | ComparePart | NumbersPart | ChecksPart | NeedsPart | LinksPart
  | TasksPart | PairsPart | MatchPart | HeatPart | DesignPart | DecisionsPart | MergePart | FlowPart | StagesPart | MoneyPart | ChipsPart | TechPart;
export type PartType = PagePart["type"];

export type TemplateName = "guide" | "plan" | "result" | "check";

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
