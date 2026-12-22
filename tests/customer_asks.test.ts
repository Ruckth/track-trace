import assert from "node:assert/strict";
import test from "node:test";
import {
  answerProblem, answerText, ASK_LIMITS, localizeAnswerSummary, normalizeAnswers, normalizeQuestions, parseAskFile, questionProblems, yesNoQuestions,
  type AskQuestion,
} from "../shared/customer-asks";

const one: AskQuestion = { id: "q1", prompt: "Format?", answer: "one", required: true,
  options: [{ id: "a", label: "A" }, { id: "b", label: "B" }] };
const many: AskQuestion = { ...one, id: "q2", answer: "many", required: false };
const write: AskQuestion = { id: "q3", prompt: "Why?", answer: "text", required: true, options: [] };
const words = { yes: "ใช่", no: "ไม่ใช่", unsure: "ไม่แน่ใจ", other: "อื่น ๆ", none: "ไม่ได้ตอบ" };

test("questions are trimmed, empty optional fields dropped and drafts may be incomplete", () => {
  const [question, text] = normalizeQuestions([
    { id: "q1", prompt: "  Format? ", answer: "one", required: true, case: { kind: "text", text: "  " }, extra: 1, options: [
      { id: "o1", label: " ", hint: "", recommended: false, example: { kind: "code", body: "\n\n  indented\n\n", text: "" } },
    ] },
    { id: "q2", prompt: "", answer: "text", required: false, options: [{ id: "o1", label: "dropped" }] },
  ]);
  assert.deepEqual(question, { id: "q1", prompt: "Format?", answer: "one", required: true,
    options: [{ id: "o1", label: "", example: { kind: "code", body: "  indented" } }] });
  assert.deepEqual(text.options, []);
});

test("ids, reserved choices and every limit are enforced", () => {
  const bad = (input: unknown, code = "ASK_INVALID") => assert.throws(() => normalizeQuestions(input), new RegExp(code));
  const option = (id: string) => ({ ...one, options: [{ id, label: "x" }] });
  bad("no");
  bad([one, one]);
  bad([{ ...one, id: "has space" }]);
  bad([{ ...one, id: "x".repeat(41) }]);
  bad([option("unsure")]);
  bad([option("other")]);
  bad([{ ...one, answer: "file" }]);
  bad([{ ...one, options: [one.options[0], one.options[0]] }]);
  bad(Array.from({ length: ASK_LIMITS.questions + 1 }, (_, i) => ({ ...one, id: `q${i}` })), "ASK_TOO_LARGE");
  bad([{ ...one, options: Array.from({ length: 7 }, (_, i) => ({ id: `o${i}`, label: "x" })) }], "ASK_TOO_LARGE");
  bad([{ ...one, prompt: "x".repeat(ASK_LIMITS.prompt + 1) }], "ASK_TOO_LARGE");
  bad([{ ...one, case: { kind: "code", body: "x".repeat(ASK_LIMITS.code + 1) } }], "ASK_TOO_LARGE");
  bad(Array.from({ length: 10 }, (_, i) => ({ ...one, id: `q${i}`, case: { kind: "code", body: "x".repeat(ASK_LIMITS.code) } })), "ASK_TOO_LARGE");
});

test("problems name the question, field and option", () => {
  assert.deepEqual(questionProblems([one, many, write]), []);
  assert.deepEqual(questionProblems([]), [{ question: 0, field: "prompt" }]);
  assert.deepEqual(questionProblems([
    { ...one, prompt: "", case: { kind: "code", body: "" }, options: [{ id: "a", label: "", example: { kind: "code", body: "" } }] },
  ]), [
    { question: 0, field: "prompt" }, { question: 0, field: "code" }, { question: 0, field: "options" },
    { question: 0, field: "label", option: 0 }, { question: 0, field: "code", option: 0 },
  ]);
});

test("answers follow the question type and required questions", () => {
  assert.equal(answerProblem(one, undefined), "required");
  assert.equal(answerProblem(many, undefined), undefined);
  assert.equal(answerProblem(one, { questionId: "q1", choices: ["a", "b"] }), "one_choice");
  assert.equal(answerProblem(many, { questionId: "q2", choices: ["a", "unsure"] }), "unsure_alone");
  assert.equal(answerProblem(one, { questionId: "q1", choices: ["z"] }), "unknown_choice");
  assert.equal(answerProblem(one, { questionId: "q1", choices: ["other"], other: " " }), "other_text");
  assert.equal(answerProblem(write, { questionId: "q3", choices: ["a"] }), "invalid");
  assert.equal(answerProblem(write, { questionId: "q3", text: "x".repeat(ASK_LIMITS.answer + 1) }), "too_long");
  assert.equal(answerProblem(one, { questionId: "q1", choices: ["unsure"] }), undefined);

  assert.deepEqual(normalizeAnswers([one, many, write], [
    { questionId: "q3", text: " because " },
    { questionId: "q2", note: " see above ", other: "ignored" },
    { questionId: "q1", choices: ["a", "a"], note: "" },
  ]), [
    { questionId: "q1", choices: ["a"] }, { questionId: "q2", note: "see above" }, { questionId: "q3", text: "because" },
  ]);
  assert.throws(() => normalizeAnswers([one], []), /ASK_ANSWER_INCOMPLETE/);
  assert.throws(() => normalizeAnswers([one], [{ questionId: "nope", choices: ["a"] }]), /ASK_INVALID/);
  assert.throws(() => normalizeAnswers([one], [{ questionId: "q1", choices: ["a"] }, { questionId: "q1", choices: ["b"] }]), /ASK_INVALID/);
});

test("answers read as one short line in the reader's words", () => {
  const [yesNo] = yesNoQuestions(" Working? ");
  assert.equal(yesNo.prompt, "Working?");
  assert.equal(answerText(yesNo, { questionId: "q1", choices: ["yes"] }, words), "ใช่");
  assert.equal(answerText(yesNo, { questionId: "q1", choices: ["no"] }, words), "ไม่ใช่");
  assert.equal(answerText(many, { questionId: "q2", choices: ["a", "other"], other: "C" }, words), "A, C");
  assert.equal(answerText(many, { questionId: "q2", choices: ["unsure"] }, words), "ไม่แน่ใจ");
  assert.equal(answerText(write, undefined, words), "ไม่ได้ตอบ");
});

test("a questions file gets missing ids and keeps the ones it has", () => {
  const result = parseAskFile(JSON.stringify({ title: " Export ", questions: [
    { prompt: "Format?", answer: "one", options: [{ label: "A" }, { id: "o1", label: "B", recommended: true }] },
    { id: "q1", prompt: "Why?", answer: "text", required: false },
  ] }));
  assert.ok(result.ok);
  assert.equal(result.title, "Export");
  assert.deepEqual(result.questions.map(question => [question.id, question.required]), [["q2", true], ["q1", false]]);
  assert.deepEqual(result.questions[0].options.map(option => option.id), ["o2", "o1"]);
});

test("a stored answer summary follows the reader's language, except for what people wrote", () => {
  assert.equal(localizeAnswerSummary("Yes", words), "ใช่");
  assert.equal(localizeAnswerSummary("31/12/2026 · Not sure · Yes, please", words), "31/12/2026 · ไม่แน่ใจ · Yes, please");
});

test("file problems carry a readable path", () => {
  const paths = (input: unknown) => {
    const result = parseAskFile(input);
    assert.ok(!result.ok);
    return result.problems.map(problem => `${problem.code} ${problem.path}`);
  };
  assert.deepEqual(paths("{"), ["ASK_INVALID "]);
  assert.deepEqual(paths({ questions: [] }), ["ASK_INVALID questions"]);
  assert.deepEqual(paths({ questions: [{ prompt: "x".repeat(301), answer: "pick", options: [{ label: "A", hints: "typo" }] }] }),
    ["ASK_TOO_LARGE questions[0].prompt", "ASK_INVALID questions[0].answer", "ASK_INVALID questions[0].options[0].hints"]);
  assert.deepEqual(paths({ questions: [{ prompt: "", answer: "many", options: [{ label: "" }] }] }),
    ["ASK_INCOMPLETE questions[0].prompt", "ASK_INCOMPLETE questions[0].options", "ASK_INCOMPLETE questions[0].options[0].label"]);
  const result = parseAskFile({ questions: [{ prompt: "P", answer: "one", case: { kind: "code" }, options: [{ label: "A" }, { label: "B" }] }] });
  assert.ok(!result.ok);
  assert.equal(result.problems[0].message, "Question 1: add the code.");
});
