import assert from "node:assert/strict";
import test from "node:test";
import { withoutPrices } from "../shared/price-words";

test("a number beside a price word goes, with or without a currency", () => {
  for (const line of [
    "setup 12,000 and 900 a month", "4,500 in total", "ราคา 4500", "ราคา ๔๕๐๐ ครับ", "รวมทั้งหมดสี่พันห้าร้อย", "ค่าติดตั้ง 1500", "Quote: 800",
    "It costs twelve hundred", "900/month", "4500.-", "มัดจำ ห้าร้อย", "$40", "450 baht",
  ]) assert.equal(withoutPrices(line), "", line);
  assert.equal(withoutPrices("Total:\n4,500\nWe changed the cable."), "Total:\nWe changed the cable.");
  assert.equal(withoutPrices("4,500\nis the price"), "is the price");
});

test("other lines stay", () => {
  for (const line of [
    "We changed the cable.", "Restart it 2 times.", "ตั้งค่าเครื่องพิมพ์ 2 เครื่องแล้ว", "เปลี่ยนสายใหม่ 1 เส้นเรียบร้อย", "The price list page is blank.", "เครื่องพิมพ์ไม่พิมพ์ค่ะ",
  ]) assert.equal(withoutPrices(line), line, line);
});
