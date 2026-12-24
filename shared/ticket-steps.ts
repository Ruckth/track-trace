/**
 * Steps of a big Ticket: the states, limits, plan file and update grammar the
 * app, the CLI and the Convex domain all share.
 */
import { ConvexError } from "convex/values";

export const STEP_STATES = ["todo", "in_progress", "check", "stuck", "done", "skip"] as const;
export type StepState = (typeof STEP_STATES)[number];

export const STEP_LIMITS = {
  kinds: 8, stepsPerKind: 8, parts: 60, updates: 100,
  name: 40, stepName: 24, say: 280, question: 200, choices: 4, choice: 40, note: 500, answer: 500, links: 6,
} as const;

export type StepKind = { key: string; name: string; steps: Array<{ key: string; name: string }> };
export type PlanPart = { key: string; name: string; kind: string; skip: string[] };
export type PlanInput = { kinds: StepKind[]; parts: PlanPart[] };

const kind = (key: string, name: string, steps: Array<[string, string]>): StepKind =>
  ({ key, name, steps: steps.map(([stepKey, stepName]) => ({ key: stepKey, name: stepName })) });

/** Offered when staff add steps by hand, and used by a plan file that names no steps. */
export const STARTER_KINDS: readonly StepKind[] = [
  kind("screens", "Screens", [["design", "Design"], ["build", "Build"], ["thai", "Thai"], ["test", "Test"], ["live", "Live"]]),
  kind("server", "Server", [["plan", "Plan"], ["build", "Build"], ["move", "Move"], ["test", "Test"], ["live", "Live"]]),
  kind("devices", "Devices", [["order", "Order"], ["set-up", "Set up"], ["test", "Test"]]),
  kind("guides", "Guides", [["write", "Write"], ["photos", "Photos"], ["share", "Share"]]),
];

export function stepError(code: string, detail?: string) {
  return new ConvexError({ code, ...(detail === undefined ? {} : { detail }) });
}

/** A short, stable word an agent can type. Thai and other letters are kept. */
export function stepKey(name: string) {
  return name.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
}

function text(value: unknown, max: number, code: string, what: string) {
  if (typeof value !== "string") throw stepError(code, `${what} must be text.`);
  const clean = value.normalize("NFC").replace(/\s+/g, " ").trim();
  if (!clean || clean.length > max || /[\u0000-\u001f\u007f]/.test(clean)) {
    throw stepError(code, `${what} must be 1 to ${max} characters.`);
  }
  return clean;
}

export const stepName = (value: unknown) => text(value, STEP_LIMITS.name, "STEP_NAME_INVALID", "A part name");

/** Optional words: blank means none. */
export function stepWords(value: string | undefined, max: number, what: string) {
  if (value === undefined || !value.trim()) return undefined;
  return text(value, max, "STEP_TEXT_INVALID", what);
}

/** `all` is a reserved word in updates, and a part never shares a word with a kind. */
export function uniqueStepKey(base: string, taken: Iterable<string>) {
  const used = new Set([...taken, "all"]);
  const root = base || "part";
  if (!used.has(root)) return root;
  for (let index = 2; ; index += 1) if (!used.has(`${root}-${index}`)) return `${root}-${index}`;
}

export function validateKinds(input: StepKind[]): StepKind[] {
  if (!input.length || input.length > STEP_LIMITS.kinds) throw stepError("STEP_PLAN_INVALID", `A plan needs 1 to ${STEP_LIMITS.kinds} kinds of work.`);
  const seen = new Set<string>(["all"]);
  return input.map(item => {
    const name = text(item.name, STEP_LIMITS.name, "STEP_NAME_INVALID", "A kind name");
    const key = stepKey(item.key);
    if (!key || seen.has(key)) throw stepError("STEP_PLAN_INVALID", `The kind "${name}" is used twice or has no usable name.`);
    seen.add(key);
    if (!item.steps.length || item.steps.length > STEP_LIMITS.stepsPerKind) {
      throw stepError("STEP_PLAN_INVALID", `"${name}" needs 1 to ${STEP_LIMITS.stepsPerKind} steps.`);
    }
    const steps = item.steps.map(step => {
      const label = text(step.name, STEP_LIMITS.stepName, "STEP_NAME_INVALID", "A step name");
      return { key: stepKey(step.key), name: label };
    });
    if (steps.some(step => !step.key) || new Set(steps.map(step => step.key)).size !== steps.length) {
      throw stepError("STEP_PLAN_INVALID", `"${name}" has two steps with the same name.`);
    }
    return { key, name, steps };
  });
}

/** Checks a whole plan and gives every part its own key. */
export function validatePlan(input: PlanInput): PlanInput {
  const kinds = validateKinds(input.kinds);
  if (!input.parts.length || input.parts.length > STEP_LIMITS.parts) {
    throw stepError("STEP_PLAN_INVALID", `A plan needs 1 to ${STEP_LIMITS.parts} parts.`);
  }
  const names = new Set<string>();
  const taken = kinds.map(item => item.key);
  const parts = input.parts.map(part => {
    const name = stepName(part.name);
    const of = kinds.find(item => item.key === part.kind);
    if (!of) throw stepError("STEP_PLAN_INVALID", `"${name}" has an unknown kind of work.`);
    if (names.has(name.toLowerCase())) throw stepError("STEP_PLAN_INVALID", `Two parts are called "${name}".`);
    names.add(name.toLowerCase());
    const key = uniqueStepKey(stepKey(name), taken);
    taken.push(key);
    const skip = [...new Set(part.skip.map(word => {
      const found = of.steps.find(step => step.key === stepKey(word));
      if (!found) throw stepError("STEP_NOT_FOUND", `"${name}" skips "${word}".${suggestion(stepKey(word), of.steps.map(step => step.name))}`);
      return found.key;
    }))];
    if (skip.length === of.steps.length) throw stepError("STEP_PLAN_INVALID", `"${name}" skips every step.`);
    return { key, name, kind: of.key, skip };
  });
  return { kinds, parts };
}

const PLAN_SHAPE = 'Expected { "screens": { "steps": ["Design", "Build"], "parts": { "Receipt": ["Design"] } } }. The list after a part is what to skip.';

/** Reads the `steps.json` an agent writes: kinds of work, their steps, their parts and what each part skips. */
export function parsePlanFile(value: unknown): PlanInput {
  const record = (item: unknown): item is Record<string, unknown> => !!item && typeof item === "object" && !Array.isArray(item);
  const words = (item: unknown): item is string[] => Array.isArray(item) && item.every(word => typeof word === "string");
  if (!record(value) || !Object.keys(value).length) throw stepError("STEP_PLAN_INVALID", PLAN_SHAPE);
  const kinds: StepKind[] = [];
  const parts: PlanPart[] = [];
  for (const [word, entry] of Object.entries(value)) {
    if (!record(entry)) throw stepError("STEP_PLAN_INVALID", `"${word}": ${PLAN_SHAPE}`);
    const extra = Object.keys(entry).find(name => !["name", "steps", "parts"].includes(name));
    if (extra) throw stepError("STEP_PLAN_INVALID", `"${word}" has an unknown field "${extra}". ${PLAN_SHAPE}`);
    const starter = STARTER_KINDS.find(item => item.key === stepKey(word));
    const steps = entry.steps === undefined ? starter?.steps
      : words(entry.steps) ? entry.steps.map(name => ({ key: stepKey(name), name })) : undefined;
    if (!steps) throw stepError("STEP_PLAN_INVALID", `"${word}" needs a list of steps. ${PLAN_SHAPE}`);
    const name = entry.name ?? starter?.name ?? word.charAt(0).toUpperCase() + word.slice(1);
    if (typeof name !== "string") throw stepError("STEP_PLAN_INVALID", `"${word}" has a name that is not text.`);
    const key = stepKey(word);
    kinds.push({ key, name, steps });
    if (words(entry.parts)) parts.push(...entry.parts.map(part => ({ key: "", name: part, kind: key, skip: [] })));
    else if (record(entry.parts)) {
      for (const [part, skip] of Object.entries(entry.parts)) {
        if (!words(skip)) throw stepError("STEP_PLAN_INVALID", `"${part}" needs a list of steps to skip, or [].`);
        parts.push({ key: "", name: part, kind: key, skip });
      }
    } else throw stepError("STEP_PLAN_INVALID", `"${word}" needs parts. ${PLAN_SHAPE}`);
  }
  return validatePlan({ kinds, parts });
}

/** How many letters differ. */
export function letterDistance(a: string, b: string) {
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + Number(a[i - 1] !== b[j - 1]));
    row = next;
  }
  return row[b.length];
}

/** ` Did you mean "x"?` for a close word, otherwise the choices. */
export function suggestion(word: string, options: readonly string[]) {
  const best = options.map(option => ({ option, far: letterDistance(word.toLowerCase(), option.toLowerCase()) })).sort((a, b) => a.far - b.far)[0];
  if (best && best.far <= Math.max(2, Math.floor(word.length / 3))) return ` Did you mean "${best.option}"?`;
  return options.length ? ` Choose from: ${options.slice(0, 12).join(", ")}${options.length > 12 ? `, and ${options.length - 12} more` : ""}.` : "";
}

export type StepUpdate = { target: string; state: StepState };

/** `screens.design=done`; states accept `in-progress` and `to-do` spellings. */
export function parseStepUpdates(words: readonly string[]): StepUpdate[] {
  if (words.length > STEP_LIMITS.updates) throw stepError("STEP_UPDATE_INVALID", `Change at most ${STEP_LIMITS.updates} targets at once.`);
  return words.map(word => {
    const at = word.lastIndexOf("=");
    if (at < 1) throw stepError("STEP_UPDATE_INVALID", `"${word}" must look like screens.design=done.`);
    const spelled = word.slice(at + 1).trim().toLowerCase().replace(/[-\s]+/g, "_");
    const state = spelled === "to_do" ? "todo" : spelled === "to_check" ? "check" : spelled;
    if (!(STEP_STATES as readonly string[]).includes(state)) {
      throw stepError("STEP_STATE_INVALID", `"${word.slice(at + 1)}" is not a step state.${suggestion(state, STEP_STATES)}`);
    }
    return { target: word.slice(0, at).trim().normalize("NFC").toLowerCase(), state: state as StepState };
  });
}

type PlanShape = { kinds: readonly StepKind[]; parts: ReadonlyArray<{ key: string; kind: string }> };

/**
 * What an update names: one step (`receipt.test`), one step across a kind
 * (`screens.design`), a whole part or kind, or `all`.
 */
export function resolveStepTarget(plan: PlanShape, target: string) {
  const dot = target.lastIndexOf(".");
  const head = dot < 0 ? target : target.slice(0, dot);
  const step = dot < 0 ? undefined : target.slice(dot + 1);
  const part = plan.parts.find(item => item.key === head);
  const parts = head === "all" ? [...plan.parts] : part ? [part] : plan.parts.filter(item => item.kind === head);
  const stepsOf = (key: string) => plan.kinds.find(item => item.key === key)?.steps ?? [];
  if (!parts.length) {
    const heads = [...plan.parts.map(item => item.key), ...plan.kinds.map(item => item.key), "all"];
    const tail = step === undefined ? "" : `.${step}`;
    throw stepError("STEP_NOT_FOUND", `"${target}" is not in this plan.${suggestion(target, heads.map(word => word + tail))}`);
  }
  const names = [...new Set(parts.flatMap(item => stepsOf(item.kind).map(entry => entry.key)))];
  if (step !== undefined && !names.includes(step)) {
    throw stepError("STEP_NOT_FOUND", `"${target}" is not in this plan.${suggestion(target, names.map(word => `${head}.${word}`))}`);
  }
  return {
    /** Exactly one named step: the only form that may ask, say or change a finished step. */
    single: Boolean(part && step !== undefined),
    steps: parts.flatMap(item => stepsOf(item.kind).filter(entry => step === undefined || entry.key === step).map(entry => ({ part: item.key, step: entry.key }))),
  };
}

/**
 * What an agent may do to one step. Returns false when nothing changes.
 * Only staff approve a step that waits for a check, skip one after approval,
 * or leave a question unanswered.
 */
export function agentMayChange(from: StepState, to: StepState, single: boolean) {
  if (from === to) return false;
  if (!single) return (from === "todo" || from === "in_progress") && to !== "stuck" && to !== "skip";
  if (from === "skip" || to === "skip") throw stepError("STEP_SKIP_STAFF_ONLY", "Only staff skip a step after the plan is approved.");
  if (to === "done" && from === "check") throw stepError("STEP_NEEDS_CHECK", "Staff must check this step. Leave it as check, or move it back to in_progress.");
  if (to === "done" && from === "stuck") throw stepError("STEP_NEEDS_ANSWER", "Staff have not answered this step. Move it to in_progress if the question no longer matters.");
  return true;
}

export type StepCounts = { done: number; in_progress: number; check: number; stuck: number; todo: number };
export const NO_STEPS: StepCounts = { done: 0, in_progress: 0, check: 0, stuck: 0, todo: 0 };

/** Skipped steps are not counted anywhere. */
export function countSteps(steps: ReadonlyArray<{ state: StepState }>, base: StepCounts = NO_STEPS, sign: 1 | -1 = 1): StepCounts {
  const counts = { ...base };
  for (const { state } of steps) if (state !== "skip") counts[state] += sign;
  return counts;
}

export const stepTotal = (counts: StepCounts) => counts.done + counts.in_progress + counts.check + counts.stuck + counts.todo;
