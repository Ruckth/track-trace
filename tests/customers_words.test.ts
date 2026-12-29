/** Whose words a customer's people read, and what they wrote and did not send, as the screens say it. */
import assert from "node:assert/strict";
import test from "node:test";
import { ConvexProvider, ConvexReactClient } from "convex/react";
import { ConvexError } from "convex/values";
import { getFunctionName } from "convex/server";
import { createElement as h, type ComponentProps, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Id } from "../convex/_generated/dataModel";
import { colleagueCopy } from "../src/features/questions/colleague-copy";
import { clearAnswerDrafts, saveAnswerDraft, type AnswerDraft } from "../src/features/questions/answer-drafts";
import { AnswerView } from "../src/features/questions/answer-view";
import { questionCopy } from "../src/features/questions/question-copy";
import { quoteOf, type Quotable } from "../src/features/tickets/adapters/conversation";
import { Message } from "../src/features/tickets/chat/message";
import { threadOf } from "../src/features/tickets/chat/use-thread";
import { CustomerTicketRow } from "../src/features/tickets/customer-ticket-row";
import { AudienceProvider, LanguageProvider, localizeError, translate, type Language } from "../src/lib/i18n";
import type { AskAnswer, AskQuestion } from "../shared/customer-asks";

const languages = ["en", "th"] as const;
const other = { en: "Someone else", th: "คนอื่น" }, you = { en: "You", th: "คุณ" };

/** The words of a screen as one of a customer's people gets it. The server's answers are `answers`, by the name of the query. */
function words(language: Language, element: ReactElement, answers: Record<string, unknown> = {}) {
  const client = new ConvexReactClient("https://example.invalid");
  client.watchQuery = ((query: Parameters<typeof getFunctionName>[0]) => ({
    onUpdate: () => () => undefined, journal: () => undefined, localQueryLogs: () => undefined, localQueryResult: () => answers[getFunctionName(query)],
  })) as unknown as typeof client.watchQuery;
  const html = renderToStaticMarkup(h(ConvexProvider, { client }, h(LanguageProvider, { initial: language } as ComponentProps<typeof LanguageProvider>, h(AudienceProvider, { audience: "customer", children: element }))));
  return html.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");
}

type Row = ComponentProps<typeof CustomerTicketRow>["item"];
const row = (fields: object) => ({ _id: "t1", ticketNumber: 1, projectKey: "POS", title: "Printer stops", status: "in_progress", origin: "customer", lifecycle: "active", mediaCount: 0, createdAt: 1, updatedAt: 1, ...fields }) as unknown as Row;

test("the list says that somebody else wrote the last words, or the first ones", () => {
  for (const language of languages) {
    const shows = (fields: object) => words(language, h(CustomerTicketRow, { item: row(fields), onOpen() {} }));
    const said = (by?: string) => ({ latestReply: { role: "customer", excerpt: "It got worse", at: 1, ...(by === undefined ? {} : { by }) } });
    for (const [name, fields] of [[other[language], said("")], ["Som", said("Som")], [you[language], said()], [other[language], { excerpt: "It got worse", sentBy: "" }], [you[language], { excerpt: "It got worse" }]] as const) {
      assert.ok(shows(fields).includes(translate(language, "feedLatestReply", { name, reply: "It got worse" }, "customer")), `${language} ${name}: ${shows(fields)}`);
    }
  }
});

type Thread = Parameters<typeof threadOf>[0];
const said = (id: string, fields: object = {}) => ({ _id: id, _creationTime: 1, role: "customer", body: "It got worse", media: [], ...fields }) as unknown as Thread["results"][number];

test("in the chat, words of somebody else have a name above them, also the first ones", () => {
  const names = (sentBy: string | undefined, ...results: Thread["results"]) => threadOf({
    ticket: { ...row({ sentBy }), openAsks: undefined } as unknown as Thread["ticket"], role: "customer", words: { key: "Key", team: "Team" }, other: other.en, results, complete: true, outgoing: [], progress: undefined,
  }).entries.map(entry => entry.name);
  // The newest comes first from the server, and the words it began with stand on top.
  assert.deepEqual(names("", said("m3", { lineName: "" }), said("m2", { by: "Som" }), said("m1", { by: "" })), [other.en, other.en, "Som", "LINE"]);
  assert.deepEqual(names(undefined, said("m1")), [undefined, undefined]);
  assert.deepEqual(names("Som"), ["Som"]);
});

test("somebody without a name is somebody else in the history and on an answer, in both languages", () => {
  for (const language of languages) for (const say of [colleagueCopy[language].sentBy, colleagueCopy[language].answeredBy]) {
    assert.ok(say("").startsWith(other[language]), say(""));
    assert.ok(say("Som").startsWith("Som"), say("Som"));
  }
});

test("a quote says whose words it repeats, before and after it is sent", () => {
  for (const language of languages) {
    const quoted = (message: Thread["results"][number]) => {
      const answer = said("m2", { role: "staff", body: "Please switch it off", inReplyTo: "m1", quote: quoteOf(message as Quotable) });
      return words(language, h(Message, { item: { kind: "message", id: "m2", first: true, last: true, entry: { id: "m2", role: "staff", at: 1, message: answer } }, mine: "customer", actions: {} as ComponentProps<typeof Message>["actions"], chosen: false, onChoose() {}, justSent: false, found: false }));
    };
    // From the LINE group nobody of the customer has a name.
    for (const [name, fields] of [[other[language], { lineName: "" }], [other[language], { by: "" }], ["Som", { by: "Som" }], [you[language], {}]] as const) {
      assert.ok(quoted(said("m1", fields)).includes(`|${name} · It got worse|`), `${language} ${name}: ${quoted(said("m1", fields))}`);
    }
  }
});

test("a colleague who presses Yes on a price learns who decides, not only that it failed", () => {
  for (const language of languages) {
    const text = localizeError(new ConvexError({ code: "PRICE_OWN_PERSON" }), (key, values) => translate(language, key, values, "customer"));
    assert.notEqual(text, translate(language, "genericError", {}, "customer"));
    assert.match(text, language === "en" ? /^Only the person .* price\.$/ : /ราคา.*ตัดสินใจ/);
  }
});

const questions: AskQuestion[] = [
  { id: "q1", prompt: "Which printer?", answer: "one", required: true, options: [{ id: "a", label: "The one by the door" }, { id: "b", label: "The one in the kitchen" }] },
  { id: "q2", prompt: "What happens?", answer: "text", required: true, options: [] },
];
const mine: AskAnswer[] = [{ questionId: "q1", choices: ["a"], note: "Since Monday" }, { questionId: "q2", text: "It smells of smoke" }];
const theirs: AskAnswer[] = [{ questionId: "q1", choices: ["b"] }, { questionId: "q2", text: "Paper jam" }];

/** The questions as they stand on the server, opened by somebody who had written `draft` before. */
function opened(ask: object, draft?: Partial<AnswerDraft>) {
  clearAnswerDrafts();
  if (draft) saveAnswerDraft("nok", "ask1", { answers: Object.fromEntries(mine.map(answer => [answer.questionId, answer])), index: 0, replaces: null, ...draft });
  const props = { customerId: "nok", projectId: "p1" as Id<"projects">, ticket: { ...row({}), openAsks: undefined } as unknown as ComponentProps<typeof AnswerView>["ticket"], askId: "ask1", onBack() {}, onConversation() {}, onNext() {} };
  return words("en", h(AnswerView, props), { "asks:get": { id: "ask1", ticketId: "t1", title: "The printer", kind: "questions", ...ask } });
}
const answered = (answers: AskAnswer[], more: object = {}) => ({ state: "answered", questions, answers, answeredAt: 5, ...more });
const { notSent, useMine } = colleagueCopy.en;

test("what somebody wrote and did not send stays in view, whoever answered first", () => {
  const written = [notSent, "It smells of smoke", "Since Monday"];
  // The LINE group answers under the account of its own person, so for them the answer has no other name.
  for (const [who, more, says] of [["the own LINE group", {}, questionCopy.en.sent], ["a LINE group", { lineName: "" }, "Someone else answered"], ["a former colleague", { by: "" }, "Someone else answered"], ["a colleague", { by: "Som" }, "Som answered"]] as const) {
    const screen = opened(answered(theirs, more), {});
    for (const text of [says, ...written, "Paper jam", useMine]) assert.ok(screen.includes(text), `${who}: ${text} in ${screen}`);
  }
  // A change that was still being written when the team started.
  const late = opened(answered(theirs, { locked: true }), { editing: true, replaces: 5 });
  for (const text of [...written, questionCopy.en.lockedLine]) assert.ok(late.includes(text), late);
  assert.equal(late.includes(useMine), false);
});

test("an answer that arrived is not called unsent, and neither is nothing", () => {
  // Sent, and the page was closed before it heard so.
  assert.equal(opened(answered(mine), {}).includes(notSent), false);
  assert.equal(opened(answered([{ ...mine[0], note: " Since Monday " }, mine[1]]), {}).includes(notSent), false);
  assert.equal(opened(answered(theirs)).includes(notSent), false);
});

test("when the questions are withdrawn, the words written for them stay to be read and copied", () => {
  const withdrawn = opened({ state: "withdrawn" }, {});
  for (const text of [questionCopy.en.withdrawnLine, notSent, "It smells of smoke", "Since Monday"]) assert.ok(withdrawn.includes(text), `${text} in ${withdrawn}`);
  // A choice alone says nothing without its question.
  for (const draft of [undefined, { answers: { q1: { questionId: "q1", choices: ["a"] } } }]) assert.equal(opened({ state: "withdrawn" }, draft).includes(notSent), false);
});
