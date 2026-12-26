// A point with a date or an amount is the customer's wish. Code decides, and marks it when in doubt.
import assert from "node:assert/strict";
import test from "node:test";
import { isWish } from "../shared/agreement";
import { ticketsText } from "../shared/ticket-text";

const WISHES = [
  "500 baht", "๕๐๐ บาท", "by Friday", "ภายในวันศุกร์", "Five hundred baht", "It is free", "฿1,200", "US$ 40",
  "next week", "Done by the 3rd", "พรุ่งนี้", "อีกสองวัน", "ปลายเดือน", "จ่ายเงินสด", "Paid by 1/2", "เวลา ๓ ทุ่ม", "Ready in December",
];

// What the audit found unmarked.
WISHES.push(
  "ห้าร้อย", "คิดเพิ่มสองพัน", "fifty extra", "ห้าร้อย บ.", "สอง บ.", "ภายในศุกร์", "ก่อนศุกร์", "เย็นนี้", "ส่งคืนนี้", "บ่ายสาม", "in May", "on Sat", "Sat is fine",
  "by sun", "tmr", "พน.", "ก่อนสงกรานต์", "before Christmas", "Ready May-15", "pay total-500", "done at-5pm", "within-30", "OTHER-0001", "POS-15", "สามหมื่น", "สองล้าน", "สิบ", "ตอนเช้า",
);
const PLAIN = [
  "Logo in blue", "We may add a logo", "ติดตั้งให้เรียบร้อย", "ความสัมพันธ์กับระบบเดิม", "Fix POS-0231 first", "โลโก้สีน้ำเงิน", "Print the table name in bold", "พิมพ์ชื่อโต๊ะตัวใหญ่", "Same as POS-0231", "Saturation higher", "A mayor button", "เปลี่ยนสีปุ่ม",
];

test("a date, an amount or money makes a point a wish, in Thai and English", () => {
  for (const point of WISHES) assert.equal(isWish(point, "POS"), true, point);
  for (const point of PLAIN) assert.equal(isWish(point, "POS"), false, point);
});

test("get says how often an issue came back, what was done last time and what was agreed", () => {
  const text = ticketsText([{
    ref: "POS-0001", status: "open", version: 4, title: "Printer", description: "", origin: "customer", createdAt: 0, updatedAt: 0, again: 2,
    files: [], notes: [], messages: [], pages: [], history: [], canReply: true,
    lastTime: { problem: "Nothing printed.", changed: "A new cable.", todo: "" },
    agreement: { by: "Nok", at: 0, points: [{ text: "Blue logo", wish: false }, { text: "By Friday", wish: true }] },
  } as unknown as Parameters<typeof ticketsText>[0][number]]);
  assert.match(text, /^POS-0001, open, version 4, came back 2x,/);
  assert.match(text, /\nResolved with last time:\n  Problem: Nothing printed\.\n  Changed: A new cable\.(\n|$)/);
  assert.match(text, /\nAgreed in LINE, confirmed [^\n]+ by Nok:\n  - Blue logo\n  - By Friday \(customer's wish\)/);
});
