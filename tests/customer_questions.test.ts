import assert from "node:assert/strict";
import test from "node:test";
import {
  clearAnswerDraft, clearAnswerDrafts, loadAnswerDraft, saveAnswerDraft,
} from "../src/features/questions/answer-drafts";
import {
  collectAnswers, fillRecommended, firstProblem, recommendable, shouldAdvance,
} from "../src/features/questions/answer-logic";
import { neededByLabel } from "../src/features/questions/needed-by";
import { questionCopy } from "../src/features/questions/question-copy";
import type { AskQuestion } from "../shared/customer-asks";

const options = [{ id: "a", label: "A" }, { id: "b", label: "B" }];
const one = (id: string, recommended?: string, required = true): AskQuestion => ({ id, prompt: id, answer: "one", required,
  options: options.map(option => option.id === recommended ? { ...option, recommended: true } : option) });

test("only a pointer choice on a single-answer question moves on by itself", () => {
  const base = { type: "one" as const, choice: "a", byPointer: true, noteOpen: false, last: false };
  assert.equal(shouldAdvance(base), true);
  assert.equal(shouldAdvance({ ...base, choice: "unsure" }), true);
  assert.equal(shouldAdvance({ ...base, byPointer: false }), false);
  assert.equal(shouldAdvance({ ...base, choice: "other" }), false);
  assert.equal(shouldAdvance({ ...base, noteOpen: true }), false);
  assert.equal(shouldAdvance({ ...base, last: true }), false);
  assert.equal(shouldAdvance({ ...base, type: "many" }), false);
  assert.equal(shouldAdvance({ ...base, type: "text" }), false);
});

test("Use recommended fills only unanswered questions and goes to the first one left", () => {
  const questions = [one("q1", "a"), one("q2", "b"), one("q3"), one("q4", "a")];
  const answers = { q4: { questionId: "q4", choices: ["b"] } };
  assert.equal(recommendable(questions, answers), 2);
  const filled = fillRecommended(questions, answers);
  assert.equal(filled.filled, 2);
  assert.equal(filled.index, 2);
  assert.deepEqual(filled.answers.q1?.choices, ["a"]);
  assert.deepEqual(filled.answers.q4?.choices, ["b"]);
  assert.equal(recommendable(questions, filled.answers), 0);
});

test("Send finds the first missing required answer and drops answers to removed questions", () => {
  const questions = [one("q1"), one("q2", undefined, false), one("q3")];
  const answers = { q1: { questionId: "q1", choices: ["a"] }, gone: { questionId: "gone", choices: ["a"] } };
  assert.equal(firstProblem(questions, answers)?.index, 2);
  const complete = { ...answers, q3: { questionId: "q3", choices: ["b"] } };
  assert.equal(firstProblem(questions, complete), undefined);
  assert.deepEqual(collectAnswers(questions, complete).map(answer => answer.questionId), ["q1", "q3"]);
});

test("needed-by reads as Late, Today, Tomorrow, a weekday or a date", () => {
  const words = questionCopy.en;
  const now = new Date(2026, 4, 4, 12).getTime();
  const day = (offset: number) => new Date(2026, 4, 4 + offset, 17).getTime();
  assert.deepEqual(neededByLabel(now - 1, "en", words, now), { text: "Late", late: true });
  assert.deepEqual(neededByLabel(day(0), "en", words, now), { text: "Today", late: false });
  assert.equal(neededByLabel(day(1), "en", words, now).text, "Tomorrow");
  assert.equal(neededByLabel(day(3), "en", words, now).text, "Thursday");
  assert.equal(neededByLabel(day(10), "en", words, now).text, "May 14");
  assert.equal(neededByLabel(day(1), "th", questionCopy.th, now).text, "พรุ่งนี้");
});

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
    clear: () => values.clear(),
  };
}

test("unsent answers are kept per customer and ask and cleared after sending or sign-out", () => {
  const store = memoryStorage();
  store.setItem("unrelated", "keep");
  const draft = { answers: { q1: { questionId: "q1", choices: ["a"] } }, index: 1 };
  assert.equal(saveAnswerDraft("alice", "ask1", draft, store), true);
  saveAnswerDraft("alice", "ask2", draft, store);
  saveAnswerDraft("bob", "ask1", { ...draft, index: 0 }, store);
  assert.deepEqual(loadAnswerDraft("alice", "ask1", store), draft);
  assert.equal(loadAnswerDraft("bob", "ask2", store), undefined);
  clearAnswerDraft("alice", "ask1", store);
  assert.equal(loadAnswerDraft("alice", "ask1", store), undefined);
  assert.ok(loadAnswerDraft("alice", "ask2", store));
  clearAnswerDrafts(store);
  assert.equal(loadAnswerDraft("alice", "ask2", store), undefined);
  assert.equal(loadAnswerDraft("bob", "ask1", store), undefined);
  assert.equal(store.getItem("unrelated"), "keep");
});

test("answering works with blocked or damaged storage", () => {
  const blocked = {
    get length(): number { throw new Error("SecurityError"); },
    key() { throw new Error("SecurityError"); },
    getItem() { throw new Error("SecurityError"); },
    setItem() { throw new Error("QuotaExceededError"); },
    removeItem() { throw new Error("SecurityError"); },
    clear() {},
  };
  const draft = { answers: {}, index: 2 };
  assert.equal(saveAnswerDraft("alice", "blocked", draft, blocked), false, "nothing claims to be saved");
  assert.equal(loadAnswerDraft("alice", "blocked", blocked)?.index, 2, "the open page still remembers");
  assert.doesNotThrow(() => clearAnswerDraft("alice", "blocked", blocked));
  assert.doesNotThrow(() => clearAnswerDrafts(blocked));
  assert.equal(loadAnswerDraft("alice", "blocked", blocked), undefined);
  const damaged = memoryStorage();
  damaged.setItem("track-ease.answers.alice.broken", "{not json");
  assert.equal(loadAnswerDraft("alice", "broken", damaged), undefined);
});

test("English and Thai question copy have the same keys and placeholders, and never say Ticket", () => {
  const placeholders = (text: string) => (text.match(/{\w+}/g) ?? []).sort();
  assert.deepEqual(Object.keys(questionCopy.th).sort(), Object.keys(questionCopy.en).sort());
  for (const [key, text] of Object.entries(questionCopy.en) as [keyof typeof questionCopy.en, string][]) {
    assert.ok(questionCopy.th[key], key);
    assert.deepEqual(placeholders(questionCopy.th[key]), placeholders(text), key);
    assert.doesNotMatch(text, /ticket|report|card|feedback/i, key);
    assert.doesNotMatch(questionCopy.th[key], /ticket|ตั๋ว/i, key);
  }
});
