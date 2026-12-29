import { defineTable } from "convex/server";
import { v } from "convex/values";
import { askPriceValidator } from "./quote_schema";

/** Customer questions. See docs/customer-questions.md. */

const askKind = v.union(v.literal("questions"), v.literal("yesno"));
const askState = v.union(v.literal("draft"), v.literal("open"), v.literal("answered"), v.literal("withdrawn"));

export const latestReplyValidator = v.object({
  role: v.union(v.literal("staff"), v.literal("customer")), at: v.number(), excerpt: v.string(), awaitingCustomer: v.boolean(),
  answeredCustomerRequest: v.optional(v.boolean()), hasLink: v.optional(v.boolean()),
  // How many photos the message brought, for one without words.
  photos: v.optional(v.number()),
  // The excerpt sums up answers, so built-in words like "Yes" can follow the reader's language.
  fromAnswers: v.optional(v.literal(true)),
  // Which of the customer's people wrote it. Never sent as it is: their colleagues read a name.
  from: v.optional(v.id("customers")),
  // Written in LINE, where the account is the chat's: its writer can be somebody else, so it names nobody.
  inLine: v.optional(v.literal(true)),
});

const exampleValidator = v.union(
  v.object({ kind: v.literal("text"), text: v.string() }),
  v.object({ kind: v.literal("code"), body: v.string(), text: v.optional(v.string()) }),
);

export const askQuestionValidator = v.object({
  id: v.string(), prompt: v.string(), answer: v.union(v.literal("one"), v.literal("many"), v.literal("text")),
  required: v.boolean(), case: v.optional(exampleValidator),
  options: v.array(v.object({
    id: v.string(), label: v.string(), hint: v.optional(v.string()), recommended: v.optional(v.literal(true)),
    example: v.optional(exampleValidator),
  })),
});

export const askAnswerValidator = v.object({
  questionId: v.string(), choices: v.optional(v.array(v.string())), other: v.optional(v.string()),
  text: v.optional(v.string()), note: v.optional(v.string()),
});

/** The open asks copied onto the Ticket so lists need no extra reads. */
export const openAskValidator = v.object({
  id: v.id("customerAsks"), kind: askKind, title: v.string(), questionCount: v.number(),
  neededBy: v.optional(v.number()), sentAt: v.number(), remindedAt: v.optional(v.number()),
  example: v.optional(v.object({ kind: v.union(v.literal("text"), v.literal("code")), text: v.string() })),
  // It names an amount, so only the Ticket's own person answers it.
  amount: v.optional(v.literal(true)),
});

export const customerCheckValidator = v.union(v.literal("asked"), v.literal("confirmed"));

export const askTables = {
  customerAsks: defineTable({
    ticketId: v.id("tickets"), projectId: v.id("projects"), kind: askKind, state: askState,
    title: v.string(), questionCount: v.number(), revision: v.number(), requestId: v.string(),
    // A step of a big Ticket passed this question on. Only staff learn that.
    fromStep: v.optional(v.literal(true)),
    // The questions of a plan page. They go out when staff share the page, and never without it.
    pageId: v.optional(v.id("ticketPages")),
    // The price of a Request. The screens show it beside the question; no message text holds it.
    price: v.optional(askPriceValidator),
    // Whom that price was asked of. Another customer the Ticket goes to later cannot read it.
    priceFor: v.optional(v.object({ customerId: v.id("customers"), businessId: v.optional(v.id("businesses")) })),
    // The step is done with the answer. It cannot change any more and is no longer news.
    usedAt: v.optional(v.number()),
    // Digest of the input that created the row, so a retry survives later edits.
    inputDigest: v.string(),
    messageId: v.optional(v.id("ticketMessages")), neededBy: v.optional(v.number()),
    createdByStaffId: v.optional(v.id("staff")), sentAt: v.optional(v.number()),
    firstOpenedAt: v.optional(v.number()), remindedAt: v.optional(v.number()),
    answeredAt: v.optional(v.number()), changedAt: v.optional(v.number()), lockedAt: v.optional(v.number()),
    withdrawnAt: v.optional(v.number()), withdrawnReason: v.optional(v.union(v.literal("staff"), v.literal("resolved"))),
    // Unread alerts the withdrawal removed, oldest first, so its Undo brings back those and no others.
    withdrawnAlerts: v.optional(v.array(v.union(v.literal("ask"), v.literal("reminder")))),
    // And the people who had not read them.
    withdrawnTo: v.optional(v.array(v.id("customers"))),
    createdAt: v.number(), updatedAt: v.number(),
  }).index("by_ticket", ["ticketId", "state"]).index("by_ticket_request", ["ticketId", "requestId"]),
  // Never changes after sending.
  questionSets: defineTable({
    askId: v.id("customerAsks"), ticketId: v.id("tickets"), questions: v.array(askQuestionValidator),
  }).index("by_ask", ["askId"]).index("by_ticket", ["ticketId"]),
  questionAnswers: defineTable({
    askId: v.id("customerAsks"), ticketId: v.id("tickets"), customerId: v.id("customers"),
    sessionId: v.id("sessionAdmissions"), answers: v.array(askAnswerValidator), requestId: v.string(),
    submittedAt: v.number(), changedAt: v.optional(v.number()),
  }).index("by_ask", ["askId"]).index("by_ticket", ["ticketId"]),
};
