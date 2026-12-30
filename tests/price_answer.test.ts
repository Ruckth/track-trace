/** A price question, as the person reads it who was not the first to answer. */
import assert from "node:assert/strict";
import test from "node:test";
import { ConvexProvider, ConvexReactClient } from "convex/react";
import { getFunctionName } from "convex/server";
import { createElement as h, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { clearAnswerDrafts, saveAnswerDraft } from "../src/features/questions/answer-drafts";
import { AnswerView } from "../src/features/questions/answer-view";
import { AudienceProvider, LanguageProvider } from "../src/lib/i18n";

/** The screen once somebody called Som has answered. */
function answeredBySom(choice: "yes" | "no") {
  const client = new ConvexReactClient("https://example.invalid");
  const ask = {
    id: "ask1", ticketId: "t1", title: "Price", kind: "questions", state: "answered", answeredAt: 5, by: "Som",
    price: { baht: 1500, days: 2, gets: "A new layout" }, questions: [{ id: "start", prompt: "Shall we start?", answer: "one", required: true, options: [] }],
    answers: [{ questionId: "start", choices: [choice] }],
  };
  client.watchQuery = ((query: Parameters<typeof getFunctionName>[0]) => ({
    onUpdate: () => () => undefined, journal: () => undefined, localQueryLogs: () => undefined,
    localQueryResult: () => getFunctionName(query) === "asks:get" ? ask : undefined,
  })) as unknown as typeof client.watchQuery;
  const props = { customerId: "nok", projectId: "p1", ticket: { _id: "t1", title: "Printer", status: "in_progress", media: [] }, askId: "ask1", onBack() {}, onConversation() {}, onNext() {} } as unknown as ComponentProps<typeof AnswerView>;
  return renderToStaticMarkup(h(ConvexProvider, { client }, h(LanguageProvider, { initial: "en" } as ComponentProps<typeof LanguageProvider>,
    h(AudienceProvider, { audience: "customer", children: h(AnswerView, props) }))));
}

test("a colleague's answer to a price says whether it was yes or no", () => {
  clearAnswerDrafts();
  assert.match(answeredBySom("yes"), /Som answered: Yes/);
  assert.match(answeredBySom("no"), /Som answered: No/);
});

test("the reason written for a price stays in view when somebody else answered first", () => {
  clearAnswerDrafts();
  saveAnswerDraft("nok", "ask1", { answers: { start: { questionId: "start", note: "Too expensive for us" } }, index: 0, replaces: null });
  assert.match(answeredBySom("yes"), /Too expensive for us/);
  clearAnswerDrafts();
});
