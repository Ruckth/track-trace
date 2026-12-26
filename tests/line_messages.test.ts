import assert from "node:assert/strict";
import test from "node:test";
import { yesNoQuestions, type AskQuestion } from "../shared/customer-asks";
import {
  askMessage, asksStory, asksWeek, asksWhatIsOpen, asksWhen, awakeAt, bangkokClock, fixedMessage, heading, lineStatus, lineTexts, morningAfter, nightNear, noticeMessage,
  openIssues, pageMessage, plannedNews, priceMessage, readTap, readyMessage, reopenMessage, storyMessage, textMessage, weekMessage, whenAnswer, whenList, type LineMessage,
} from "../shared/line-messages";
import { cleanClosing, sameClosing } from "../shared/ticket-closing";
import { pagePublishOutput } from "../scripts/ticket/output";
import type { TicketPagePublishResult } from "../scripts/ticket/remote";

const issue = { reference: "POS-0042", title: "Printer offline" };
const long = "ใบเสร็จพิมพ์ไม่ออก ".repeat(40);
const id = "k".repeat(32);
type Action = { type: string; label: string; data?: string; displayText?: string; uri?: string };

function actions(message: LineMessage) {
  const found: Action[] = [];
  JSON.stringify(message, (key, value) => { if (key === "action") found.push(value); return value; });
  return found;
}

type Image = { type: string; url: string; aspectRatio: string; aspectMode: string };
function images(message: LineMessage) {
  const found: Image[] = [];
  JSON.stringify(message, (key, value) => { if (value?.type === "image") found.push(value); return value; });
  return found;
}
const shot = (name: string, width: number, height: number) => ({ url: `https://files.example/v1/chat-picture/${name}.jpg`, width, height });

test("pictures are never cut off, and keep within LINE's shapes", () => {
  const texts = lineTexts.en, link = "https://app.example/customer";
  assert.deepEqual(images(pageMessage(texts, issue, "Guide", [], link)), []);
  const phones = pageMessage(texts, issue, "Guide", [shot("a", 390, 844), shot("b", 100, 1024)], link);
  assert.deepEqual(images(phones).map(image => [image.aspectRatio, image.aspectMode]), [["390:844", "fit"], ["100:300", "fit"]]);
  assert.match(JSON.stringify(phones), /"layout":"horizontal"/);
  // A wide screen gets the whole width, and a tall one beside it is shown smaller, whole.
  const mixed = pageMessage(texts, issue, "Guide", [shot("a", 1024, 576), shot("b", 390, 844)], link);
  assert.deepEqual(images(mixed).map(image => image.aspectRatio), ["1024:576", "390:520"]);
  assert.doesNotMatch(JSON.stringify(mixed), /"layout":"horizontal"/);
});

test("a price says only that there is one", () => {
  for (const texts of Object.values(lineTexts)) {
    const message = priceMessage(texts, issue, "https://app.example/customer");
    assert.equal(message.type, "flex");
    const words: string[] = [];
    JSON.stringify(message, (key, value) => { if (key === "text") words.push(value); return value; });
    assert.deepEqual(words, ["POS-0042 Printer offline", texts.priceReady, texts.open]);
    assert.deepEqual(images(message), []);
  }
});

test("a close takes at most three pictures, and a repeat with others is not the same close", () => {
  const lines = { problem: "a", changed: "b" };
  assert.deepEqual(cleanClosing({ ...lines, pictures: ["x", "x", "y"] }), { ...lines, pictures: ["x", "y"] });
  assert.deepEqual(cleanClosing({ ...lines, pictures: [] }), lines);
  assert.throws(() => cleanClosing({ ...lines, pictures: ["a", "b", "c", "d"] }), /CLOSING_INVALID/);
  assert.equal(sameClosing({ ...lines, pictures: [] }, lines), true);
  assert.equal(sameClosing({ ...lines, pictures: ["x"] }, lines), false);
});

test("every message stays inside LINE's limits, however long the words are", () => {
  const options = Array.from({ length: 6 }, (_, at) => ({ id: `option${at}`, label: long.slice(0, 200), hint: long.slice(0, 200) }));
  const question: AskQuestion = { id: "q1", prompt: long.slice(0, 500), answer: "one", required: true, options, case: { kind: "text", text: long } };
  for (const texts of Object.values(lineTexts)) {
    const messages = [
      askMessage(texts, { ...issue, title: long }, { id, sentAt: 1_795_656_000_000, title: long, questions: [question] }, "https://app.example/customer"),
      askMessage(texts, issue, { id, sentAt: 1, title: long, questions: [question, question] }, "https://app.example/customer"),
      fixedMessage(texts, { ...issue, title: long }, id),
      fixedMessage(texts, { ...issue, title: long }, id, { problem: long.slice(0, 300), changed: long.slice(0, 300), todo: long.slice(0, 300) },
        [shot("a", 390, 844), shot("b", 390, 844), shot("c", 390, 844)]),
      pageMessage(texts, { ...issue, title: long }, long, [shot("a", 1024, 576)], "https://app.example/customer"),
      priceMessage(texts, { ...issue, title: long }, "https://app.example/customer"),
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

test("what was fixed stands above the question, and without an owner there is nothing to tap", () => {
  const closing = { problem: "The printer stopped.", changed: "New cable." };
  const words = (message: LineMessage) => {
    const found: string[] = [];
    JSON.stringify(message, (key, value) => { if (key === "text" && typeof value === "string") found.push(value); return value; });
    return found;
  };
  const asked = fixedMessage(lineTexts.en, issue, id, closing);
  assert.deepEqual(words(asked), [heading(issue), lineTexts.en.done, "Problem", closing.problem, "Changed", closing.changed, lineTexts.en.worksNow, lineTexts.en.fixedYes, lineTexts.en.fixedNo]);
  assert.equal(actions(asked).length, 2);
  assert.ok(asked.type === "flex" && asked.altText.includes(closing.changed));
  const told = fixedMessage(lineTexts.en, issue, undefined, { ...closing, todo: "Restart the till." });
  assert.deepEqual(words(told).slice(-2), ["For you to do", "Restart the till."]);
  assert.deepEqual(actions(told), []);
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
  const words = (texts: object) => Object.entries(texts).map(([key, text]) => {
    const said = typeof text === "function" ? text(2) as string : text as string;
    // The monthly page is the one thing called a report.
    return key === "reportReady" ? said.replace(/\breport\b/, "") : said;
  });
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

test("asking when, in more of the ways it is asked", () => {
  for (const words of ["วันไหน", "ได้วันไหน", "จะได้วันไหน", "ได้เมื่อไร", "ได้เมื่อไหร่", "จะได้เมื่อไร", "จะได้เมื่อไหร่ครับ", "เมื่อไรได้", "เมื่อไหร่ได้", "เมื่อไรจะได้", "เมื่อไหร่จะได้คะ",
    "ETA?", "any eta", "when is it done", "when is done", "when is it fixed", "when will it be fixed", "when is fixed", "when will be fixed"])
    assert.deepEqual(asksWhen(words), {}, words);
});

test("the words about a day, in both languages", () => {
  const one = { reference: "POS-0001", title: "Printer offline" }, two = { reference: "POS-0002", title: "Dates are wrong" };
  const words = (message: LineMessage) => message.type === "text" ? message.text : "";
  const all = (texts: typeof lineTexts.en, day: string) => [
    plannedNews(texts, day, false), plannedNews(texts, day, true), plannedNews(texts, day, true, "A part is late"),
    whenAnswer(texts, { done: false, day, told: false }), whenAnswer(texts, { done: false, day, passed: true, told: true }),
    whenAnswer(texts, { done: false, told: true }), whenAnswer(texts, { done: true, told: false }),
    words(whenList(texts, [{ ...one, day }, two], 3, true)), words(openIssues(texts, [{ ...one, status: "working", day }, { ...two, status: "sent" }], 2)),
  ];
  assert.deepEqual(all(lineTexts.en, "Thu 14 Jan"), [
    "Planned for Thu 14 Jan. If that changes, I’ll write here.", "New day: Thu 14 Jan.", "New day: Thu 14 Jan.\nWhy: A part is late",
    "Planned for Thu 14 Jan. If that changes, I’ll write here.", "It was planned for Thu 14 Jan. No new day is set yet. I’ve told the team.",
    "No day is set yet. I’ve told the team.", "Fixed",
    "POS-0001 Printer offline\nPlanned for Thu 14 Jan.\n\nPOS-0002 Dates are wrong\nNo day is set yet.\n\n1 more\n\nI’ve told the team.",
    "2 open issues\n\nPOS-0001 Printer offline\nWe’re on it · planned for Thu 14 Jan\n\nPOS-0002 Dates are wrong\nSent",
  ]);
  assert.deepEqual(all(lineTexts.th, "พฤ. 14 ม.ค."), [
    "กำหนดเสร็จ พฤ. 14 ม.ค. ถ้าเลื่อนจะแจ้งที่นี่", "เลื่อนเป็น พฤ. 14 ม.ค.", "เลื่อนเป็น พฤ. 14 ม.ค.\nเหตุผล: A part is late",
    "กำหนดเสร็จ พฤ. 14 ม.ค. ถ้าเลื่อนจะแจ้งที่นี่", "เดิมกำหนดเสร็จ พฤ. 14 ม.ค. ยังไม่มีวันใหม่ แจ้งทีมแล้ว",
    "ยังไม่ได้กำหนดวันเสร็จ แจ้งทีมแล้ว", "แก้ไขแล้ว",
    "POS-0001 Printer offline\nกำหนดเสร็จ พฤ. 14 ม.ค.\n\nPOS-0002 Dates are wrong\nยังไม่ได้กำหนดวันเสร็จ\n\nอีก 1 เรื่อง\n\nแจ้งทีมแล้ว",
    "ยังไม่เสร็จ 2 เรื่อง\n\nPOS-0001 Printer offline\nทีมกำลังดูแล · กำหนดเสร็จ พฤ. 14 ม.ค.\n\nPOS-0002 Dates are wrong\nส่งแล้ว",
  ]);
});

test("asking when, with or without a number", () => {
  for (const words of ["when", "When ready?", "when will it be ready", "when pls", "เมื่อไร", "เมื่อไหร่ครับ", "เสร็จเมื่อไร", "เสร็จเมื่อไหร่คะ"])
    assert.deepEqual(asksWhen(words), {}, words);
  for (const words of ["when POS-7?", "POS-7 when", "pos-7 เสร็จเมื่อไหร่"]) assert.deepEqual(asksWhen(words), { reference: "POS-7" }, words);
  for (const words of ["", "status", "when did this break?", "when POS-7 POS-8", "POS-7", "it stopped when I printed", "กี่โมงเสร็จ", "เสร็จไหม", "ได้มั้ย", "เมื่อไรได้ไหม"])
    assert.equal(asksWhen(words), undefined, words);
});

test("page publish says what the chat will get", () => {
  const page = { pageId: "page", entry: "index.html", fileCount: 1, totalBytes: 1, created: true, requestId: "request" } as unknown as TicketPagePublishResult;
  const said = (group?: TicketPagePublishResult["group"]) => pagePublishOutput("local", "POS-0001", { ...page, group }).lineChat;
  assert.equal(said(), undefined);
  assert.equal(said({ chat: "Shop group", kind: "page", pictures: 3 }), 'Once shared, the LINE chat "Shop group" gets the title, 3 pictures and Open.');
  assert.match(said({ chat: "Shop group", kind: "page", pictures: 0 })!, /no picture/);
  assert.match(said({ chat: "Shop group", kind: "questions" })!, /without pictures/);
  assert.match(said({ chat: "Shop group", kind: "price", accepts: true })!, /no amount, picture or word of the page\.$/);
  assert.match(said({ chat: "Shop group", kind: "price", accepts: false })!, /a decision "start" with an option "yes"/);
});

test("asking what happened, to one issue or in a week", () => {
  assert.deepEqual(asksStory("What happened?"), {});
  assert.deepEqual(asksStory("what happened pos-7 please"), { reference: "POS-7" });
  assert.deepEqual(asksStory("POS-7 ถึงไหนแล้วครับ"), { reference: "POS-7" });
  assert.deepEqual(asksStory("เกิดอะไรขึ้น"), {});
  for (const words of ["what happened to my money", "POS-1 POS-2 what happened", "happened"]) assert.equal(asksStory(words), undefined, words);
  for (const words of ["this week", "This week?", "สัปดาห์นี้", "อาทิตย์นี้ครับ"]) assert.equal(asksWeek(words), "this", words);
  for (const words of ["last week", "สัปดาห์ที่แล้ว", "อาทิตย์ที่แล้วนะคะ"]) assert.equal(asksWeek(words), "last", words);
  for (const words of ["it broke last week", "this week POS-1", "week"]) assert.equal(asksWeek(words), undefined, words);
});

test("a long week names ten under each heading, and a long story keeps the newest facts", () => {
  const issues = Array.from({ length: 15 }, (_, at) => ({ reference: `POS-${String(at + 1).padStart(4, "0")}`, title: "x".repeat(200) }));
  for (const texts of Object.values(lineTexts)) {
    const week = weekMessage(texts, { period: "this_week", days: "16–22 Nov", fixed: issues.map(issue => ({ ...issue, line: "y".repeat(300) })), working: issues, waiting: issues });
    assert.ok(week.type === "text" && week.text.length <= 5_000 && !week.text.endsWith("…"));
    assert.equal(week.text.split(texts.more(5)).length, 4);
    assert.ok(!week.text.includes("POS-0011"));
  }
  const facts = Array.from({ length: 20 }, (_, at) => ({ day: `${at + 1} Nov`, lines: [`fact ${at + 1}`] }));
  const story = storyMessage(issue, facts);
  assert.deepEqual(story.type === "text" && story.text.split("\n"), [heading(issue), ...facts.slice(8).map(fact => `${fact.day} · ${fact.lines[0]}`)]);
  // Closing lines can be long: the newest still fits, and older ones make room.
  const long = storyMessage(issue, Array.from({ length: 8 }, (_, at) => ({ day: `${at + 1} Nov`, lines: ["z".repeat(900)] })));
  assert.ok(long.type === "text" && long.text.length <= 5_000 && long.text.includes("8 Nov") && !long.text.includes("1 Nov"));
});

test("the question about a closed issue has two buttons that carry only its ID", () => {
  const message = reopenMessage(lineTexts.en, issue, id);
  assert.deepEqual(actions(message).map(action => readTap(action.data!)), [{ kind: "reopen", id, open: true }, { kind: "reopen", id, open: false }]);
});

test("a ready answer stays inside the limits, and its two buttons name the sending", () => {
  for (const texts of Object.values(lineTexts)) {
    const message = readyMessage(texts, { issue: { ...issue, title: long }, answer: long.slice(0, 600), steps: Array(5).fill(long.slice(0, 200)), link: "https://app.example/page", id, version: 1_795_656_000_000 });
    assert.ok(message.type === "flex" && message.altText.length <= 400);
    const found = actions(message);
    assert.deepEqual(found.map(action => action.type), ["uri", "postback", "postback"]);
    assert.ok(found.every(action => action.label.length <= 20 && (action.data ?? "").length <= 300 && (action.displayText ?? "").length <= 300));
    assert.deepEqual(found.slice(1).map(action => readTap(action.data!)), [true, false].map(helped => ({ kind: "help", id, version: 1_795_656_000_000, helped })));
  }
  for (const data of [`1|help|${id}|x|yes`, `1|help|${id}|1|maybe`, `1|help|${id}|1`]) assert.ok(!readTap(data), data);
});
