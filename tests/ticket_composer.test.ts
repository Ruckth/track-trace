import assert from "node:assert/strict";
import test from "node:test";
import { ticketDraftIssue, topicFromText, topicOf } from "../src/features/tickets/composer-validation";

test("one form submits a topic without a description, attachment, pin or review step", () => {
  assert.equal(ticketDraftIssue({ title: "Receipt is blank", description: "" }), null);
  assert.equal(ticketDraftIssue({ title: "   ", description: "Details without topic" }), "REQUIRED_TITLE");
});

test("the single form preserves the existing normalized text limits", () => {
  assert.equal(ticketDraftIssue({ title: ` ${"x".repeat(100)} `, description: "y".repeat(10_000) }), null);
  assert.equal(ticketDraftIssue({ title: "x".repeat(101), description: "" }), "TITLE_TOO_LONG");
  assert.equal(ticketDraftIssue({ title: "Title", description: "y".repeat(10_001) }), "DESCRIPTION_TOO_LONG");
});

test("a topic is the first line, or its first sentence", () => {
  const topic = (text: string) => topicFromText(text, "en");
  assert.equal(topic("  Receipt printer stops\nIt began this morning."), "Receipt printer stops");
  assert.equal(topic("Receipt printer stops. It began this morning."), "Receipt printer stops.");
  assert.equal(topic("Why is the total wrong? We counted twice."), "Why is the total wrong?");
  assert.equal(topic("No. 4 printer stops. Restarting helps."), "No. 4 printer stops.", "a short number is no sentence");
  assert.equal(topic("Version 2.5.1 does not open"), "Version 2.5.1 does not open");
  assert.equal(topic(" \n "), "");
});

test("a long topic ends between two words, also in Thai", () => {
  const english = "The receipt printer in the kitchen stops after the second copy whenever two people order together";
  assert.equal(topicFromText(english, "en"), "The receipt printer in the kitchen stops after the second…");
  const thai = "เครื่องพิมพ์ใบเสร็จในครัวหยุดทำงานหลังพิมพ์ใบที่สองทุกครั้งตั้งแต่เมื่อวานตอนเย็นและลิ้นชักเก็บเงินไม่เปิด";
  const topic = topicFromText(thai, "th");
  assert.ok(topic.length <= 60 && topic.length > 40 && topic.endsWith("…"));
  const words = Array.from(new Intl.Segmenter("th", { granularity: "word" }).segment(thai), word => word.segment);
  const ends = words.reduce<number[]>((places, word) => [...places, (places.at(-1) ?? 0) + word.length], []);
  assert.ok(thai.startsWith(topic.slice(0, -1)));
  assert.ok(ends.includes(topic.length - 1), `"${topic}" ends inside a word`);
  // One word that is longer than a topic, such as an address, is cut.
  const address = topicFromText(`https://shop.example.com/${"a".repeat(120)}`, "en");
  assert.ok(address.length <= 60 && address.endsWith("…"));
  const long = topicFromText("ก".repeat(200), "th").length;
  assert.ok(long > 40 && long <= 60, `${long}`);
});

test("photos alone are named after the shop, words come first, and the customer's own topic before all", () => {
  const photo = { isVideo: false }, video = { isVideo: true }, draft = { title: "", description: "", items: [] };
  assert.equal(topicOf(draft, "en"), "");
  assert.equal(topicOf({ ...draft, items: [video, photo] }, "en"), "Photo of the problem");
  assert.equal(topicOf({ ...draft, items: [video] }, "en"), "Video of the problem");
  assert.equal(topicOf({ ...draft, items: [photo] }, "th"), "รูปของปัญหา");
  assert.equal(topicOf({ ...draft, items: [video] }, "th"), "วิดีโอของปัญหา");
  assert.equal(topicOf({ ...draft, description: "It stops", items: [photo] }, "en"), "It stops");
  assert.equal(topicOf({ title: " Kitchen printer ", description: "It stops", items: [photo] }, "en"), "Kitchen printer");
});
