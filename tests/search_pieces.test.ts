import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_PIECES, parseSearch, searchWords, ticketSearchFields } from "../shared/search-pieces";

const holds = (text: string, query: string) => {
  const parsed = parseSearch(query)!;
  return parsed.count(ticketSearchFields({ title: text, description: "" }).searchText) === parsed.words;
};

test("a Thai word is found in the middle of a sentence, by its real letters", () => {
  assert.equal(holds("ลูกค้าจ่ายแล้วระบบไม่ขึ้นใบเสร็จ", "ใบเสร็จ"), true);
  assert.equal(holds("เปิดลิ้นชักเก็บเงินไม่ได้", "ลิ้นชัก"), true);
  assert.equal(holds("เปิดลิ้นชักเก็บเงินไม่ได้", "ชำระเงิน"), false);
  // One and two letters.
  assert.equal(holds("สต๊อกยาไม่ตัด", "ยา"), true);
  assert.equal(holds("สต๊อกยาไม่ตัด", "ย"), true);
  assert.equal(holds("สต๊อกยาไม่ตัด", "หมอ"), false);
});

test("tone marks, sara am typed as two halves, case and Unicode forms make no difference", () => {
  assert.equal(holds("สต๊อกไม่ตรง", "สตอก"), true);
  assert.equal(holds("สตอกไม่ตรง", "สต๊อก"), true);
  assert.equal(holds("ขอน้ำดื่ม", "น\u0E4D\u0E49\u0E32"), true);
  assert.equal(holds("ขอน\u0E4D\u0E49\u0E32ดื่ม", "น้ำ"), true);
  assert.equal(holds("CAFÉ Nine", "cafe\u0301"), true);
  assert.equal(holds("ใบ\u200Bเสร็จ", "ใบเสร็จ"), true);
});

test("English words and numbers are whole, and only the last one typed may be a beginning", () => {
  assert.equal(holds("Cannot sign in since yesterday", "sign in"), true);
  assert.equal(holds("Receipt printer prints nothing", "sign in"), false);
  assert.equal(holds("Receipt printer", "print"), true);
  assert.equal(holds("Receipt printer", "print receipt"), false);
  assert.equal(holds("Receipt printer", "rinter"), false);
  assert.equal(holds("Till POS-7 is down", "pos-7"), true);
});

test("Thai and English may be mixed, with or without a space", () => {
  assert.deepEqual(searchWords("เครื่องPOSค้าง 2 วัน"), ["เครือง", "pos", "คาง", "2", "วัน"]);
  assert.equal(holds("หน้าจอPOSค้าง", "pos จอ"), true);
  assert.equal(holds("หน้าจอ POS ค้าง", "จอค้าง"), false);
});

test("an emoji beside a word does not hide the word", () => {
  assert.deepEqual(searchWords("\u26A0\uFE0FPrinter down \u2714\uFE0F"), ["printer", "down"]);
  assert.deepEqual(searchWords("\u2764\uFE0F\u200D\u{1F525}ใบเสร็จ\u26A0\uFE0F 1\uFE0F\u20E3"), ["ใบเสรจ", "1"]);
  assert.equal(holds("\u2714\uFE0FPOS-7 fixed", "pos"), true);
  assert.equal(holds("Printer down", "printer \u26A0\uFE0F"), true);
  assert.equal(parseSearch("\u26A0\uFE0F"), null);
});

test("a query without a letter or digit asks for nothing", () => {
  assert.equal(parseSearch("!! ่"), null);
  assert.equal(parseSearch(""), null);
});

test("a long query sends at most sixteen terms, every word among them, the open one last", () => {
  const long = parseSearch("เครื่องพิมพ์ไม่ออกใบเสร็จหลังอัปเดตเมื่อเช้า ลิ้นชักเก็บเงิน pri")!;
  const terms = long.terms.split(" ");
  assert.equal((terms).length, 16);
  assert.equal(terms.at(-1), "pri");
  for (const term of ["เคร", "ลิน"]) assert.ok(terms.includes(term));
  const many = parseSearch(Array.from({ length: 20 }, (_, n) => `word${n}`).join(" "))!.terms.split(" ");
  assert.equal((many).length, 16);
  assert.equal(many.at(-1), "word19");
});

test("closing lines are searched too, and the field stays bounded for the longest text", () => {
  const closed = ticketSearchFields({ title: "a", description: "b" }, { problem: "กระดาษติด", changed: "Roller replaced", todo: "ปิดฝา" });
  assert.equal(closed.searchText, "a กระดาษติด roller replaced ปิดฝา b");
  // Every letter pair and triple different: the worst a description can do.
  const worst = Array.from({ length: 10_000 }, (_, n) => String.fromCharCode(0x0e01 + (n * 7 + Math.floor(n / 46) * 3) % 46)).join("");
  const { searchPieces } = ticketSearchFields({ title: "t".repeat(100), description: worst });
  assert.ok(searchPieces.split(" ").length <= MAX_PIECES);
  assert.ok(new TextEncoder().encode(searchPieces).byteLength < 128 * 1024);
});
