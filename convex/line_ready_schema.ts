import { defineTable } from "convex/server";
import { v } from "convex/values";
import { lineAiFileRef } from "./line_schema";

export const answerWords = v.object({ answer: v.string(), steps: v.array(v.string()) });
export const answerWording = v.object({ question: v.string(), answer: v.string(), steps: v.array(v.string()) });

/** Ready answers of the LINE helper. See docs/line-bots.md. */
export const lineReadyTables = {
  lineAnswers: defineTable({
    projectId: v.id("projects"),
    // Its short name for the AI. Never used twice while a row with it is kept.
    number: v.number(),
    th: v.optional(answerWording), en: v.optional(answerWording),
    pageId: v.optional(v.id("ticketPages")),
    on: v.boolean(), sent: v.number(), helped: v.number(),
    // Deleted, and kept a while so that Undo brings it back.
    removedAt: v.optional(v.number()),
    createdAt: v.number(), updatedAt: v.number(),
  }).index("by_project", ["projectId", "removedAt", "on"])
    .index("by_project_number", ["projectId", "number"])
    .index("by_removed", ["removedAt"]),
  // A question somebody asked the bot how to do, waiting for a staff tap, and then behind the two buttons.
  lineQuestions: defineTable({
    chatId: v.id("lineChats"), joinedAt: v.number(), projectId: v.id("projects"),
    // The issue it is about, if any.
    ticketId: v.optional(v.id("tickets")),
    // The message it came in, so unsending it takes the words back.
    messageId: v.string(),
    // As asked. Erased once nothing needs them.
    text: v.optional(v.string()),
    // Sent with it. Staff see how many; they are copied only when "Still stuck" puts the words on an issue.
    files: v.optional(v.array(lineAiFileRef)),
    // The reading of the message, so that words the bot cannot put on an issue can wait for staff.
    intakeId: v.optional(v.id("lineAiIntakes")),
    // The same words asked again by the same person are the same question.
    same: v.string(), senderDigest: v.string(), personId: v.optional(v.id("linePeople")),
    // The chat's Ticket owner when it was asked: under another one nothing goes.
    ownerCustomerId: v.optional(v.id("customers")),
    // The ready answer that fits, or the one that was sent.
    answerId: v.optional(v.id("lineAnswers")),
    state: v.union(v.literal("waiting"), v.literal("sending"), v.literal("sent"), v.literal("expired"), v.literal("withdrawn")),
    // "Still stuck" brought it back to the team, and the last try to send did not reach the chat.
    again: v.optional(v.boolean()), failed: v.optional(v.boolean()),
    sentAt: v.optional(v.number()), helped: v.optional(v.boolean()), stuck: v.optional(v.boolean()),
    createdAt: v.number(), expiresAt: v.number(),
  }).index("by_chat_sender", ["chatId", "senderDigest", "createdAt"])
    .index("by_chat_message", ["chatId", "messageId"])
    .index("by_project_state", ["projectId", "state", "expiresAt"])
    .index("by_ticket", ["ticketId"])
    .index("by_created", ["createdAt"]),
};
