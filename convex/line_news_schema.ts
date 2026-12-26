import { defineTable } from "convex/server";
import { v } from "convex/values";

const enrollment = { chatId: v.id("lineChats"), joinedAt: v.number() };

/** The bot talks in a customer's LINE chat. See docs/line-bots.md. */
export const lineNewsTables = {
  // What a chat has to hear about one of its Tickets. Written with the change itself, so neither exists without the other.
  lineNews: defineTable({
    ...enrollment, projectId: v.id("projects"), ticketId: v.id("tickets"),
    kind: v.union(v.literal("status"), v.literal("planned"), v.literal("reply"), v.literal("ask"), v.literal("reminder")),
    askId: v.optional(v.id("customerAsks")), messageId: v.optional(v.id("ticketMessages")),
    // The same news is written once: `key` names it within the enrollment.
    key: v.string(),
    // Dropped: it was no longer true when its turn came.
    state: v.union(v.literal("waiting"), v.literal("sent"), v.literal("dropped")),
    dueAt: v.number(), deliveryId: v.optional(v.id("lineDeliveries")), updatedAt: v.number(),
  }).index("by_chat_state", ["chatId", "state", "dueAt"])
    .index("by_chat_key", ["chatId", "joinedAt", "key"])
    .index("by_ticket", ["ticketId"])
    .index("by_state_due", ["state", "dueAt"])
    .index("by_updated", ["updatedAt"]),
  // One request to LINE. A retry sends exactly these messages again under the same key.
  lineDeliveries: defineTable({
    ...enrollment, botId: v.id("lineBots"), projectId: v.id("projects"), ticketIds: v.array(v.id("tickets")),
    // News for many groups: which group's line of which notice this is.
    noticeChatId: v.optional(v.id("lineNoticeChats")),
    // JSON, erased once the request is settled.
    messages: v.optional(v.string()),
    // It answers something said or tapped in the chat, so it is no news from the team.
    answer: v.optional(v.boolean()),
    // An answer costs nothing while LINE's reply token is fresh.
    replyToken: v.optional(v.string()), replyUntil: v.optional(v.number()),
    retryKey: v.string(),
    state: v.union(v.literal("pending"), v.literal("accepted"), v.literal("rejected"), v.literal("unknown"), v.literal("limited"), v.literal("suppressed")),
    attempt: v.number(), uncertain: v.optional(v.boolean()), leaseId: v.optional(v.string()), leaseExpiresAt: v.optional(v.number()),
    nextAt: v.number(), createdAt: v.number(), updatedAt: v.number(), expiresAt: v.number(),
  }).index("by_state_next", ["state", "nextAt"])
    .index("by_created", ["createdAt"]),
  // Taps on the bot's buttons, and requests to see what is open or when it is ready. Kept to notice when LINE delivers one twice.
  lineTalkEvents: defineTable({
    botId: v.id("lineBots"), webhookEventId: v.string(), lineChatId: v.string(), timestamp: v.number(),
    // The button's data; without it somebody asked what is open.
    tap: v.optional(v.string()),
    // Somebody asked when it is ready: a Ticket reference, or "" for every open one.
    when: v.optional(v.string()),
    replyToken: v.optional(v.string()), senderDigest: v.optional(v.string()),
    // The LINE user ID, sealed. Erased once the name behind it is known.
    senderCipher: v.optional(v.string()),
    receivedAt: v.number(), doneAt: v.optional(v.number()),
  }).index("by_bot_event", ["botId", "webhookEventId"])
    .index("by_received", ["receivedAt"]),
  // Who tapped. Ticket history names their session, as it does for a Ticket key.
  linePeople: defineTable({
    ...enrollment, digest: v.string(), name: v.optional(v.string()), sessionId: v.optional(v.id("sessionAdmissions")), updatedAt: v.number(),
  }).index("by_chat_person", ["chatId", "joinedAt", "digest"]),
};
