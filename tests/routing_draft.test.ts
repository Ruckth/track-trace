import assert from "node:assert/strict";
import test from "node:test";
import { draftProblems, sameSettings } from "../src/features/routing/routing-draft";

type Policy = Parameters<typeof draftProblems>[0];
const policy = (next: object = {}) => ({
  policyGeneration: 1, epoch: 1, intake: ["staff-1"], backup: "staff-2",
  areas: [{ code: "hardware", en: "Hardware", th: "ฮาร์ดแวร์", primary: [], fallback: [], active: true }],
  products: [{ code: "printer", en: "Printer", th: "เครื่องพิมพ์", meaning: "Receipt printer" }],
  symptoms: [{ code: "blank", en: "Blank receipt", th: "ใบเสร็จว่าง", meaning: "Blank paper" }],
  rules: [{ product: "printer", symptom: "blank", area: "hardware" }],
  ...next,
}) as unknown as Policy;
const entry = (code: string) => ({ code, en: "Name", th: "ชื่อ", meaning: "Note" });

test("a new Project needs only somebody for new Tickets and a backup", () => {
  const empty = { areas: [], products: [], symptoms: [], rules: [] };
  assert.deepEqual(draftProblems(policy({ ...empty, intake: [], backup: undefined })), { intake: "intake", backup: "backup" });
  assert.deepEqual(draftProblems(policy(empty)), {});
  assert.deepEqual(draftProblems(policy()), {});
});

test("each wrong code is named on its own field", () => {
  const codes = ["front-desk", "Front Desk!", "1st", "", "front-desk", `a${"b".repeat(32)}`];
  assert.deepEqual(draftProblems(policy({ products: codes.map(entry), rules: [] })), {
    "products.1.code": "code", "products.2.code": "code", "products.3.code": "empty", "products.4.code": "taken", "products.5.code": "code",
  });
  assert.deepEqual(draftProblems(policy({ areas: [{ code: "desk", en: " ", th: "", primary: [], fallback: [], active: true }], rules: [] })),
    { "areas.0.en": "empty", "areas.0.th": "empty" }, "an area needs no note");
  assert.deepEqual(draftProblems(policy({ symptoms: [{ ...entry("blank"), meaning: " " }] })), { "symptoms.0.meaning": "empty" });
});

test("a rule names three things that still exist, once", () => {
  const rule = { product: "printer", symptom: "blank", area: "hardware" };
  assert.deepEqual(draftProblems(policy({ rules: [{ ...rule, product: "" }, { ...rule, area: "gone" }] })),
    { "rules.0.product": "choose", "rules.1.area": "choose" });
  assert.deepEqual(draftProblems(policy({ rules: [rule, rule] })), { "rules.1.area": "repeated" });
});

test("only what the Owner edits counts as unsaved", () => {
  assert.ok(sameSettings(policy(), policy({ policyGeneration: 7, epoch: 3 })), "somebody's availability makes a new version, not a change here");
  assert.ok(sameSettings(policy({ backup: undefined }), policy({ backup: "" })));
  assert.ok(!sameSettings(policy(), policy({ intake: ["staff-3"] })));
  assert.ok(!sameSettings(policy(), policy({ rules: [] })));
});
