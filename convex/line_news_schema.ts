import { defineTable } from "convex/server";
import { v } from "convex/values";
import { tagSpans } from "./line_schema";

const enrollment = { chatId: v.id("lineChats"), joinedAt: v.number() };

/** The bot talks in a customer's LINE chat. See docs/line-bots.md. */
export const lineNewsTables = {
  // What a chat has to hear about one of its Tickets. Written with the change itself, so neither exists without the other.
  lineNews: defineTable({
    ...enrollment, projectId: v.id("projects"), ticketId: v.id("tickets"),
    kind: v.union(v.literal("status"), v.literal("planned"), v.literal("reply"), v.literal("ask"), v.literal("reminder"), v.literal("unagreed"), v.literal("accepted")),
    askId: v.optional(v.id("customerAsks")), messageId: v.optional(v.id("ticketMessages")), agreementId: v.optional(v.id("ticketAgreements")),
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
    // A ready answer staff sent: whose question it answers.
    questionId: v.optional(v.id("lineQuestions")),
    // The line that says a monthly report is ready.
    reportId: v.optional(v.id("customerReports")),
    // JSON, erased once the request is settled.
    messages: v.optional(v.string()),
    // It answers something said or tapped in the chat, so it is no news from the team.
    answer: v.optional(v.boolean()),
    // The issues each message is about, when they are not all of `ticketIds`.
    about: v.optional(v.array(v.array(v.id("tickets")))),
    // It answers a spoken request, and counts towards the chat's limit.
    spokenAt: v.optional(v.number()),
    // It tells the chat that the bot now answers by itself. Once LINE takes it, the chat counts as told.
    ownWords: v.optional(v.boolean()),
    // An answer costs nothing while LINE's reply token is fresh.
    replyToken: v.optional(v.string()), replyUntil: v.optional(v.number()),
    retryKey: v.string(),
    state: v.union(v.literal("pending"), v.literal("accepted"), v.literal("rejected"), v.literal("unknown"), v.literal("limited"), v.literal("suppressed")),
    attempt: v.number(), uncertain: v.optional(v.boolean()), leaseId: v.optional(v.string()), leaseExpiresAt: v.optional(v.number()),
    nextAt: v.number(), createdAt: v.number(), updatedAt: v.number(), expiresAt: v.number(),
  }).index("by_state_next", ["state", "nextAt"])
    .index("by_created", ["createdAt"])
    .index("by_spoken", ["chatId", "spokenAt"]),
  // Taps on the bot's buttons, spoken requests, replies and withdrawals. Kept to notice when LINE delivers one twice.
  lineTalkEvents: defineTable({
    botId: v.id("lineBots"), webhookEventId: v.string(), lineChatId: v.string(), timestamp: v.number(),
    // The button's data; without it and what follows somebody asked what is open.
    tap: v.optional(v.string()),
    week: v.optional(v.union(v.literal("this"), v.literal("last"))),
    // Somebody asked what happened: an issue reference, or "" for the one they replied to.
    story: v.optional(v.string()),
    // The message replied to. `words` are erased once they are acted on; `messageId` is theirs.
    quoted: v.optional(v.string()), words: v.optional(v.string()), messageId: v.optional(v.string()),
    // Where `words` tag somebody else.
    tags: v.optional(tagSpans),
    // This message was withdrawn.
    unsent: v.optional(v.string()),
    // Somebody asked when it is ready: a Ticket reference, or "" for every open one.
    when: v.optional(v.string()),
    replyToken: v.optional(v.string()), senderDigest: v.optional(v.string()),
    // The same person in any chat of this bot.
    personDigest: v.optional(v.string()),
    // The LINE user ID, sealed. Erased once the name behind it is known.
    senderCipher: v.optional(v.string()),
    receivedAt: v.number(), doneAt: v.optional(v.number()),
  }).index("by_bot_event", ["botId", "webhookEventId"])
    .index("by_bot_unsent", ["botId", "lineChatId", "unsent"])
    .index("by_received", ["receivedAt"]),
  // Who wrote or tapped. Ticket history names their session, as it does for a Ticket key.
  linePeople: defineTable({
    ...enrollment, digest: v.string(), name: v.optional(v.string()), sessionId: v.optional(v.id("sessionAdmissions")), updatedAt: v.number(),
    // The same person in any chat of this bot, and when they last wrote here. Rows from before have neither.
    botDigest: v.optional(v.string()), wroteAt: v.optional(v.number()),
    // One of our team who tapped a button was told that it is the customer's.
    toldAt: v.optional(v.number()),
  }).index("by_chat_person", ["chatId", "joinedAt", "digest"])
    .index("by_chat_wrote", ["chatId", "joinedAt", "wroteAt"]),
  // Who of a bot's people is our own team, set by staff. Kept when taken back, with who did that and when.
  lineTeam: defineTable({
    botId: v.id("lineBots"), digest: v.string(), team: v.boolean(), changedBy: v.id("staff"), changedAt: v.number(),
  }).index("by_bot_person", ["botId", "digest"]),
};
