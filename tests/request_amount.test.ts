import assert from "node:assert/strict";
import test from "node:test";
import { wholeNumber } from "../shared/request";

test("the amount of a price takes separators, spaces and Thai digits, and nothing else", () => {
  for (const [typed, value] of [["12000", 12_000], ["12,000", 12_000], [" 12 000 ", 12_000], ["๑๒,๐๐๐", 12_000], ["0", 0], ["1,000,000", 1_000_000]] as const) {
    assert.equal(wholeNumber(typed), value, typed);
  }
  for (const typed of ["", "twelve", "12.5", "1,2,3", "12,00", "-5", "฿12"]) assert.equal(wholeNumber(typed), undefined, typed);
});
