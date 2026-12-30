// The answer screen over an ask kept in this page, so a test decides what a colleague and the team do meanwhile.
import { ConvexProvider, type ConvexReactClient } from "convex/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { ConvexError } from "convex/values";
import type { ComponentProps } from "react";
import { mount } from "./mount";
import { saveAnswerDraft } from "../../src/features/questions/answer-drafts";
import { AnswerView } from "../../src/features/questions/answer-view";
import { AudienceProvider, LanguageProvider } from "../../src/lib/i18n";
import "../../src/index.css";

declare global { interface Window { askData: { change: (more: object) => void } } }

const listeners = new Set<() => void>();
let ask: Record<string, unknown> = {
  id: "ask1", ticketId: "t1", title: "The printer", kind: "questions", state: "answered", answeredAt: 5, by: "Som",
  questions: [{ id: "q1", prompt: "What happens?", answer: "text", required: true, options: [] }],
  answers: [{ questionId: "q1", text: "Paper jam" }],
};
window.askData = { change: more => { ask = { ...ask, ...more }; listeners.forEach(listener => listener()); } };
// Written before Som answered, and never sent.
saveAnswerDraft("nok", "ask1", { answers: { q1: { questionId: "q1", text: "It smells of smoke" } }, index: 0, replaces: null });

const nothing = { page: [], isDone: true, continueCursor: "" };
const client = {
  watchQuery: (reference: FunctionReference<"query">) => ({
    onUpdate: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    localQueryResult: () => getFunctionName(reference) === "asks:get" ? ask : nothing,
    journal: () => undefined,
  }),
  mutation: (reference: FunctionReference<"mutation">, args: { replaces?: number | null }) =>
    getFunctionName(reference) === "asks:answer" && args.replaces !== (ask.changedAt ?? ask.answeredAt)
      ? Promise.reject(new ConvexError({ code: "ASK_ANSWERED" })) : Promise.resolve(null),
} as unknown as ConvexReactClient;

const props = {
  customerId: "nok", projectId: "p1", ticket: { _id: "t1", title: "Printer", status: "in_progress", media: [] }, askId: "ask1",
  onBack() {}, onConversation() {}, onNext() {},
} as unknown as ComponentProps<typeof AnswerView>;
mount(<ConvexProvider client={client}><LanguageProvider initial="en"><AudienceProvider audience="customer">
  <AnswerView {...props} />
</AudienceProvider></LanguageProvider></ConvexProvider>);
