import assert from "node:assert/strict";
import test from "node:test";
import { chatCopy } from "../src/features/tickets/chat/chat-copy";
import { foldedText, textParts } from "../src/features/tickets/chat/message-text";
import { cutAt, splitReply } from "../src/lib/cut-text";
import { MAX_REPLY_LENGTH, MAX_REPLY_PARTS } from "../shared/reply-text";

const plain = (text: string) => text.replace(/\s+/g, "");
const bodies = (text: string) => splitReply(text).map(part => part.body);
/** Nothing is lost or doubled, no message is too long, and `to` says where each one ends. */
function complete(text: string) {
  const parts = splitReply(text);
  assert.equal(plain(parts.map(part => part.body).join("")), plain(text));
  assert.ok(parts.every(({ body }) => body.length > 0 && body.length <= MAX_REPLY_LENGTH));
  assert.equal(parts.at(-1)?.to, text.length);
  for (const [index, { body, to }] of parts.entries()) assert.equal(text.slice(index ? parts[index - 1].to : 0, to).trim(), body);
  return parts.map(part => part.body);
}
/** A Thai vowel or tone mark that belongs to the letter before it. */
const LONE_MARK = /^[\u0e31\u0e33-\u0e3a\u0e47-\u0e4e]/;

test("a text that fits stays one message, and only spaces are no message", () => {
  assert.deepEqual(bodies("  The printer stopped.\n"), ["The printer stopped."]);
  assert.deepEqual(bodies("x".repeat(2000) + "\n\n"), ["x".repeat(2000)]);
  assert.deepEqual(bodies(" \n "), []);
});

test("3,678 pasted characters arrive complete, cut at the end of a line, a sentence or a word", () => {
  const sentence = "The printer at the front counter prints half of the receipt and then it stops. ";
  const pasted = sentence.repeat(47).slice(0, 3678);
  const parts = complete(pasted);
  assert.equal(parts.length, 2);
  assert.match(parts[0], /then it stops\.$/);
  // An empty line wins over a later full stop.
  const lines = "a".repeat(1700) + "\n\n" + "Short. ".repeat(100);
  assert.equal(complete(lines)[0], "a".repeat(1700));
});

test("Thai is cut between two words and never leaves a mark alone", () => {
  const thai = "เครื่องพิมพ์ใบเสร็จที่เคาน์เตอร์หน้าร้านพิมพ์ออกมาแค่ครึ่งเดียวแล้วก็หยุดทำงานตั้งแต่เมื่อวานนี้";
  const words = new Intl.Segmenter("th", { granularity: "word" });
  for (let shift = 0; shift < 60; shift++) {
    const text = "a".repeat(shift) + thai.repeat(60);
    const parts = complete(text);
    for (const part of parts.slice(1)) assert.doesNotMatch(part, LONE_MARK);
    const at = cutAt(text, MAX_REPLY_LENGTH), near = text.slice(at - 60, at + 60);
    assert.ok([...words.segment(text)].some(word => word.index === at), `inside a word: ${near}`);
  }
});

test("an emoji, a long address and one very long word survive", () => {
  const family = "👨‍👩‍👧‍👦";
  const emoji = complete(family.repeat(400));
  assert.ok(emoji.every(part => part.length % family.length === 0), "a family stays together");
  const address = "https://example.com/orders/" + "a1".repeat(200);
  const parts = complete("Look at this ".repeat(145) + address + " please");
  assert.equal(parts.filter(part => part.includes(address)).length, 1);
  const word = complete("x".repeat(5000));
  assert.deepEqual(word.map(part => part.length), [2000, 2000, 1000]);
  // One address longer than a message has to be cut somewhere.
  complete("https://example.com/" + "a".repeat(4000));
});

test("the longest text is five messages, and a sixth shows", () => {
  assert.equal(splitReply("x".repeat(MAX_REPLY_LENGTH * MAX_REPLY_PARTS)).length, MAX_REPLY_PARTS);
  assert.equal(splitReply("x".repeat(MAX_REPLY_LENGTH * MAX_REPLY_PARTS + 1)).length, MAX_REPLY_PARTS + 1);
});

test("English and Thai chat words have the same keys, and never say Ticket", () => {
  assert.deepEqual(Object.keys(chatCopy.th).sort(), Object.keys(chatCopy.en).sort());
  for (const key of Object.keys(chatCopy.en) as (keyof typeof chatCopy.en)[]) {
    const [en, th] = [chatCopy.en[key], chatCopy.th[key]].map(text => typeof text === "function" ? (text as (...values: unknown[]) => string)(2, 3) : text);
    assert.ok(en && th, key);
    assert.doesNotMatch(en, /ticket|report|card|feedback/i, key);
    assert.doesNotMatch(th, /ticket|ตั๋ว/i, key);
  }
});

const links = (text: string) => textParts(text).filter(part => part.href).map(part => part.text);
test("only https addresses become links, without the sentence around them", () => {
  assert.deepEqual(links("ดูที่ https://example.com/a?b=1ครับ"), ["https://example.com/a?b=1"]);
  assert.deepEqual(links("See https://example.com/a. Thanks (https://example.com/b), or https://example.com/a_(b)!"), ["https://example.com/a", "https://example.com/b", "https://example.com/a_(b)"]);
  for (const text of ["http://example.com", "https://me:secret@example.com", "javascript:alert(1)", "https://", "example.com"]) assert.deepEqual(links(text), []);
  for (const text of ["a https://example.com b", "https://example.com", "none", ""]) assert.equal(textParts(text).map(part => part.text).join(""), text);
});

test("a long text folds near 800 letters, never inside an address, a word or a Thai mark", () => {
  assert.equal(foldedText("word ".repeat(180).trim()), undefined);
  const folded = foldedText("word ".repeat(300))!;
  assert.ok(folded.length > 700 && folded.length <= 801);
  assert.match(folded, /word…$/);
  const address = `https://example.com/${"a".repeat(120)}`;
  assert.equal(foldedText(`${"x ".repeat(360)}${address} ${"y ".repeat(200)}`)!.includes("https"), false);
  const thai = "เครื่องพิมพ์ใบเสร็จหยุดทำงานหลังจากเที่ยงทุกวันและต้องปิดเปิดใหม่".repeat(20);
  const shown = foldedText(thai)!.slice(0, -1);
  assert.ok(thai.startsWith(shown));
  assert.doesNotMatch(thai.slice(shown.length)[0], /[\u0e30-\u0e3a\u0e45\u0e47-\u0e4e]/);
});
