/** The parts of a Plan: the live design, choices, what moves, how it works, build order, price and details. */
import { suggestion } from "../ticket-steps";
import type { Checker } from "./checker";
import { PAGE_ICONS } from "./icon-names";
import { TEMPLATE_LIMITS as LIMIT } from "./limits";
import { MERGE_RULES, MONEY_PER, PAGE_DEVICES, type ChipsPart, type DecisionsPart, type DesignPart, type DesignScreen, type DesignState, type DesignStop, type FlowPart, type MergePart, type MergeSide, type MoneyPart, type PagePart, type PartType, type StagesPart, type TechPart, type When, type Words } from "./types";

/** What these parts need from the reader of the whole file. */
export interface PlanReader extends Checker {
  optional<K extends string>(at: string, input: Record<string, unknown>, limits: Record<K, number>): Partial<Record<K, Words>>;
  /** The text of a design file next to the content file, or undefined when it is not there. */
  design(name: string): string | undefined;
  designNames(): string[];
  picture(at: string, value: unknown): string;
}
type Fields = Record<string, unknown>;
type Read<T extends PagePart> = { fields: readonly string[]; read: (check: PlanReader, at: string, input: Fields) => Omit<T, "type" | "heading"> };
type PlanPart = DesignPart | DecisionsPart | MergePart | FlowPart | StagesPart | MoneyPart | ChipsPart | TechPart;

const icon = (check: Checker, at: string, value: unknown) => check.choice(`${at}.icon`, value, PAGE_ICONS, "icon") ?? "circle";

/** A short name inside the file. It is never shown. */
export function shortName(check: Checker, at: string, value: unknown, seen?: Set<string>) {
  if (typeof value !== "string" || value.length > LIMIT.id || !/^[A-Za-z][A-Za-z0-9_-]*$/.test(value)) {
    check.fail(at, value === undefined ? "is missing" : `must be a short name such as "pay": letters, numbers, "-" and "_", at most ${LIMIT.id}`);
    return "";
  }
  if (seen?.has(value)) check.fail(at, `"${value}" is there twice`);
  seen?.add(value);
  return value;
}

/** A question and its answer. Whether both exist is compared at the end, because the questions may stand further down. */
function when(check: Checker, at: string, value: unknown): When | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value) || !Object.keys(value).length || Object.values(value).some(item => typeof item !== "string")) {
    check.fail(at, 'must name a question and its answer, for example { "how": "qr" }');
    return undefined;
  }
  return value as When;
}

function state(check: Checker, at: string, value: unknown): DesignState | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) { check.fail(at, "must be an object { … }"); return undefined; }
  const entries = Object.entries(value);
  if (entries.length > LIMIT.designState) check.fail(at, `has ${entries.length} values; the limit is ${LIMIT.designState}`);
  for (const [key, item] of entries) {
    if (key === "at" || key === "answers") check.fail(`${at}.${key}`, "is set by the page itself");
    else if (item !== null && !["string", "number", "boolean"].includes(typeof item) || typeof item === "string" && item.length > LIMIT.value) check.fail(`${at}.${key}`, "must be short text, a number, true, false or null");
  }
  return value as DesignState;
}

const todo = (check: Checker, at: string, value: unknown) => value === undefined ? undefined
  : check.list(at, value, { min: 0, max: LIMIT.designDo }, (item, place) => {
    if (typeof item !== "string" || !item || item.length > LIMIT.optionHint) check.fail(place, 'must be the data-a name of a button or a field, for example "save"');
    return String(item);
  });

/** The one file with code. It runs in a locked frame of its own, so only what cannot work there is refused. */
function designCode(check: PlanReader, at: string, value: unknown) {
  if (typeof value !== "string" || !value) { check.fail(at, value === undefined ? 'is missing. Write the name of the design file, for example "design.html"' : "must be the name of an .html file next to the JSON file"); return { file: "", code: "", pictures: [] }; }
  const file = value.normalize("NFC").replace(/^\.\//, ""), code = check.design(file);
  if (code === undefined) { check.fail(at, `"${value}" is not next to the JSON file.${suggestion(file, check.designNames())}`); return { file, code: "", pictures: [] }; }
  const bytes = new TextEncoder().encode(code).length;
  if (bytes > LIMIT.designBytes) check.fail(at, `"${file}" is ${Math.ceil(bytes / 1024)} KB; the limit is ${LIMIT.designBytes / 1024} KB. Leave out rows and styles nobody needs`);
  const outside = /(?:\bsrc|\bhref|xlink:href)\s*=\s*["']?\s*(?:https?:)?\/\/[^"'\s>]+|url\(\s*["']?(?:https?:)?\/\/[^)]+\)|@import[^;]+/i.exec(code)?.[0];
  if (outside) check.fail(at, `"${file}" loads something from outside (${outside.slice(0, 60)}). A design has everything inside it; a picture is {{name.png}}`);
  if (!/\bdraw\b\s*(?:=|\()/.test(code) && !/<template\b[^>]*\bdata-screen\b/i.test(code)) check.fail(at, `"${file}" draws nothing. It needs a function draw(), or one <template data-screen="…"> per screen`);
  if (/\binfinite\b/.test(code)) check.warn(at, `"${file}" has an animation that never stops. Give it a number of times`);
  const pictures = [...new Set([...code.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g)].map(match => match[1]))].map(name => check.picture(at, name));
  return { file, code, pictures };
}

export function readDesign(check: PlanReader, at: string, input: Fields): Omit<DesignPart, "type" | "heading"> {
  const file = designCode(check, `${at}.file`, input.file);
  let size: DesignPart["size"] = [390, 844];
  if (input.size !== undefined) {
    const [width, height] = Array.isArray(input.size) && input.size.length === 2 ? input.size as unknown[] : [];
    if (typeof width !== "number" || typeof height !== "number" || width < 320 || width > 440 || height < 560 || height > 960) check.fail(`${at}.size`, "must be the width and height of a phone, for example [390, 844]");
    else size = [Math.round(width), Math.round(height)];
  }
  const screens: Record<string, DesignScreen> = {}, given = input.screens;
  if (!given || typeof given !== "object" || Array.isArray(given) || !Object.keys(given).length) check.fail(`${at}.screens`, given === undefined ? "is missing" : 'must be { "pay": { … } } with at least one screen');
  else {
    const entries = Object.entries(given);
    if (entries.length > LIMIT.designScreens) check.fail(`${at}.screens`, `has ${entries.length} screens; the limit is ${LIMIT.designScreens}`);
    for (const [name, value] of entries.slice(0, LIMIT.designScreens)) {
      const place = `${at}.screens.${name}`, screen = check.fields(place, value, ["on", "name", "note", "set", "do", "when"]);
      shortName(check, place, name);
      const set = state(check, `${place}.set`, screen.set), list = todo(check, `${place}.do`, screen.do), only = when(check, `${place}.when`, screen.when);
      screens[name] = {
        on: check.choice(`${place}.on`, screen.on, PAGE_DEVICES, "device") ?? "phone",
        name: check.words(`${place}.name`, screen.name, LIMIT.screenName), note: check.words(`${place}.note`, screen.note, LIMIT.screenNote),
        ...(set ? { set } : {}), ...(list?.length ? { do: list } : {}), ...(only ? { when: only } : {}),
      };
    }
  }
  const known = Object.keys(screens), used = new Set<string>();
  const routes = check.list(`${at}.routes`, input.routes, { max: LIMIT.designRoutes }, (value, place) => {
    const route = check.fields(place, value, ["name", "icon", "when", "path"]), only = when(check, `${place}.when`, route.when);
    const path = check.list(`${place}.path`, route.path, { max: LIMIT.designPath }, (item, step): DesignStop => {
      const stop = typeof item === "string" ? { id: item } : check.fields(step, item, ["id", "note", "set", "do"]);
      if (typeof stop.id !== "string" || !known.includes(stop.id)) check.fail(typeof item === "string" ? step : `${step}.id`, `${JSON.stringify(stop.id ?? "")} is not one of the screens.${suggestion(String(stop.id ?? ""), known)}`);
      used.add(String(stop.id));
      const set = state(check, `${step}.set`, stop.set), list = todo(check, `${step}.do`, stop.do);
      return { id: String(stop.id), ...check.optional(step, stop, { note: LIMIT.screenNote }), ...(set ? { set } : {}), ...(list ? { do: list } : {}) };
    });
    return { name: check.words(`${place}.name`, route.name, LIMIT.routeName), icon: route.icon === undefined ? "circle" as const : icon(check, place, route.icon), ...(only ? { when: only } : {}), path };
  });
  for (const name of known) if (routes.length && !used.has(name)) check.fail(`${at}.screens.${name}`, "is in no path, so nobody sees it");
  if (routes.length === 1) check.warn(`${at}.routes`, "show only the case where everything goes right. Add one where it says no, for example a wrong slip");
  // The first way is always there, whatever somebody chose.
  if (routes[0]?.when) check.fail(`${at}.routes[0].when`, "is not used here: the first path is always shown");
  return { ...file, size, screens, routes };
}

function readDecisions(check: PlanReader, at: string, input: Fields): Omit<DecisionsPart, "type" | "heading"> {
  const seen = new Set<string>();
  return { questions: check.list(`${at}.questions`, input.questions, { max: LIMIT.questions }, (value, place) => {
    const question = check.fields(place, value, ["id", "prompt", "show", "options"]), options = new Set<string>();
    if (question.show !== undefined && typeof question.show !== "string") check.fail(`${place}.show`, "must be the name of a screen");
    return {
      id: shortName(check, `${place}.id`, question.id, seen), prompt: check.words(`${place}.prompt`, question.prompt, LIMIT.prompt),
      ...(typeof question.show === "string" ? { show: question.show } : {}),
      options: check.list(`${place}.options`, question.options, { min: 2, max: LIMIT.options }, (item, spot) => {
        const option = check.fields(spot, item, ["id", "label", "hint", "icon", "colour", "recommended"]), name = shortName(check, `${spot}.id`, option.id, options);
        if (name === "unsure" || name === "other") check.fail(`${spot}.id`, `"${name}" is always there by itself`);
        if (option.colour !== undefined && (typeof option.colour !== "string" || !/^#[0-9a-f]{6}$/i.test(option.colour))) check.fail(`${spot}.colour`, 'must be a colour such as "#a8325f"');
        return {
          id: name, label: check.words(`${spot}.label`, option.label, LIMIT.optionLabel), ...check.optional(spot, option, { hint: LIMIT.optionHint }),
          ...(option.icon === undefined ? {} : { icon: icon(check, spot, option.icon) }), ...(typeof option.colour === "string" ? { colour: option.colour } : {}),
          recommended: option.recommended === undefined ? false : check.flag(`${spot}.recommended`, option.recommended),
        };
      }),
    };
  }) };
}

function side(check: PlanReader, at: string, value: unknown): MergeSide {
  const input = check.fields(at, value, ["name", "note"]);
  return { name: check.words(`${at}.name`, input.name, LIMIT.mergeText), ...check.optional(at, input, { note: LIMIT.mergeText }) };
}

function readMerge(check: PlanReader, at: string, input: Fields): Omit<MergePart, "type" | "heading"> {
  const texts = (key: "has" | "items", min: number) => check.list(`${at}.${key}`, input[key], { min, max: LIMIT.mergeItems }, (item, place) => check.words(place, item, LIMIT.mergeText));
  const from = side(check, `${at}.from`, input.from), to = side(check, `${at}.to`, input.to), items = texts("items", 1), has = texts("has", 0);
  const after = input.after === undefined ? undefined : check.fields(`${at}.after`, input.after, ["from", "to"]);
  const rules = check.list(`${at}.rules`, input.rules, { min: 0, max: LIMIT.mergeRules }, (value, place) => {
    const rule = check.fields(place, value, ["do", "what"]);
    return { do: check.choice(`${place}.do`, rule.do, MERGE_RULES, "rule") ?? "moves" as const, what: check.words(`${place}.what`, rule.what, LIMIT.line) };
  });
  return { from, to, has, items, rules, ...(after ? { after: { ...(after.from === undefined ? {} : { from: side(check, `${at}.after.from`, after.from) }), ...(after.to === undefined ? {} : { to: side(check, `${at}.after.to`, after.to) }) } } : {}) };
}

function readFlow(check: PlanReader, at: string, input: Fields): Omit<FlowPart, "type" | "heading"> {
  const lanes = check.list(`${at}.lanes`, input.lanes, { max: LIMIT.lanes }, (item, place) => check.words(place, item, LIMIT.nodeLabel)), seen = new Set<string>();
  const nodes = check.list(`${at}.nodes`, input.nodes, { min: 2, max: LIMIT.nodes }, (value, place) => {
    const node = check.fields(place, value, ["id", "lane", "icon", "label", "note"]), lane = check.number(`${place}.lane`, node.lane, { max: Math.max(0, lanes.length - 1) });
    if (!Number.isInteger(lane)) check.fail(`${place}.lane`, "must be a whole number: 0 is the first lane");
    return { id: shortName(check, `${place}.id`, node.id, seen), lane, icon: icon(check, place, node.icon), label: check.words(`${place}.label`, node.label, LIMIT.nodeLabel), note: check.words(`${place}.note`, node.note, LIMIT.screenNote) };
  });
  const order = nodes.map(node => node.id), used = new Set<string>();
  const routes = check.list(`${at}.routes`, input.routes, { max: LIMIT.flowRoutes }, (value, place) => {
    const route = check.fields(place, value, ["label", "path", "back", "when"]), only = when(check, `${place}.when`, route.when);
    const path = check.list(`${place}.path`, route.path, { min: 2, max: LIMIT.flowPath }, (item, step) => {
      if (!order.includes(String(item))) check.fail(step, `${JSON.stringify(item)} is not one of the boxes.${suggestion(String(item), order)}`);
      used.add(String(item));
      return String(item);
    });
    path.forEach((item, step) => { if (step && item === path[step - 1]) check.fail(`${place}.path[${step}]`, "is the same box as before"); });
    const returns = path.some((item, step) => step > 0 && order.indexOf(item) < order.indexOf(path[step - 1]));
    if (returns && route.back === undefined) check.fail(`${place}.back`, "is missing. The path goes back, so say why");
    if (!returns && route.back !== undefined) check.fail(`${place}.back`, "is only used when the path goes back to an earlier box");
    return { label: check.words(`${place}.label`, route.label, LIMIT.routeName), path, ...check.optional(place, route, { back: LIMIT.screenNote }), ...(only ? { when: only } : {}) };
  });
  if (routes[0]?.when) check.fail(`${at}.routes[0].when`, "is not used here: the first path is always shown");
  nodes.forEach((node, index) => { if (routes.length && node.id && !used.has(node.id)) check.fail(`${at}.nodes[${index}]`, `"${node.id}" is in no path`); });
  return { lanes, nodes, routes };
}

function readMoney(check: PlanReader, at: string, input: Fields): Omit<MoneyPart, "type" | "heading"> {
  const seen = new Set<string>();
  const items = check.list(`${at}.items`, input.items, { max: LIMIT.prices }, (value, place) => {
    const item = check.fields(place, value, ["id", "icon", "label", "hint", "price", "per", "fixed", "on", "when"]), only = when(check, `${place}.when`, item.when);
    const fixed = item.fixed === undefined ? false : check.flag(`${place}.fixed`, item.fixed), price = check.number(`${place}.price`, item.price, { max: LIMIT.price });
    if (!Number.isInteger(price)) check.fail(`${place}.price`, "must be whole baht");
    if (fixed && item.on !== undefined) check.fail(`${place}.on`, 'is not used with "fixed": it is always included');
    if (only && (fixed || item.on !== undefined)) check.fail(`${place}.when`, 'follows an answer, so leave out "fixed" and "on"');
    return {
      id: shortName(check, `${place}.id`, item.id, seen), icon: icon(check, place, item.icon), label: check.words(`${place}.label`, item.label, LIMIT.optionLabel), ...check.optional(place, item, { hint: LIMIT.optionHint }),
      price, fixed, on: item.on === undefined ? false : check.flag(`${place}.on`, item.on),
      ...(item.per === undefined ? {} : { per: check.choice(`${place}.per`, item.per, MONEY_PER, "period") ?? "month" as const }), ...(only ? { when: only } : {}),
    };
  });
  const pay = check.list(`${at}.pay`, input.pay, { min: 0, max: LIMIT.payments }, (value, place) => {
    const part = check.fields(place, value, ["share", "label"]);
    return { share: check.number(`${place}.share`, part.share, { min: 1, max: 100 }), label: check.words(`${place}.label`, part.label, LIMIT.optionLabel) };
  });
  const shares = pay.reduce((sum, part) => sum + part.share, 0);
  if (pay.length && Math.abs(shares - 100) > 0.001) check.fail(`${at}.pay`, `is ${shares}% together; it must be 100%`);
  return { ...check.optional(at, input, { note: LIMIT.numberNote }), vat: input.vat === undefined ? 0 : check.number(`${at}.vat`, input.vat, { max: 30 }), items, pay };
}

export const PLAN_PARTS: { [K in PlanPart["type"]]: Read<Extract<PlanPart, { type: K }>> } = {
  design: { fields: ["file", "size", "screens", "routes"], read: readDesign },
  decisions: { fields: ["questions"], read: readDecisions },
  merge: { fields: ["from", "to", "has", "items", "after", "rules"], read: readMerge },
  flow: { fields: ["lanes", "nodes", "routes"], read: readFlow },
  stages: { fields: ["items"], read: (check, at, input) => ({ items: check.list(`${at}.items`, input.items, { min: 2, max: LIMIT.stages }, (value, place) => {
    const item = check.fields(place, value, ["icon", "title", "get", "done"]);
    return { icon: icon(check, place, item.icon), title: check.words(`${place}.title`, item.title, LIMIT.stageTitle), get: check.words(`${place}.get`, item.get, LIMIT.screenNote), done: check.words(`${place}.done`, item.done, LIMIT.screenNote) };
  }) }) },
  money: { fields: ["note", "vat", "items", "pay"], read: readMoney },
  chips: { fields: ["items"], read: (check, at, input) => ({ items: check.list(`${at}.items`, input.items, { max: LIMIT.chips }, (value, place) => {
    const item = check.fields(place, value, ["icon", "label"]);
    return { icon: icon(check, place, item.icon), label: check.words(`${place}.label`, item.label, LIMIT.optionLabel) };
  }) }) },
  tech: { fields: ["rows"], read: (check, at, input) => ({ rows: check.list(`${at}.rows`, input.rows, { max: LIMIT.techRows }, (value, place) => {
    const row = check.fields(place, value, ["what", "how"]);
    return { what: check.words(`${place}.what`, row.what, LIMIT.numberLabel), how: check.words(`${place}.how`, row.how, LIMIT.answer) };
  }) }) },
};

/** Names that stand in one part and are used in another. */
export function checkPlan(check: Checker, parts: readonly PagePart[], places: ReadonlyMap<PagePart, string>) {
  const find = <T extends PartType>(type: T) => parts.find((part): part is Extract<PagePart, { type: T }> => part.type === type);
  const decisions = find("decisions"), design = find("design"), flow = find("flow"), money = find("money"), at = (part: PagePart) => places.get(part)!;
  const questions = decisions?.questions ?? [], fits = (place: string, only: When | undefined) => {
    for (const [question, answer] of Object.entries(only ?? {})) {
      const found = questions.find(item => item.id === question);
      if (!found) check.fail(`${place}.when.${question}`, `is not one of the questions in "decisions".${suggestion(question, questions.map(item => item.id))}`);
      else if (!found.options.some(option => option.id === answer)) check.fail(`${place}.when.${question}`, `"${answer}" is not one of its answers.${suggestion(answer, found.options.map(option => option.id))}`);
    }
  };
  if (design) {
    for (const [name, screen] of Object.entries(design.screens)) fits(`${at(design)}.screens.${name}`, screen.when);
    design.routes.forEach((route, index) => {
      fits(`${at(design)}.routes[${index}]`, route.when);
      if (route.path.length && route.path.every(stop => design.screens[stop.id]?.when)) check.fail(`${at(design)}.routes[${index}].path`, 'needs one screen without "when"');
    });
  }
  flow?.routes.forEach((route, index) => fits(`${at(flow)}.routes[${index}]`, route.when));
  money?.items.forEach((item, index) => fits(`${at(money)}.items[${index}]`, item.when));
  // The app asks these too, so a plan can ask no more than one customer question can hold.
  const extras = questions.length ? money?.items.filter(item => !item.fixed && !item.when) ?? [] : [];
  if (extras.length > LIMIT.options) check.fail(`${at(money!)}.items`, `has ${extras.length} rows people can switch on; with questions the limit is ${LIMIT.options}`);
  money?.items.forEach((item, index) => { if (["unsure", "other", "none"].includes(item.id)) check.fail(`${at(money)}.items[${index}].id`, `"${item.id}" has a meaning of its own; use another name`); });
  questions.forEach((question, index) => {
    if (question.id === "extras") check.fail(`${at(decisions!)}.questions[${index}].id`, '"extras" is the question about the prices; use another name');
    if (question.show === undefined) return;
    const names = Object.keys(design?.screens ?? {});
    if (!names.includes(question.show)) check.fail(`${at(decisions!)}.questions[${index}].show`, `"${question.show}" is not one of the screens.${suggestion(question.show, names)}`);
  });
}
