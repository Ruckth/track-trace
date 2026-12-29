import {
  answerProblem, ASK_OTHER, compactAnswer, normalizeAnswers,
  type AskAnswer, type AskAnswerProblem, type AskAnswerType, type AskQuestion,
} from "../../../shared/customer-asks";

export type Answers = Record<string, AskAnswer | undefined>;

/** Something was chosen or written. A note alone does not answer. */
export const hasAnswer = (answer: AskAnswer | undefined) => Boolean(answer?.choices?.length || answer?.text?.trim());

/**
 * The view moves on by itself only after a finger or mouse picked the one
 * answer: never after the keyboard, for "Other", beside an open note or on the last question.
 */
export function shouldAdvance(input: { type: AskAnswerType; choice: string; byPointer: boolean; noteOpen: boolean; last: boolean }) {
  return input.type === "one" && input.byPointer && input.choice !== ASK_OTHER && !input.noteOpen && !input.last;
}

const open = (questions: AskQuestion[], answers: Answers) => questions.filter(question => !hasAnswer(answers[question.id]));
const recommended = (question: AskQuestion) => question.options.filter(option => option.recommended).map(option => option.id);

/** How many unanswered questions "Use recommended" would fill. */
export function recommendable(questions: AskQuestion[], answers: Answers) {
  return open(questions, answers).filter(question => recommended(question).length).length;
}

/** Fills unanswered questions that have a recommendation and names the first one still left. */
export function fillRecommended(questions: AskQuestion[], answers: Answers) {
  const next: Answers = { ...answers };
  let filled = 0;
  for (const question of open(questions, answers)) {
    const choices = recommended(question);
    if (!choices.length) continue;
    next[question.id] = { ...next[question.id], questionId: question.id, choices: question.answer === "one" ? choices.slice(0, 1) : choices };
    filled++;
  }
  const left = questions.findIndex(question => !hasAnswer(next[question.id]));
  return { answers: next, filled, index: left < 0 ? questions.length - 1 : left };
}

/** The first answer that cannot be sent, so Send can go there and say why. */
export function firstProblem(questions: AskQuestion[], answers: Answers): { index: number; problem: AskAnswerProblem } | undefined {
  for (let index = 0; index < questions.length; index++) {
    const problem = answerProblem(questions[index], answers[questions[index].id]);
    if (problem) return { index, problem };
  }
  return undefined;
}

/** What Send carries: this set's answers only, without empty entries. */
export function collectAnswers(questions: AskQuestion[], answers: Answers) {
  return normalizeAnswers(questions, questions.flatMap(question => answers[question.id] ?? []));
}

/** Whether two answers to the same questions would be stored the same. */
export const sameAnswers = (questions: AskQuestion[], one: Answers, other: Answers) => questions.every(question => {
  const [a, b] = [one[question.id], other[question.id]].map(answer => JSON.stringify(answer && compactAnswer(question, answer)));
  return a === b;
});

/** What somebody wrote themselves. The choices are the team's words. */
export const ownWords = (answers: Answers) => Object.values(answers).flatMap(answer => [answer?.other, answer?.text, answer?.note].flatMap(words => words?.trim() || []));

export const answersById = (answers: AskAnswer[] | undefined): Answers =>
  Object.fromEntries((answers ?? []).map(answer => [answer.questionId, answer]));
