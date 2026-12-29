import assert from "node:assert/strict";
import test from "node:test";
import { fittingAnswers, searchAnswers, withOpen, wordsToCount } from "../shared/answer-match";

const answer = (question: string, th?: string) => ({
  name: question, en: { question, answer: "Open the lid.", steps: ["Lift it"] },
  ...(th ? { th: { question: th, answer: "เปิดฝา", steps: [] as string[] } } : {}),
});
const paper = answer("How do I change the paper roll?", "เปลี่ยนกระดาษยังไง");
const till = answer("How do I restart the till?", "รีสตาร์ทเครื่องคิดเงินยังไง");
const receipt = answer("How do I print a receipt again?", "พิมพ์ใบเสร็จซ้ำได้ไหม");
const all = [paper, till, receipt];
const names = (found: typeof all) => found.map(item => item.name);
const fits = (text: string) => names(fittingAnswers(text, all));

test("English words find the question they share, whatever their ending", () => {
  assert.deepEqual(fits("The paper roll is finished"), [paper.name]);
  assert.deepEqual(fits("changing paper"), [paper.name]);
  assert.deepEqual(fits("I want to print the receipt one more time"), [receipt.name]);
});

test("Thai without spaces finds it too, also without tone marks", () => {
  assert.deepEqual(fits("กระดาษหมดแล้วครับ จะเปลี่ยนม้วนยังไง"), [paper.name]);
  assert.deepEqual(fits("เปลียนกระดาษ"), [paper.name]);
  assert.deepEqual(fits("อยากรีสตาร์ทเครื่องคิดเงิน"), [till.name]);
  assert.deepEqual(fits("ลูกค้าขอใบเสร็จซ้ำ พิมพ์ได้ไหม"), [receipt.name]);
});

test("a weak match is left out", () => {
  for (const text of ["", "help please", "the printer is broken", "the paper is wet", "how do I do this", "ไม่ได้ครับ ช่วยด้วย", "เครื่องพิมพ์ไม่ทำงาน", "ทำยังไง"]) assert.deepEqual(fits(text), [], text);
});

test("the search field takes a part of a word, and falls back to what fits", () => {
  assert.deepEqual(names(searchAnswers("", all)), names(all));
  assert.deepEqual(names(searchAnswers("lid", all)), names(all));
  assert.deepEqual(names(searchAnswers("กระดาษ", all)), [paper.name]);
  assert.deepEqual(names(searchAnswers("resta", all)), [till.name]);
  assert.deepEqual(names(searchAnswers("the paper roll ran out", all)), [paper.name]);
  assert.deepEqual(names(searchAnswers("drawer", all)), []);
});

test("an open answer that fits no more stays, and never makes a third", () => {
  const [a, b, c] = ["a", "b", "c"].map(id => ({ id }));
  assert.deepEqual(withOpen([a, b], c), [c, a]);
  assert.deepEqual(withOpen([a, b], b), [a, b]);
  assert.deepEqual(withOpen([], c), [c]);
  assert.deepEqual(withOpen([a], undefined), [a]);
});

test("words to count: Thai split as read, with its marks, and no numbers in any digits", () => {
  const words = (text: string) => wordsToCount(text).map(item => item.word);
  assert.deepEqual(words("ลิ้นชักเปิดไม่ออก"), ["ลิ้น", "ชัก", "เปิด", "ออก"]);
  assert.deepEqual(words("Drawer ๐๘๑๒๓๔๕๖๗๘ 0812345678 ๐๘๑ 404 80mm"), ["drawer", "80mm"]);
  // Compared without the tone mark, read with it.
  assert.deepEqual(wordsToCount("ร้าน"), [{ key: "ราน", word: "ร้าน" }]);
});
