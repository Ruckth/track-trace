import assert from "node:assert/strict";
import test from "node:test";
import { yesNoQuestions, type AskQuestion } from "../shared/customer-asks";
import {
  askMessage, asksWhatIsOpen, awakeAt, bangkokClock, fixedMessage, heading, lineStatus, lineTexts, noticeMessage, openIssues, readTap, textMessage, type LineMessage,
  morningAfter, nightNear
} from "../shared/line-messages";

const issue = { reference: "POS-0042", title: "Printer offline" };
const long = "ใบเสร็จพิมพ์ไม่ออก ".repeat(40);
const id = "k".repeat(32);
type Action = { type: string; label: string; data?: string; displayText?: string; uri?: string };

function actions(message: LineMessage) {
  const found: Action[] = [];
  JSON.stringify(message, (key, value) => { if (key === "action") found.push(value); return value; });
  return found;
}

test("every message stays inside LINE's limits, however long the words are", () => {
  const options = Array.from({ length: 6 }, (_, at) => ({ id: `option${at}`, label: long.slice(0, 200), hint: long.slice(0, 200) }));
  const question: AskQuestion = { id: "q1", prompt: long.slice(0, 500), answer: "one", required: true, options, case: { kind: "text", text: long } };
  for (const texts of Object.values(lineTexts)) {
    const messages = [
      askMessage(texts, { ...issue, title: long }, { id, sentAt: 1_795_656_000_000, title: long, questions: [question] }, "https://app.example/customer"),
      askMessage(texts, issue, { id, sentAt: 1, title: long, questions: [question, question] }, "https://app.example/customer"),
      fixedMessage(texts, { ...issue, title: long }, id),
      openIssues(texts, Array.from({ length: 10 }, () => ({ ...issue, title: long, status: "working" as const })), 40),
      textMessage(long.repeat(20)),
    ];
    for (const message of messages) {
      if (message.type === "text") { assert.ok(message.text.length <= 5_000 && message.text.length > 0); continue; }
      assert.ok(message.altText.length > 0 && message.altText.length <= 1_500);
      assert.ok(actions(message).length > 0);
      for (const action of actions(message)) {
        assert.ok(action.label.length <= 40, action.label);
        if (action.type === "uri") { assert.match(action.uri!, /^https:/); continue; }
        assert.ok(action.data!.length <= 300);
        assert.ok(action.displayText!.length <= 300);
        assert.ok(readTap(action.data!), action.data);
      }
    }
  }
});

test("a yes/no question becomes two buttons side by side, in the bot's language", () => {
  const ask = { id, sentAt: 7, title: "Does it print now?", questions: yesNoQuestions("Does it print now?") };
  const message = askMessage(lineTexts.th, issue, ask);
  assert.deepEqual(actions(message).map(action => [action.label, action.displayText, readTap(action.data!)]), [
    ["ใช่", "POS-0042 · ใช่", { kind: "ask", id, version: 7, choice: "yes" }],
    ["ไม่ใช่", "POS-0042 · ไม่ใช่", { kind: "ask", id, version: 7, choice: "no" }],
    ["ไม่แน่ใจ", "POS-0042 · ไม่แน่ใจ", { kind: "ask", id, version: 7, choice: "unsure" }],
  ]);
  assert.match(JSON.stringify(message), /"layout":"horizontal"/);
  // Without the app's address a longer set can only be read about.
  assert.deepEqual(actions(askMessage(lineTexts.en, issue, { ...ask, questions: [...ask.questions, ...ask.questions] })), []);
});

test("a tap is read only when this bot wrote it", () => {
  assert.deepEqual(readTap(`1|fixed|${id}|no`), { kind: "fixed", id, fixed: false });
  for (const data of ["", "1", "action=buy", `2|fixed|${id}|no`, `1|fixed|${id}|maybe`, `1|fixed|${id}|no|x`, `1|ask|${id}|yes`, `1|ask|${id}|1e9|yes`, `1|ask|../${id}|1|yes`, `1|ask|${id}|1|<b>`]) {
    assert.equal(readTap(data), undefined, data);
  }
});

test("only a request for the list is one", () => {
  for (const text of ["", " ", "status", "Status?", "What's open?", "สถานะ", "มีอะไรค้างบ้าง"]) assert.equal(asksWhatIsOpen(text), true, text);
  for (const text of ["the status light blinks", "open the drawer", "สถานะเครื่องพิมพ์เป็นสีแดง", "ปิดร้านกี่โมง"]) assert.equal(asksWhatIsOpen(text), false, text);
});

test("a status keeps quiet from nine at night to eight in the morning in Bangkok", () => {
  const at = (day: number, hour: number, minute = 0) => Date.UTC(2026, 10, day, hour - 7, minute);
  for (const [time, expected] of [[at(20, 8), at(20, 8)], [at(20, 20, 59), at(20, 20, 59)], [at(20, 21), at(21, 8)], [at(20, 23, 30), at(21, 8)], [at(21, 0), at(21, 8)], [at(21, 7, 59), at(21, 8)]]) {
    assert.equal(awakeAt(time), expected);
  }
});

test("customers read about issues, in their own language", () => {
  const words = (texts: object) => Object.values(texts).map(text => typeof text === "function" ? text(2) as string : text as string);
  for (const text of [...words(lineTexts.en), ...words(lineTexts.th)]) assert.doesNotMatch(text, /ticket|feedback|\breports?\b|\bcards?\b/i);
  for (const text of words(lineTexts.th)) assert.match(text, /[ก-๙]/);
  assert.equal(lineStatus("acknowledged"), lineStatus("in_progress"));
  assert.equal(heading({ ...issue, title: "x".repeat(200) }).length, "POS-0042 ".length + 80);
});

test("news for many groups promises the next news in Bangkok time, with the day when it is not today", () => {
  const at = (day: number, hour: number, minute = 0) => Date.UTC(2026, 10, day, hour - 7, minute), now = at(20, 14, 5);
  assert.equal(bangkokClock("14:30", now), at(20, 14, 30));
  assert.equal(bangkokClock("09:00", now), at(21, 9));
  const said = (locale: "en" | "th", nextAt?: number) => (noticeMessage(locale, "Slow.", nextAt, now) as { text: string }).text;
  assert.equal(said("en", at(20, 14, 30)), "Slow.\nNext news at 14:30.");
  assert.equal(said("th", at(20, 14, 30)), "Slow.\nจะแจ้งอีกครั้ง 14:30 น.");
  assert.match(said("en", at(21, 9)), /^Slow\.\nNext news at 21 Nov,? (at )?09:00\.$/);
  // No promise, or one that has passed, adds nothing.
  for (const nextAt of [undefined, at(20, 14)]) assert.equal(said("en", nextAt), "Slow.");
});

test("staff are asked about 8:00 from shortly before nine, and that choice is kept", () => {
  // 21:00 and 8:00 in Bangkok.
  const nine = Date.UTC(2026, 10, 20, 14), eight = Date.UTC(2026, 10, 21, 1), minute = 60_000;
  assert.deepEqual([nine - 3 * minute, nine - 90_000, nine - 5_000, eight - 5_000, eight].map(nightNear), [false, true, true, true, false]);
  assert.equal(morningAfter(nine - 5_000), eight);
  assert.equal(morningAfter(nine - 30_000), eight);
  assert.equal(morningAfter(eight - 90_000), eight);
  assert.equal(morningAfter(eight + 5_000), eight + 5_000);
});
