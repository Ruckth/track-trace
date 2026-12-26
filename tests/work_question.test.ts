import assert from "node:assert/strict";
import test from "node:test";
import { lineCopy } from "../src/features/line/line-copy";
import { typedQuestion, validQuestion, WORK_QUESTION_LIMIT } from "../shared/work-question";

test("the field keeps what people see up to the limit, and nothing hidden", () => {
  const marked = "กี่".repeat(WORK_QUESTION_LIMIT);
  assert.equal(typedQuestion(marked), marked);
  assert.equal(typedQuestion(`${marked}ก`), marked);
  assert.equal(typedQuestion("ร้าน\u200bยัง\u0007เปิด\n"), "ร้านยังเปิด");
  assert.equal(typedQuestion(`a${"\u0301".repeat(1_000)}`).length, 400);
});

test("a question needs a letter or a number", () => {
  for (const good of ["", "   ", "Open?", "เปิดได้ไหม", "24/7?"]) assert.equal(validQuestion(good), true, good);
  for (const bad of ["?!", "👍", "a\u200bb", "x".repeat(81)]) assert.equal(validQuestion(bad), false, bad);
});

test("staff read Ticket on the LINE page's new lines", () => {
  for (const language of ["en", "th"] as const) {
    const copy = lineCopy[language];
    const words = [copy.answeringModel, copy.modelCost("$1"), copy.modelSaved, copy.workTitle, copy.workAsk, copy.workNoMeans, copy.workWords, copy.workThai, copy.workEnglish, copy.workPrice, copy.workSaved];
    assert.doesNotMatch(words.join(" "), /issue|เรื่อง/i);
  }
});
