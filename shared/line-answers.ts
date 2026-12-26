/** Ready answers of the LINE helper: what one may hold, and how one is read off a guide page. Pure. */
import type { LineLocale } from "./line-messages";

/** `on`: how many the AI is asked to pick from. `kept`: how many a Project's list holds at all. */
export const ANSWER_LIMITS = { question: 200, answer: 600, step: 200, steps: 5, on: 40, kept: 100 } as const;

export type AnswerWords = { answer: string; steps: string[] };
export type AnswerWording = AnswerWords & { question: string };
/** One language is enough. */
export type AnswerLanguages = Partial<Record<LineLocale, AnswerWording>>;

/** The language asked for, or else the one it has. */
export const wordingIn = (answer: AnswerLanguages, locale: LineLocale) => answer[locale] ?? answer[locale === "th" ? "en" : "th"]!;
export const languageOf = (text: string): LineLocale => /[฀-๿]/.test(text) ? "th" : "en";

/**
 * The page a save carries. The one an answer has (`kept`) stays until staff choose another, also before the
 * list has loaded and when the list no longer holds it. Another one has to be on the list.
 */
export const pageToSave = <Id extends string>(picked: string, kept: Id | undefined, listed: readonly { id: Id }[] | undefined): Id | undefined =>
  !picked ? undefined : picked === kept ? kept : listed?.find(page => page.id === picked)?.id;

const cut = (text: string, length: number) => {
  const characters = Array.from(text);
  return characters.length <= length ? text : `${characters.slice(0, length - 1).join("")}…`;
};
// A page marks words with `**bold**` and backticks, which a chat would show as they are.
const oneLine = (text: unknown, limit: number) => typeof text === "string" ? cut(text.replace(/\*\*|`/g, "").replace(/\s+/g, " ").trim(), limit) : "";
type Json = Record<string, unknown>;
const record = (value: unknown): Json => value && typeof value === "object" && !Array.isArray(value) ? value as Json : {};
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];

/**
 * What the content file of a guide page gives an answer: its title is the question, its summary the
 * answer, and its first steps the steps. Staff check all of it before it is saved.
 */
export function answerFromPage(content: unknown): AnswerLanguages {
  const page = record(content);
  const steps = list(page.parts).map(record).filter(part => part.type === "steps")
    .flatMap(part => list(part.sections).flatMap(section => list(record(section).items))).map(item => record(item).do).slice(0, ANSWER_LIMITS.steps);
  // A plain text is the same for every reader.
  const read = (words: unknown, locale: LineLocale, limit: number) => oneLine(typeof words === "string" ? words : record(words)[locale], limit);
  // The file as it was sent does not list its languages: they are the ones its texts are written in.
  const texts = [page.title, page.summary, ...steps];
  const written = (["th", "en"] as const).filter(locale => texts.some(words => record(words)[locale] !== undefined));
  const result: AnswerLanguages = {};
  for (const locale of written.length ? written : [languageOf(texts.join(" "))]) {
    const question = read(page.title, locale, ANSWER_LIMITS.question), answer = read(page.summary, locale, ANSWER_LIMITS.answer);
    if (question || answer) result[locale] = { question, answer, steps: steps.map(step => read(step, locale, ANSWER_LIMITS.step)).filter(Boolean) };
  }
  return result;
}
