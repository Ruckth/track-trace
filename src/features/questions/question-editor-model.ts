/** Pure editing rules for a question set: no React and no Convex. */
import {
  ASK_LIMITS, normalizeQuestions, STORED_ANSWER_WORDS,
  type AskAnswerType, type AskExample, type AskOption, type AskQuestion,
} from "../../../shared/customer-asks";

export type EditorContent = { title: string; questions: AskQuestion[]; neededBy?: number };
export type CaseKind = "none" | "text" | "code";

export type EditorAction =
  | { type: "title"; title: string }
  | { type: "neededBy"; neededBy?: number }
  | { type: "add" }
  | { type: "delete"; index: number }
  | { type: "move"; index: number; by: -1 | 1 }
  | { type: "prompt"; index: number; prompt: string }
  | { type: "answer"; index: number; answer: AskAnswerType }
  | { type: "required"; index: number; required: boolean }
  | { type: "case"; index: number; value?: AskExample }
  | { type: "addOption"; index: number }
  | { type: "removeOption"; index: number; option: number }
  | { type: "label"; index: number; option: number; label: string }
  | { type: "hint"; index: number; option: number; hint: string }
  | { type: "recommend"; index: number; option: number }
  | { type: "example"; index: number; option: number; value?: AskExample }
  | { type: "replace"; content: EditorContent };

export function nextId(prefix: string, items: { id: string }[]) {
  let number = 1;
  while (items.some(item => item.id === `${prefix}${number}`)) number++;
  return `${prefix}${number}`;
}

const emptyOption = (options: AskOption[]): AskOption => ({ id: nextId("o", options), label: "" });
/** A choice question always starts with the two rows it needs. */
function padOptions(options: AskOption[]) {
  const result = [...options];
  while (result.length < ASK_LIMITS.minOptions) result.push(emptyOption(result));
  return result;
}

export const emptyQuestion = (questions: AskQuestion[]): AskQuestion =>
  ({ id: nextId("q", questions), prompt: "", answer: "one", required: true, options: padOptions([]) });
export const emptyContent = (): EditorContent => ({ title: "", questions: [emptyQuestion([])] });
/** A saved set as the editor shows it: written answers keep two spare rows in case the type changes. */
export const editorContent = (title: string, questions: AskQuestion[], neededBy?: number): EditorContent => ({
  title, questions: questions.length ? questions.map(question => ({ ...question, options: padOptions(question.options) })) : emptyContent().questions,
  ...(neededBy === undefined ? {} : { neededBy }),
});

/** Nothing typed yet, so there is nothing worth keeping as a draft. */
export function isBlank({ title, questions, neededBy }: EditorContent) {
  const [first] = questions;
  return !title.trim() && neededBy === undefined && questions.length === 1 && !first.prompt.trim() && !first.case
    && first.answer === "one" && first.required
    && first.options.every(option => !option.label.trim() && !option.hint?.trim() && !option.example && !option.recommended);
}

/** Exactly what is sent to be saved, in the server's own normal form. */
export function savePayload({ title, questions, neededBy }: EditorContent) {
  return { title: title.trim(), questions: normalizeQuestions(questions), ...(neededBy === undefined ? {} : { neededBy }) };
}

function setOptional<T extends object, K extends keyof T>(value: T, key: K, next: T[K] | undefined): T {
  const result = { ...value };
  if (next === undefined) delete result[key];
  else result[key] = next;
  return result;
}

export function editorReducer(content: EditorContent, action: EditorAction): EditorContent {
  if (action.type === "replace") return action.content;
  if (action.type === "title") return { ...content, title: action.title };
  if (action.type === "neededBy") return setOptional(content, "neededBy", action.neededBy);
  const { questions } = content;
  if (action.type === "add") return questions.length >= ASK_LIMITS.questions ? content : { ...content, questions: [...questions, emptyQuestion(questions)] };
  const { index } = action;
  if (!questions[index]) return content;
  if (action.type === "delete") return questions.length === 1 ? content : { ...content, questions: questions.filter((_, i) => i !== index) };
  if (action.type === "move") {
    const to = index + action.by;
    if (!questions[to]) return content;
    const result = [...questions];
    [result[index], result[to]] = [result[to], result[index]];
    return { ...content, questions: result };
  }
  const question = questions[index];
  const update = (next: AskQuestion) => ({ ...content, questions: questions.map((item, i) => i === index ? next : item) });
  const option = (at: number, next: (value: AskOption) => AskOption) =>
    update({ ...question, options: question.options.map((item, i) => i === at ? next(item) : item) });
  switch (action.type) {
    case "prompt": return update({ ...question, prompt: action.prompt });
    case "answer": return update({ ...question, answer: action.answer, options: padOptions(question.options) });
    case "required": return update({ ...question, required: action.required });
    case "case": return update(setOptional(question, "case", action.value));
    case "addOption": return question.options.length >= ASK_LIMITS.maxOptions ? content
      : update({ ...question, options: [...question.options, emptyOption(question.options)] });
    case "removeOption": return question.options.length <= ASK_LIMITS.minOptions ? content
      : update({ ...question, options: question.options.filter((_, i) => i !== action.option) });
    case "label": return option(action.option, item => ({ ...item, label: action.label }));
    case "hint": return option(action.option, item => setOptional(item, "hint", action.hint || undefined));
    // One recommendation for "pick one"; "pick many" may recommend several.
    case "recommend": {
      const on = !question.options[action.option]?.recommended;
      return update({ ...question, options: question.options.map((item, i) => i === action.option
        ? setOptional(item, "recommended", on ? true : undefined)
        : on && question.answer === "one" ? setOptional(item, "recommended", undefined) : item) });
    }
    case "example": return option(action.option, item => setOptional(item, "example", action.value));
  }
}

/** Switching a case or example between text and code keeps what was typed. */
export function asKind(value: AskExample | undefined, kind: CaseKind): AskExample | undefined {
  if (kind === "none") return undefined;
  const typed = !value ? "" : value.kind === "code" ? value.body || value.text || "" : value.text;
  return kind === "code" ? { kind, body: typed } : { kind, text: typed };
}

export const neededByDays = [0, 1, 3, 7] as const;
export type NeededByChoice = "" | "0" | "1" | "3" | "7" | "other";

/** The end of the day `days` from now, on the writer's calendar. */
export function endOfDay(days: number, now: number) {
  const date = new Date(now);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, 23, 59, 59, 999).getTime();
}
export function neededByChoice(neededBy: number | undefined, now: number): NeededByChoice {
  if (neededBy === undefined) return "";
  const days = neededByDays.find(value => endOfDay(value, now) === neededBy);
  return days === undefined ? "other" : `${days}`;
}
