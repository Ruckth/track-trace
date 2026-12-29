/**
 * What a plan asks, as customer questions. The page itself can never send an
 * answer: the app asks, saves it, and tells the page what to show.
 */
import { ASK_UNSURE, type AskAnswer, type AskQuestion } from "./customer-asks";
import { baht } from "./page-templates/client/sums";
import { plainText } from "./page-templates/html";
import type { DecisionsPart, MoneyPart, TemplatePage, Words } from "./page-templates/types";
import { PAGE_WORDS } from "./page-templates/words";

/** The question about the prices somebody can switch on or off, and "no, thanks" when there is only one. */
export const PAGE_EXTRAS = "extras", PAGE_NO_EXTRA = "none";

/** A priced page's question that asks to go ahead, and its yes. Only that answer tells the LINE group "Price accepted". */
export const PAGE_START = "start", PAGE_START_YES = "yes";
export const priceAccepted = (answers: readonly AskAnswer[]) => answers.some(answer => answer.questionId === PAGE_START && answer.choices?.length === 1 && answer.choices[0] === PAGE_START_YES);
/** The page asks whether to go ahead, so its other answers only choose. */
export const asksToStart = (questions: readonly AskQuestion[]) => questions.some(question => question.id === PAGE_START && question.options.some(option => option.id === PAGE_START_YES));
export const isExtra = (item: MoneyPart["items"][number]) => !item.fixed && !item.when;

/**
 * The questions of a plan, or undefined when it asks nothing. A question has one
 * text for every reader, so a page in two languages asks in Thai.
 */
export function pageQuestions(page: TemplatePage): { title: string; questions: AskQuestion[] } | undefined {
  const decisions = page.parts.find((part): part is DecisionsPart => part.type === "decisions");
  if (page.template !== "plan" || !decisions) return undefined;
  const language = page.languages.includes("th") ? "th" as const : page.languages[0];
  const say = (words: Words) => plainText(typeof words === "string" ? words : words[language] ?? "");
  const extras = page.parts.find((part): part is MoneyPart => part.type === "money")?.items.filter(isExtra) ?? [];
  const per = { month: PAGE_WORDS.perMonth[language], year: PAGE_WORDS.perYear[language] };
  const questions: AskQuestion[] = decisions.questions.map(question => ({
    id: question.id, prompt: say(question.prompt), answer: "one", required: true,
    options: question.options.map(option => ({ id: option.id, label: say(option.label), ...(option.hint ? { hint: say(option.hint) } : {}), ...(option.recommended ? { recommended: true as const } : {}) })),
  }));
  if (extras.length) questions.push({
    id: PAGE_EXTRAS, prompt: PAGE_WORDS.whichExtras[language], answer: extras.length > 1 ? "many" : "one", required: false,
    options: [
      ...extras.map(item => ({
        id: item.id, label: say(item.label), hint: [baht(item.price * 100) + (item.per ? per[item.per] : ""), ...(item.hint ? [say(item.hint)] : [])].join(" · "), ...(item.on ? { recommended: true as const } : {}),
      })),
      ...(extras.length === 1 ? [{ id: PAGE_NO_EXTRA, label: PAGE_WORDS.noExtra[language] }] : []),
    ],
  });
  return { title: say(page.title), questions };
}

/** What the page shows for these answers. Without a clear answer it keeps what the page shows by itself. */
export type PageChoices = { answers: Record<string, string>; extras?: string[] };
export function pageChoices(questions: readonly AskQuestion[], answers: readonly AskAnswer[]): PageChoices {
  const result: PageChoices = { answers: {} };
  for (const { questionId, choices = [] } of answers) {
    const question = questions.find(item => item.id === questionId), known = choices.filter(choice => question?.options.some(option => option.id === choice));
    if (questionId !== PAGE_EXTRAS) { if (known.length === 1) result.answers[questionId] = known[0]; } else if (choices.length && !choices.includes(ASK_UNSURE)) result.extras = known.filter(choice => choice !== PAGE_NO_EXTRA);
  }
  return result;
}
