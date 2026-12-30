// Not compiled: on a form this small, the memo code costs more to download than it saves.
"use no memo";
import { useEffect, useRef, useState } from "react";
import type { AskAnswer, AskAnswerProblem } from "../../../shared/customer-asks";
import { collectAnswers, fillRecommended, firstProblem, shouldAdvance, type Answers } from "./answer-logic";
import type { Ask, useAnswer } from "./use-answer";

const ADVANCE_PAUSE = 350;

/** Going through the questions one at a time, up to sending them. */
export function useQuestionFlow(answer: ReturnType<typeof useAnswer>, ask: Ask) {
  const { questions, answers, index } = answer;
  const [noteFor, setNoteFor] = useState<string>();
  const [error, setError] = useState<{ id: string; problem: AskAnswerProblem }>();
  const [filled, setFilled] = useState<{ before: Answers; index: number; count: number }>();
  const bodyRef = useRef<HTMLDivElement>(null);
  const timer = useRef<number>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const question = questions[index];
  const last = index === questions.length - 1;

  /** Moves to a question and puts focus on it. */
  function goTo(position: number) {
    window.clearTimeout(timer.current);
    answer.moveTo(position);
    requestAnimationFrame(() => {
      bodyRef.current?.scrollTo({ top: 0 });
      answer.headingRef.current?.focus({ preventScroll: true });
    });
  }

  /** To a question the person asked for, so the complaint about another one goes. */
  function step(position: number) {
    setError(undefined);
    goTo(position);
  }

  function change(next: AskAnswer) {
    window.clearTimeout(timer.current);
    setError(undefined);
    setFilled(undefined);
    answer.write(next);
  }

  function picked(choice: string, byPointer: boolean) {
    const noteOpen = noteFor === question.id || Boolean(answers[question.id]?.note);
    // With a page beside it, the choice first shows there what it does.
    if (!ask.pageId && shouldAdvance({ type: question.answer, choice, byPointer, noteOpen, last })) {
      timer.current = window.setTimeout(() => goTo(index + 1), ADVANCE_PAUSE);
    }
  }

  function openNote() {
    window.clearTimeout(timer.current);
    setNoteFor(question.id);
    requestAnimationFrame(() => bodyRef.current?.querySelector<HTMLElement>("[data-answer-note]")?.focus());
  }

  function takeRecommended() {
    const result = fillRecommended(questions, answers);
    setFilled({ before: answers, index, count: result.filled });
    setError(undefined);
    answer.keep(result.answers, result.index);
    goTo(result.index);
  }

  function undoRecommended() {
    if (!filled) return;
    answer.keep(filled.before, filled.index);
    setFilled(undefined);
    goTo(filled.index);
  }

  async function send() {
    window.clearTimeout(timer.current);
    const problem = firstProblem(questions, answers);
    if (problem) {
      setError({ id: questions[problem.index].id, problem: problem.problem });
      goTo(problem.index);
      return;
    }
    if (await answer.deliver(collectAnswers(questions, answers))) setFilled(undefined);
  }

  return { question, last, noteFor, error, filled, bodyRef, step, change, picked, openNote, takeRecommended, undoRecommended, send };
}
