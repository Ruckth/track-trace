import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import type { Id } from "../convex/_generated/dataModel";
import type { TicketSummary } from "../shared/ticket-contracts";
import {
  addMatches, firstLine, homeSections, loadedMatches, nextAsk, openAsksInOrder, reasonFor, secondLine, showSearch, turnOf, unreadReasons, withAnswers,
} from "../src/features/tickets/customer-queue";
import { customerQueuePageArgs } from "../src/features/tickets/list-reads";
import { nextTurn } from "../src/features/tickets/next-turn";
import { type AnswerGiven, answerState, answersGiven, forgetAnswers, forgetAnswersOf, forgetConfirmed, rememberAnswer } from "../src/features/questions/answers-given";

function row(id: string, status: TicketSummary["status"], createdAt: number, extra: Partial<TicketSummary> = {}): TicketSummary {
  return { _id: id as Id<"tickets">, projectId: "project" as Id<"projects">, projectKey: "POS", ticketNumber: createdAt,
    title: id, excerpt: "Printer context", status, lifecycle: "active", version: 0, mediaCount: 0, annotationCount: 0,
    createdAt, updatedAt: createdAt, tagIds: [], tags: [], urgencyScore: undefined, archivedAt: undefined, ...extra };
}

type OpenAsk = NonNullable<TicketSummary["openAsks"]>[number];
const ask = (id: string, sentAt: number, neededBy?: number): OpenAsk =>
  ({ id: id as Id<"customerAsks">, kind: "questions", title: id, questionCount: 2, sentAt, neededBy });
const ids = (rows: TicketSummary[]) => rows.map(item => item._id as string);

test("home splits issues into Your turn, Sent, We're on it and Fixed", () => {
  const rows = [
    row("sent", "new", 1), row("working", "in_progress", 5), row("fixed", "done", 2),
    row("check", "done", 3, { customerCheck: "asked" }), row("confirmed", "done", 4, { customerCheck: "confirmed" }),
    row("asked", "in_progress", 6, { openAsks: [ask("a", 1)] }), row("waiting", "waiting", 7),
    row("replied", "waiting", 8, { latestReply: { role: "customer", at: 9, excerpt: "Done", awaitingCustomer: false, answeredCustomerRequest: true } }),
  ];
  const sections = homeSections(rows);
  assert.deepEqual(ids(sections.yourTurn), ["waiting", "asked", "check"]);
  assert.deepEqual(ids(sections.sent), ["sent"]);
  assert.deepEqual(ids(sections.working), ["replied", "working"]);
  assert.deepEqual(ids(sections.fixed), ["confirmed", "fixed"]);
  assert.equal(rows[0]._id, "sent", "sorting must not mutate subscription data");
  assert.deepEqual(ids(homeSections([rows[1], rows[1]]).working), ["working"], "an issue appears once");
});

test("Your turn sorts by needed-by day, then newest", () => {
  const rows = [
    row("no-day-old", "waiting", 1), row("later", "in_progress", 2, { openAsks: [ask("a", 1, 900)] }),
    row("no-day-new", "waiting", 3), row("soon", "new", 4, { openAsks: [ask("b", 1, 2_000), ask("c", 2, 500)] }),
  ];
  assert.deepEqual(ids(homeSections(rows).yourTurn), ["soon", "later", "no-day-new", "no-day-old"]);
});

test("a row in Your turn asks for its most pressing question, a reply, or whether it is fixed", () => {
  const first = ask("dated", 9, 100), yesNo = { ...ask("Is it printing?", 1), kind: "yesno" as const };
  assert.deepEqual(turnOf(row("set", "waiting", 1, { openAsks: [yesNo, first] })), { kind: "questions", ask: first, others: 1 });
  assert.deepEqual(turnOf(row("yesno", "waiting", 1, { openAsks: [yesNo] })), { kind: "yesno", ask: yesNo, others: 0 });
  // One that a colleague has to answer is left out: of what is asked, of the count, and of the turn itself.
  const theirs = { ...ask("their price", 1, 50), theirs: "nok" };
  assert.deepEqual(turnOf(row("mixed", "waiting", 1, { openAsks: [theirs, yesNo] })), { kind: "yesno", ask: yesNo, others: 0 });
  assert.deepEqual(ids(homeSections([row("colleague", "waiting", 1, { openAsks: [theirs] })]).working), ["colleague"]);
  assert.deepEqual(turnOf(row("reply", "waiting", 1)), { kind: "reply", ask: undefined, others: 0 });
  assert.deepEqual(turnOf(row("fixed", "done", 1, { customerCheck: "asked" })), { kind: "fixed", ask: undefined, others: 0 });
});

test("the second line says who spoke last, what a question is about, and never the topic again", () => {
  const reply = { role: "staff" as const, at: 2, excerpt: "We added it", awaitingCustomer: false, answeredCustomerRequest: false };
  const said = { kind: "said", hasLink: undefined, fromAnswers: undefined };
  // What the team asked is the bold line, so the topic stands under it. A fixed one asks there.
  const lines = (item: Parameters<typeof turnOf>[0]) => [firstLine(item, turnOf(item)), secondLine(item, turnOf(item))];
  const yesNo = { ...ask("Is it printing?", 1), kind: "yesno" as const, title: "Is it printing?" };
  assert.deepEqual(lines(row("yesno", "waiting", 1, { latestReply: reply, openAsks: [yesNo] })), ["Is it printing?", { kind: "topic" }]);
  assert.deepEqual(lines(row("set", "waiting", 1, { latestReply: reply, openAsks: [{ ...ask("set", 1), title: "Your receipts" }] })), ["Your receipts", { kind: "topic" }]);
  assert.deepEqual(lines(row("fixed", "done", 1, { latestReply: reply, customerCheck: "asked" })), ["fixed", { kind: "fixed" }]);
  assert.deepEqual(lines(row("words", "waiting", 1, { latestReply: { ...reply, excerpt: "Which till is it?", awaitingCustomer: true } })), ["Which till is it?", { kind: "topic" }]);
  // Without a question in words, it still says what the team waits for.
  assert.deepEqual(lines(row("no words", "waiting", 1)), ["no words", { kind: "update" }]);
  assert.deepEqual(lines(row("own words", "waiting", 1, { latestReply: { ...reply, role: "customer" } })), ["own words", { kind: "update" }]);
  assert.deepEqual(lines(row("picture", "waiting", 1, { latestReply: { ...reply, excerpt: "", photos: 1 } })), ["picture", { ...said, by: "team", text: "", photos: 1 }]);
  // A question named like the issue is not written twice.
  assert.deepEqual(lines(row("same", "waiting", 1, { latestReply: reply, openAsks: [{ ...ask("same", 1), title: "same" }] })), ["same", { ...said, by: "team", text: "We added it", photos: 0 }]);
  assert.deepEqual(secondLine(row("team", "in_progress", 1, { latestReply: reply })), { ...said, by: "team", text: "We added it", photos: 0 });
  assert.deepEqual(secondLine(row("you", "in_progress", 1, { latestReply: { ...reply, role: "customer", excerpt: "", photos: 2 } })), { ...said, by: "you", text: "", photos: 2 });
  assert.deepEqual(secondLine(row("link", "in_progress", 1, { latestReply: { ...reply, excerpt: "", hasLink: true } })), { ...said, by: "team", text: "", hasLink: true, photos: 0 });
  // Nobody has answered yet: the words it was sent with, or its photos.
  assert.deepEqual(secondLine(row("sent", "new", 1)), { kind: "said", by: "you", text: "Printer context", photos: 0 });
  assert.deepEqual(secondLine(row("photos", "new", 1, { excerpt: "", mediaCount: 3, photoCount: 3 })), { kind: "said", by: "you", text: "", photos: 3 });
  assert.deepEqual(secondLine(row("for you", "new", 1, { openedByStaff: true })), { kind: "said", by: "team", text: "Printer context", photos: 0 });
  assert.equal(secondLine(row("Printer context ", "new", 1)), undefined);
  assert.equal(secondLine(row("empty", "new", 1, { excerpt: " " })), undefined);
  // A topic made of the first words is not said twice.
  assert.equal((secondLine(row("The printer stops.", "new", 1, { excerpt: "The printer stops. Both tills, since noon." })) as { text: string }).text, "Both tills, since noon.");
  assert.equal((secondLine(row("The receipt printer in the kitchen stops…", "new", 1, { excerpt: "The receipt printer in the kitchen stops after lunch" })) as { text: string }).text, "after lunch");
});

test("an issue opens its most pressing ask and Next moves on to another one", () => {
  const asks = [ask("late-sent", 5), ask("early-sent", 1), ask("dated", 9, 100)];
  assert.deepEqual(openAsksInOrder(asks).map(item => item.id as string), ["dated", "early-sent", "late-sent"]);
  const rows = [row("one", "waiting", 1, { openAsks: [ask("current", 1, 10)] }), row("two", "waiting", 2, { openAsks: [ask("other", 1, 20)] })];
  assert.deepEqual(nextAsk(rows, "current"), { ticketId: "two", askId: "other" });
  assert.deepEqual(nextAsk(rows, "other"), { ticketId: "one", askId: "current" });
  assert.equal(nextAsk(rows.slice(0, 1), "current"), undefined);
});

test("After an answer the next issue is another one, the earliest day first, at its questions when it has a set", () => {
  const yesNo = { ...ask("Is tax inside the price?", 1, 20), kind: "yesno" as const };
  const rows = [
    row("answered", "waiting", 9), row("set", "waiting", 1, { openAsks: [ask("questions", 1, 10)] }),
    row("yes-no", "waiting", 2, { openAsks: [yesNo] }), row("fixed?", "done", 3, { customerCheck: "asked" }), row("working", "in_progress", 8),
  ];
  assert.deepEqual(nextTurn(rows, "answered" as Id<"tickets">), { ticketId: "set", askId: "questions", title: "set" });
  assert.deepEqual(nextTurn(rows, "set" as Id<"tickets">), { ticketId: "yes-no", askId: undefined, title: "Is tax inside the price?" });
  assert.deepEqual(nextTurn(rows.slice(3), "answered" as Id<"tickets">), { ticketId: "fixed?", askId: undefined, title: "fixed?" });
  assert.equal(nextTurn(rows.slice(3), "fixed?" as Id<"tickets">), undefined);
  assert.equal(nextTurn(rows.slice(4), "answered" as Id<"tickets">), undefined);
});

test("a search first shows the loaded issues that hold every word, in any case and language", () => {
  const rows = [
    row("Printer stops", "new", 7), row("Drawer", "new", 12, { excerpt: "The PRINTER opens it" }), row("ลิ้นชักไม่เปิด", "new", 3, { excerpt: "" }),
    row("Till", "waiting", 4, { excerpt: "", latestReply: { role: "staff", at: 9, excerpt: "Which printer?", awaitingCustomer: true } }),
  ];
  assert.deepEqual(ids(loadedMatches(rows, "printer")), ["Printer stops", "Drawer", "Till"]);
  assert.deepEqual(ids(loadedMatches(rows, " stops  PRINT ")), ["Printer stops"]);
  assert.deepEqual(ids(loadedMatches(rows, "ลิ้นชัก")), ["ลิ้นชักไม่เปิด"]);
  assert.deepEqual(ids(loadedMatches(rows, "pos-0012")), ["Drawer"]);
  assert.deepEqual(loadedMatches(rows, "scanner"), []);
});

test("search appears from six issues or while a query exists", () => {
  assert.equal(showSearch(9, ""), false);
  assert.equal(showSearch(10, ""), true);
  assert.equal(showSearch(0, "printer"), true);
});

test("each issue shows one unread reason, the newest", () => {
  const id = (value: string) => value as Id<"tickets">;
  const reasons = unreadReasons([
    { ticketId: id("a"), kind: "status", status: "done", date: 1 }, { ticketId: id("a"), kind: "reply", date: 2 },
    { ticketId: id("b"), kind: "status", status: "done", date: 1 }, { ticketId: id("c"), kind: "status", status: "in_progress", date: 1 },
    { ticketId: id("d"), kind: "ask", date: 1 }, { ticketId: id("e"), kind: "reminder", date: 1 },
  ]);
  assert.deepEqual([...reasons], [["a", "newReply"], ["b", "fixedNews"], ["c", "updated"], ["d", "newQuestions"], ["e", "reminder"]]);
});

test("an issue the customer said is not fixed no longer reads as fixed", () => {
  const reasons = unreadReasons([
    { ticketId: "again" as Id<"tickets">, kind: "status", status: "done", date: 1 }, { ticketId: "reply" as Id<"tickets">, kind: "reply", date: 1 },
  ]);
  assert.equal(reasonFor(row("again", "done", 1, { customerCheck: "asked" }), reasons), "fixedNews");
  assert.equal(reasonFor(row("again", "acknowledged", 2), reasons), undefined);
  assert.equal(reasonFor(row("reply", "acknowledged", 2), reasons), "newReply");
});

test("a finished issue is no news, unless a reply on it was never read", () => {
  const reasons = unreadReasons([
    { ticketId: "checked" as Id<"tickets">, kind: "status", status: "done", date: 1 }, { ticketId: "moved" as Id<"tickets">, kind: "status", status: "in_progress", date: 1 },
    { ticketId: "reply" as Id<"tickets">, kind: "reply", date: 1 },
  ]);
  assert.equal(reasonFor(row("checked", "done", 1, { customerCheck: "confirmed" }), reasons), undefined);
  assert.equal(reasonFor(row("moved", "done", 1), reasons), undefined);
  assert.equal(reasonFor(row("reply", "done", 1, { customerCheck: "confirmed" }), reasons), "newReply");
});

test("an answered issue keeps its place until the team moves on, and never hides a new question", () => {
  const projectId = "project" as Id<"projects">;
  const question: OpenAsk = { ...ask("q", 1), kind: "yesno", questionCount: 1 };
  const was = row("drawer", "waiting", 5, { openAsks: [question] });
  const after = row("drawer", "waiting", 5, { latestReply: { role: "customer", at: 9, excerpt: "Yes", awaitingCustomer: false, answeredCustomerRequest: true } });
  const given: AnswerGiven = { key: "q", ticketId: was._id, ask: question, yes: true, status: "waiting", version: 0, row: was };
  const others = [row("newer", "waiting", 9), row("older", "waiting", 1)];
  const home = (rows: TicketSummary[], answers = [given]) => homeSections(withAnswers([...others, ...rows], answers, projectId));
  // Same place as before the answer, and nowhere else.
  assert.deepEqual(ids(home([after]).yourTurn), ["newer", "drawer", "older"]);
  assert.deepEqual(ids(home([after]).working), []);
  assert.equal(answerState(given, after), "open");
  // Staff start: it stays readable, and can no longer change.
  assert.equal(answerState(given, { ...after, status: "in_progress" }), "locked");
  assert.equal(answerState({ ...given, locked: true }, after), "locked");
  // A second question on the same issue is shown as itself, with the first answer still open to change.
  const next = { ...after, openAsks: [{ ...question, id: "q2" as OpenAsk["id"] }] };
  assert.equal(home([next]).yourTurn.find(item => item._id === was._id), next);
  assert.equal(answerState(given, next), "open");
  assert.deepEqual(ids(homeSections(withAnswers(others, [{ ...given, row: undefined }], projectId)).yourTurn), ["newer", "older"]);
  assert.deepEqual(ids(homeSections(withAnswers(others, [given], "other" as Id<"projects">)).yourTurn), ["newer", "older"]);

  const check: AnswerGiven = { key: "drawer", ticketId: was._id, yes: true, status: "done", version: 3 };
  assert.equal(answerState(check, row("drawer", "done", 5, { customerCheck: "confirmed" })), "open");
  assert.equal(answerState(check, row("drawer", "in_progress", 5)), "locked");
  // Fixed again after "Not yet": the new check replaces the old answer.
  assert.equal(answerState({ ...check, yes: false, status: "in_progress" }, row("drawer", "in_progress", 5)), "open");
  assert.equal(answerState({ ...check, yes: false, status: "in_progress" }, row("drawer", "done", 5, { customerCheck: "asked" })), "over");
  assert.equal(answerState(check, undefined), "open");
});

test("a confirmed fix leaves the list once another issue is opened; every other answer keeps its place", () => {
  const answer = (key: string, more: Partial<AnswerGiven>): AnswerGiven => ({ key, ticketId: key as Id<"tickets">, yes: true, status: "done", version: 1, ...more });
  forgetAnswers();
  for (const item of [answer("fixed", {}), answer("open", {}), answer("notYet", { yes: false }), answer("yesNo", { ask: { id: "q" } as AnswerGiven["ask"] })]) rememberAnswer(item);
  forgetConfirmed("open");
  assert.deepEqual(answersGiven().map(item => item.key), ["open", "notYet", "yesNo"]);
  forgetAnswers();
});

test("the server's matches come below the ones already on screen, which stay where they are", () => {
  const [a, b, c, d] = ["a", "b", "c", "d"].map((id, index) => row(id, "new", index));
  const freshA = { ...a, status: "done" as const };
  assert.deepEqual(addMatches([b, a], [d, freshA, c]), [b, freshA, d, c]);
  assert.deepEqual(addMatches([], [c, a]), [c, a]);
});

test("customer queue page arguments subscribe directly per group", () => {
  const projectId = "project" as Id<"projects">;
  assert.equal(customerQueuePageArgs(undefined, "active", true), "skip");
  assert.equal(customerQueuePageArgs(projectId, "active", false), "skip");
  assert.deepEqual(customerQueuePageArgs(projectId, "active", true), { projectId, lifecycle: "active", customerGroup: "active" });
  assert.deepEqual(customerQueuePageArgs(projectId, "waiting", true), { projectId, lifecycle: "active", customerGroup: "waiting" });
  assert.deepEqual(customerQueuePageArgs(projectId, "done", true), { projectId, lifecycle: "active", customerGroup: "done" });
});

test("customer queue adapter mounts one pageTickets subscription", () => {
  const source = readFileSync(resolve(import.meta.dirname, "../src/features/tickets/adapter.ts"), "utf8");
  const start = source.indexOf("export function useCustomerTickets");
  const end = source.indexOf("\nexport function ", start + 1);
  assert.ok(start >= 0 && end > start, "useCustomerTickets function block must exist");
  const body = source.slice(start, end);
  assert.equal((body.match(/usePaginatedQuery\(/g) ?? []).length, 1, "useCustomerTickets must mount one pageTickets subscription");
  assert.equal((body.match(/useQuery\(/g) ?? []).length, 0, "useCustomerTickets must not mount extra useQuery calls");
});

test("an archived issue takes its answers off the list", () => {
  const answer = (key: string, ticketId: string): AnswerGiven => ({ key, ticketId: ticketId as Id<"tickets">, yes: true, status: "waiting", version: 1 });
  rememberAnswer(answer("ask", "archived"));
  rememberAnswer(answer("archived", "archived"));
  rememberAnswer(answer("other", "kept"));
  forgetAnswersOf("archived");
  assert.deepEqual(answersGiven().map(item => item.key), ["other"]);
});
