import assert from "node:assert/strict";
import test from "node:test";
import { addDays, bangkokDay, dayName, isoDay, laterFriday, nextWorkday, plannable, readIsoDay, shortDay, workdaysBefore } from "../shared/planned-day";

/** Friday 20 November 2026, Bangkok. */
const friday = readIsoDay("2026-11-20")!;

test("a day is one day in Bangkok, wherever the machine is", () => {
  assert.equal(bangkokDay(Date.UTC(2026, 10, 19, 17)), friday);
  assert.equal(bangkokDay(Date.UTC(2026, 10, 19, 16, 59)), addDays(friday, -1));
  assert.equal(isoDay(friday), "2026-11-20");
  assert.equal(dayName(friday, "en"), "Fri 20 Nov");
  assert.equal(dayName(friday, "th"), "ศ. 20 พ.ย.");
  assert.equal(shortDay(friday, "en"), "20 Nov");
  for (const bad of ["2027-02-31", "2027-1-4", "tomorrow", ""]) assert.equal(readIsoDay(bad), undefined, bad);
  assert.equal(plannable(friday, friday + 1), true);
  assert.equal(plannable(friday + 1, friday), false);
  assert.equal(plannable(addDays(friday, 367), friday), false);
});

test("weekends are no workdays", () => {
  assert.equal(nextWorkday(friday), addDays(friday, 3));
  assert.equal(workdaysBefore(friday, 3), addDays(friday, -3));
  assert.equal(workdaysBefore(addDays(friday, 3), 1), friday);
  // This Friday is offered while it is neither today nor tomorrow.
  assert.equal(laterFriday(addDays(friday, -4)), friday);
  assert.equal(laterFriday(addDays(friday, -1)), undefined);
  assert.equal(laterFriday(addDays(friday, 1)), undefined);
  assert.equal(laterFriday(addDays(friday, 2)), undefined);
});
