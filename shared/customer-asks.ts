/**
 * Customer questions: the one set of shapes, limits and checks used by the
 * server, the screens and the Ticket CLI. Pure: no React, no Convex runtime.
 */

export const ASK_LIMITS = {
  questions: 10, minOptions: 2, maxOptions: 6, title: 120, prompt: 300, label: 120, hint: 200,
  text: 2_000, code: 10_000, other: 500, note: 1_000, answer: 5_000, totalChars: 100_000, openPerTicket: 5,
  draftsPerTicket: 5, asksPerTicket: 50, neededByDays: 366, reminderMs: 86_400_000,
} as const;

export type AskKind = "questions" | "yesno";
export type AskState = "draft" | "open" | "answered" | "withdrawn";
export type AskExample = { kind: "text"; text: string } | { kind: "code"; body: string; text?: string };
export type AskOption = { id: string; label: string; hint?: string; recommended?: true; example?: AskExample };
export type AskAnswerType = "one" | "many" | "text";
export type AskQuestion = {
  id: string; prompt: string; answer: AskAnswerType; required: boolean;
  case?: AskExample; options: AskOption[];
};
export type AskAnswer = { questionId: string; choices?: string[]; other?: string; text?: string; note?: string };
export type AskProblem = { question: number; field: "prompt" | "code" | "options" | "label"; option?: number };
export type AskAnswerProblem = "required" | "one_choice" | "unsure_alone" | "unknown_choice" | "other_text" | "too_long" | "invalid";
export type AskAnswerWords = { yes: string; no: string; unsure: string; other: string; none: string };

/** Choices every choice question accepts besides its own options. */
export const ASK_UNSURE = "unsure";
export const ASK_OTHER = "other";

const ID = /^[A-Za-z0-9_-]{1,40}$/;
const invalid = () => new Error("ASK_INVALID");
const tooLarge = () => new Error("ASK_TOO_LARGE");

type Fields = Record<string, unknown>;

function record(value: unknown): Fields {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid();
  return value as Fields;
}

/** Absent reads as empty; anything that is not text is refused. */
function clean(value: unknown, limit: number) {
  if (value === undefined) return "";
  if (typeof value !== "string") throw invalid();
  const text = value.trim();
  if (text.length > limit) throw tooLarge();
  return text;
}

/** Code keeps its indentation; only surrounding blank lines and trailing space go. */
function cleanCode(value: unknown) {
  if (value === undefined) return "";
  if (typeof value !== "string") throw invalid();
  const body = value.replace(/\r\n?/g, "\n").replace(/^(?:[ \t]*\n)+/, "").trimEnd();
  if (body.length > ASK_LIMITS.code) throw tooLarge();
  return body;
}

/** A code example is kept while its body is still blank, so a draft keeps the choice. */
function normalizeExample(input: unknown): AskExample | undefined {
  if (input === undefined) return undefined;
  const example = record(input);
  if (example.kind === "text") {
    const text = clean(example.text, ASK_LIMITS.text);
    return text ? { kind: "text", text } : undefined;
  }
  if (example.kind !== "code") throw invalid();
  const body = cleanCode(example.body);
  const text = clean(example.text, ASK_LIMITS.text);
  return { kind: "code", body, ...(text ? { text } : {}) };
}

function normalizeId(value: unknown, seen: Set<string>) {
  if (typeof value !== "string" || !ID.test(value) || seen.has(value)) throw invalid();
  seen.add(value);
  return value;
}

function normalizeOption(input: unknown, seen: Set<string>): AskOption {
  const option = record(input);
  if (option.id === ASK_UNSURE || option.id === ASK_OTHER) throw invalid();
  const hint = clean(option.hint, ASK_LIMITS.hint);
  const example = normalizeExample(option.example);
  if (option.recommended !== undefined && typeof option.recommended !== "boolean") throw invalid();
  return {
    id: normalizeId(option.id, seen),
    label: clean(option.label, ASK_LIMITS.label),
    ...(hint ? { hint } : {}),
    ...(option.recommended === true ? { recommended: true as const } : {}),
    ...(example ? { example } : {}),
  };
}

const exampleChars = (example: AskExample | undefined) => !example ? 0
  : example.kind === "text" ? example.text.length : example.body.length + (example.text?.length ?? 0);

/** Trims, drops empty optional fields and enforces every limit. Drafts may be incomplete. */
export function normalizeQuestions(input: unknown): AskQuestion[] {
  if (!Array.isArray(input)) throw invalid();
  if (input.length > ASK_LIMITS.questions) throw tooLarge();
  const ids = new Set<string>();
  let total = 0;
  const questions = input.map((raw): AskQuestion => {
    const question = record(raw);
    const { answer } = question;
    if (answer !== "one" && answer !== "many" && answer !== "text") throw invalid();
    if (typeof question.required !== "boolean" || !Array.isArray(question.options)) throw invalid();
    if (answer !== "text" && question.options.length > ASK_LIMITS.maxOptions) throw tooLarge();
    const optionIds = new Set<string>();
    const example = normalizeExample(question.case);
    const result: AskQuestion = {
      id: normalizeId(question.id, ids),
      prompt: clean(question.prompt, ASK_LIMITS.prompt),
      answer,
      required: question.required,
      ...(example ? { case: example } : {}),
      options: answer === "text" ? [] : question.options.map(option => normalizeOption(option, optionIds)),
    };
    total += result.prompt.length + exampleChars(result.case)
      + result.options.reduce((sum, option) => sum + option.label.length + (option.hint?.length ?? 0) + exampleChars(option.example), 0);
    return result;
  });
  if (total > ASK_LIMITS.totalChars) throw tooLarge();
  return questions;
}

/** What still stops a set from being sent. An empty set is a missing first prompt. */
export function questionProblems(questions: AskQuestion[]): AskProblem[] {
  if (!questions.length) return [{ question: 0, field: "prompt" }];
  const problems: AskProblem[] = [];
  questions.forEach((item, question) => {
    if (!item.prompt.trim()) problems.push({ question, field: "prompt" });
    if (item.case?.kind === "code" && !item.case.body.trim()) problems.push({ question, field: "code" });
    if (item.answer === "text") return;
    if (item.options.length < ASK_LIMITS.minOptions) problems.push({ question, field: "options" });
    item.options.forEach((entry, option) => {
      if (!entry.label.trim()) problems.push({ question, field: "label", option });
      if (entry.example?.kind === "code" && !entry.example.body.trim()) problems.push({ question, field: "code", option });
    });
  });
  return problems;
}

/** An answer with empty fields removed; undefined when nothing was said. */
function compactAnswer(question: AskQuestion, answer: AskAnswer): AskAnswer | undefined {
  const choices = question.answer === "text" ? [] : [...new Set(answer.choices ?? [])];
  const other = choices.includes(ASK_OTHER) ? answer.other?.trim() : undefined;
  const text = question.answer === "text" ? answer.text?.trim() : undefined;
  const note = answer.note?.trim();
  if (!choices.length && !text && !note) return undefined;
  return {
    questionId: question.id,
    ...(choices.length ? { choices } : {}),
    ...(other ? { other } : {}),
    ...(text ? { text } : {}),
    ...(note ? { note } : {}),
  };
}

/** The one reason this answer cannot be sent, or undefined. */
export function answerProblem(question: AskQuestion, answer: AskAnswer | undefined): AskAnswerProblem | undefined {
  const choices = [...new Set(answer?.choices ?? [])];
  if (question.answer === "text" ? choices.length > 0 || !!answer?.other?.trim() : !!answer?.text?.trim()) return "invalid";
  if (choices.some(choice => choice !== ASK_UNSURE && choice !== ASK_OTHER && !question.options.some(option => option.id === choice))) return "unknown_choice";
  if (choices.includes(ASK_UNSURE) && choices.length > 1) return "unsure_alone";
  if (question.answer === "one" && choices.length > 1) return "one_choice";
  if (choices.includes(ASK_OTHER) && !answer?.other?.trim()) return "other_text";
  if ((answer?.other?.trim().length ?? 0) > ASK_LIMITS.other || (answer?.note?.trim().length ?? 0) > ASK_LIMITS.note
    || (answer?.text?.trim().length ?? 0) > ASK_LIMITS.answer) return "too_long";
  if (question.required && (question.answer === "text" ? !answer?.text?.trim() : !choices.length)) return "required";
  return undefined;
}

/** Validated answers in question order, without empty entries. */
export function normalizeAnswers(questions: AskQuestion[], answers: unknown): AskAnswer[] {
  if (!Array.isArray(answers)) throw invalid();
  const byId = new Map<string, AskAnswer>();
  for (const raw of answers) {
    const answer = record(raw) as AskAnswer;
    if (!questions.some(question => question.id === answer.questionId) || byId.has(answer.questionId)) throw invalid();
    if (answer.choices !== undefined && (!Array.isArray(answer.choices) || answer.choices.some(choice => typeof choice !== "string"))) throw invalid();
    if ([answer.other, answer.text, answer.note].some(value => value !== undefined && typeof value !== "string")) throw invalid();
    byId.set(answer.questionId, answer);
  }
  return questions.flatMap(question => {
    const answer = byId.get(question.id);
    const problem = answerProblem(question, answer);
    if (problem) throw new Error(problem === "required" ? "ASK_ANSWER_INCOMPLETE" : problem === "too_long" ? "ASK_TOO_LARGE" : "ASK_INVALID");
    const compact = answer && compactAnswer(question, answer);
    return compact ? [compact] : [];
  });
}

/** The single question behind a yes/no ask. */
export function yesNoQuestions(prompt: string): AskQuestion[] {
  return [{ id: "q1", prompt: prompt.trim(), answer: "one", required: true,
    options: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }] }];
}

/** The words a stored summary uses. Readers see their own through `localizeAnswerSummary`. */
export const STORED_ANSWER_WORDS: AskAnswerWords = { yes: "Yes", no: "No", unsure: "Not sure", other: "Other", none: "No answer" };

/** A stored summary with its built-in words in the reader's language. What people wrote stays as written. */
export function localizeAnswerSummary(summary: string, words: AskAnswerWords) {
  const local = new Map((Object.keys(STORED_ANSWER_WORDS) as (keyof AskAnswerWords)[]).map(key => [STORED_ANSWER_WORDS[key], words[key]]));
  return summary.split(" · ").map(part => local.get(part) ?? part).join(" · ");
}

/** An option's label; the built-in Yes and No follow the reader's language. */
export function optionLabel(option: { id: string; label: string }, words: Pick<AskAnswerWords, "yes" | "no">) {
  if (option.id === "yes" && option.label === "Yes") return words.yes;
  if (option.id === "no" && option.label === "No") return words.no;
  return option.label;
}

function choiceLabel(question: AskQuestion, id: string, words: AskAnswerWords) {
  if (id === ASK_UNSURE) return words.unsure;
  if (id === ASK_OTHER) return words.other;
  const option = question.options.find(item => item.id === id);
  return option ? optionLabel(option, words) : id;
}

/** One answer as a short line. Notes are shown separately. */
export function answerText(question: AskQuestion, answer: AskAnswer | undefined, words: AskAnswerWords): string {
  if (question.answer === "text") return answer?.text || words.none;
  return (answer?.choices ?? []).map(id => id === ASK_OTHER && answer?.other || choiceLabel(question, id, words)).join(", ") || words.none;
}

/** Answers as data, the same from `pnpm ticket answers` and the staff "Copy JSON". */
export function answersData(questions: AskQuestion[], answers: AskAnswer[] = []) {
  return questions.map(question => {
    const answer = answers.find(item => item.questionId === question.id);
    return {
      id: question.id, question: question.prompt,
      choices: (answer?.choices ?? []).map(id => ({ id, label: choiceLabel(question, id, STORED_ANSWER_WORDS) })),
      other: answer?.other ?? null, text: answer?.text ?? null, note: answer?.note ?? null,
    };
  });
}

export type AskFileProblem = { code: "ASK_INVALID" | "ASK_TOO_LARGE" | "ASK_INCOMPLETE"; path: string; message: string };
export type AskFileResult =
  | { ok: true; title?: string; questions: AskQuestion[] }
  | { ok: false; problems: AskFileProblem[] };

const where = (question: number, option?: number) => `Question ${question + 1}${option === undefined ? "" : `, option ${option + 1}`}`;

/**
 * The file and paste format: `{ title?, questions: [...] }`. Missing ids become
 * `q1`, `o1`. Every problem names its question and field.
 */
export function parseAskFile(json: unknown): AskFileResult {
  const problems: AskFileProblem[] = [];
  const problem = (code: AskFileProblem["code"], path: string, message: string) => { problems.push({ code, path, message }); };
  const fail = () => ({ ok: false as const, problems });
  let input: unknown = json;
  if (typeof json === "string") {
    try { input = JSON.parse(json); }
    catch { problem("ASK_INVALID", "", "The file is not valid JSON."); return fail(); }
  }
  const object = (value: unknown): value is Fields => !!value && typeof value === "object" && !Array.isArray(value);

  /** Reports unknown keys and wrong or oversized text before normalization, with their path. */
  function fields(value: Fields, path: string, label: string, allowed: string[], texts: Record<string, number> = {}) {
    for (const key of Object.keys(value)) {
      if (!allowed.includes(key)) problem("ASK_INVALID", path ? `${path}.${key}` : key, `${label}: "${key}" is not a supported field.`);
    }
    for (const [key, limit] of Object.entries(texts)) {
      const text = value[key];
      const at = path ? `${path}.${key}` : key;
      if (text === undefined) continue;
      if (typeof text !== "string") problem("ASK_INVALID", at, `${label}: "${key}" must be text.`);
      else if (text.trim().length > limit) problem("ASK_TOO_LARGE", at, `${label}: "${key}" can have at most ${limit} characters.`);
    }
  }
  function example(value: unknown, path: string, label: string) {
    if (value === undefined) return;
    if (!object(value) || (value.kind !== "text" && value.kind !== "code")) {
      problem("ASK_INVALID", `${path}.kind`, `${label}: "kind" must be "text" or "code".`);
      return;
    }
    fields(value, path, label, value.kind === "text" ? ["kind", "text"] : ["kind", "text", "body"],
      { text: ASK_LIMITS.text, ...(value.kind === "code" ? { body: ASK_LIMITS.code } : {}) });
  }
  /** Ids in order, skipping the ones the file already uses. */
  function ids(items: unknown[], prefix: string, path: string) {
    const used = new Set<string>();
    const given = items.map((item, index) => {
      const id = object(item) ? item.id : undefined;
      if (id === undefined) return undefined;
      const at = `${path}[${index}].id`;
      if (typeof id !== "string" || !ID.test(id)) problem("ASK_INVALID", at, `"${at}" must be 1-40 letters, digits, "-" or "_".`);
      else if (used.has(id)) problem("ASK_INVALID", at, `The id "${id}" is used twice.`);
      else if (prefix === "o" && (id === ASK_UNSURE || id === ASK_OTHER)) problem("ASK_INVALID", at, `The id "${id}" is reserved.`);
      else used.add(id);
      return typeof id === "string" ? id : undefined;
    });
    let next = 1;
    return given.map(id => {
      if (id !== undefined) return id;
      while (used.has(`${prefix}${next}`)) next++;
      used.add(`${prefix}${next}`);
      return `${prefix}${next}`;
    });
  }

  if (!object(input)) { problem("ASK_INVALID", "", "The file must be a JSON object with \"questions\"."); return fail(); }
  fields(input, "", "File", ["title", "questions"], { title: ASK_LIMITS.title });
  const list = input.questions;
  if (!Array.isArray(list) || !list.length) { problem("ASK_INVALID", "questions", "\"questions\" must list at least one question."); return fail(); }
  if (list.length > ASK_LIMITS.questions) { problem("ASK_TOO_LARGE", "questions", `A file can have at most ${ASK_LIMITS.questions} questions.`); return fail(); }
  const questionIds = ids(list, "q", "questions");
  const prepared = list.map((raw, question) => {
    const path = `questions[${question}]`;
    const label = where(question);
    if (!object(raw)) { problem("ASK_INVALID", path, `${label} must be an object.`); return undefined; }
    fields(raw, path, label, ["id", "case", "prompt", "answer", "required", "options"], { prompt: ASK_LIMITS.prompt });
    if (raw.answer !== "one" && raw.answer !== "many" && raw.answer !== "text") {
      problem("ASK_INVALID", `${path}.answer`, `${label}: "answer" must be "one", "many" or "text".`);
    }
    if (raw.required !== undefined && typeof raw.required !== "boolean") problem("ASK_INVALID", `${path}.required`, `${label}: "required" must be true or false.`);
    example(raw.case, `${path}.case`, `${label}, case`);
    const options = raw.options === undefined || raw.answer === "text" ? [] : raw.options;
    if (!Array.isArray(options)) { problem("ASK_INVALID", `${path}.options`, `${label}: "options" must be a list.`); return undefined; }
    if (options.length > ASK_LIMITS.maxOptions) {
      problem("ASK_TOO_LARGE", `${path}.options`, `${label}: at most ${ASK_LIMITS.maxOptions} options.`);
      return undefined;
    }
    const optionIds = ids(options, "o", `${path}.options`);
    return {
      ...raw, id: questionIds[question], required: raw.required ?? true,
      options: options.map((entry, option) => {
        const at = `${path}.options[${option}]`;
        if (!object(entry)) { problem("ASK_INVALID", at, `${where(question, option)} must be an object.`); return entry; }
        fields(entry, at, where(question, option), ["id", "label", "hint", "recommended", "example"],
          { label: ASK_LIMITS.label, hint: ASK_LIMITS.hint });
        if (entry.recommended !== undefined && typeof entry.recommended !== "boolean") {
          problem("ASK_INVALID", `${at}.recommended`, `${where(question, option)}: "recommended" must be true or false.`);
        }
        example(entry.example, `${at}.example`, `${where(question, option)}, example`);
        return { ...entry, id: optionIds[option] };
      }),
    };
  });
  if (problems.length) return fail();
  let questions: AskQuestion[];
  try { questions = normalizeQuestions(prepared); }
  catch (error) {
    const code = (error as Error).message === "ASK_TOO_LARGE" ? "ASK_TOO_LARGE" as const : "ASK_INVALID" as const;
    problem(code, "questions", code === "ASK_TOO_LARGE" ? `All text together can have at most ${ASK_LIMITS.totalChars} characters.` : "The questions are not valid.");
    return fail();
  }
  for (const item of questionProblems(questions)) {
    const base = `questions[${item.question}]${item.option === undefined ? "" : `.options[${item.option}]`}`;
    const label = where(item.question, item.option);
    if (item.field === "prompt") problem("ASK_INCOMPLETE", `${base}.prompt`, `${label}: write the question.`);
    else if (item.field === "options") problem("ASK_INCOMPLETE", `${base}.options`, `${label}: add at least ${ASK_LIMITS.minOptions} options.`);
    else if (item.field === "label") problem("ASK_INCOMPLETE", `${base}.label`, `${label}: add a label.`);
    else problem("ASK_INCOMPLETE", `${base}.${item.option === undefined ? "case" : "example"}.body`, `${label}: add the code.`);
  }
  if (problems.length) return fail();
  const title = typeof input.title === "string" ? input.title.trim() : "";
  return { ok: true, ...(title ? { title } : {}), questions };
}
