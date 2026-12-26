import assert from "node:assert/strict";
import test from "node:test";
import { chatCopy } from "../src/features/tickets/chat/chat-copy";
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
