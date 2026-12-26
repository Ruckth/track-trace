import { defineTable } from "convex/server";
import { v } from "convex/values";
import { lineAiFileRef } from "./line_schema";

const enrollment = { chatId: v.id("lineChats"), joinedAt: v.number() };

/** Replies to the bot. See docs/line-bots.md. */
export const lineStoryTables = {
  // Which issues a message of the bot was about, so a reply to it finds them. Never its words.
  lineSent: defineTable({
    ...enrollment, messageId: v.string(), ticketId: v.id("tickets"), sentAt: v.number(),
    // A reply to this message was already asked to name the issue.
    hinted: v.optional(v.boolean()),
  }).index("by_message", ["chatId", "messageId"])
    .index("by_ticket", ["ticketId"])
    .index("by_sent", ["sentAt"]),
  // Words added to a closed issue, while the chat is asked whether to open it again.
  lineReopens: defineTable({
    ...enrollment, ticketId: v.id("tickets"), closeEventId: v.optional(v.id("ticketEvents")),
    // The reply they came in, so unsending it takes them back.
    messageId: v.string(),
    // Erased once answered, unsent or a day old.
    words: v.optional(v.string()),
    // Who wrote them.
    digest: v.string(), createdAt: v.number(),
    // Photos sent with them, which go on the issue when they do.
    files: v.optional(v.array(lineAiFileRef)),
  }).index("by_ticket", ["ticketId"])
    .index("by_message", ["chatId", "messageId"])
    .index("by_created", ["createdAt"]),
};
