import assert from "node:assert/strict";
import test from "node:test";
import { ANSWER_LIMITS, answerFromPage, languageOf, pageToSave, wordingIn } from "../shared/line-answers";

const step = (words: unknown) => ({ do: words, moves: [] });

test("a guide gives its title, its summary and its first steps, in each language it has", () => {
  const found = answerFromPage({
    title: { th: "เปลี่ยนกระดาษ", en: "Change the paper" }, summary: { th: "ใส่ม้วนใหม่", en: "Put a **new** roll in." },
    parts: [{ type: "start" }, { type: "steps", sections: [
      { items: [1, 2, 3].map(at => step({ th: `ขั้น ${at}`, en: `Press \`Feed\` ${at}` })) },
      { items: [4, 5, 6].map(at => step(`POS ${at}`)) },
    ] }],
  });
  assert.deepEqual(found.en, { question: "Change the paper", answer: "Put a new roll in.", steps: ["Press Feed 1", "Press Feed 2", "Press Feed 3", "POS 4", "POS 5"] });
  assert.deepEqual(found.th?.steps, ["ขั้น 1", "ขั้น 2", "ขั้น 3", "POS 4", "POS 5"]);
});

test("a guide in one language gives that one, and long words are cut", () => {
  const thai = answerFromPage({ title: "เปลี่ยนกระดาษ", summary: "ก".repeat(900), parts: [] });
  assert.deepEqual(Object.keys(thai), ["th"]);
  assert.equal(Array.from(thai.th!.answer).length, ANSWER_LIMITS.answer);
  assert.deepEqual(answerFromPage({ title: "Change the paper", summary: "Open it." }), { en: { question: "Change the paper", answer: "Open it.", steps: [] } });
  for (const nothing of [null, "text", [], {}, { parts: "none" }]) assert.deepEqual(answerFromPage(nothing), {});
});

test("an answer is read in the language asked for, or the one it has", () => {
  assert.equal(languageOf("เปลี่ยน paper ยังไง"), "th");
  assert.equal(languageOf("how?"), "en");
  const en = { question: "Q", answer: "A", steps: [] };
  assert.equal(wordingIn({ en }, "th"), en);
});

test("a save keeps the page an answer has until another is chosen, also before the list has loaded", () => {
  const list = [{ id: "other" }];
  assert.equal(pageToSave("kept", "kept", undefined), "kept");
  assert.equal(pageToSave("kept", "kept", list), "kept");
  assert.equal(pageToSave("", "kept", list), undefined);
  assert.equal(pageToSave("other", "kept", list), "other");
  // A page for a new answer has to be on the list.
  assert.equal(pageToSave("gone", undefined, list), undefined);
});
