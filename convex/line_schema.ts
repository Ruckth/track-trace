import { defineTable } from "convex/server";
import { v } from "convex/values";
import { lineIntents } from "../shared/line-choice";

export const locale = v.union(v.literal("th"), v.literal("en"));
export const kind = v.union(v.literal("group"), v.literal("room"), v.literal("user"));
export const notify = v.union(v.literal("off"), v.literal("own"), v.literal("all"));
export const botInfo = {
  lineUserId: v.string(), basicId: v.string(), displayName: v.string(), pictureUrl: v.optional(v.string()),
};
export const inbound = {
  webhookEventId: v.string(),
  type: v.union(v.literal("join"), v.literal("leave"), v.literal("follow"), v.literal("unfollow"),
    v.literal("memberJoined"), v.literal("memberLeft")),
  kind, lineChatId: v.string(), timestamp: v.number(),
  payload: v.object({ replyToken: v.optional(v.string()) }),
};
export const lineAiFileType = v.union(v.literal("image"), v.literal("video"), v.literal("file"));
export const lineAiFileRef = v.object({
  messageId: v.string(),
  type: lineAiFileType,
});
export const lineAiIntakeState = v.union(
  v.literal("pending"),
  v.literal("processing"),
  v.literal("draft"),
  v.literal("ignored"),
  v.literal("failed"),
  v.literal("acted"),
);
/** Stretches of a message, from `start` up to `end`. */
export const tagSpans = v.array(v.object({ start: v.number(), end: v.number() }));
export const lineChoiceIntent = v.union(...lineIntents.map(intent => v.literal(intent)));
export const lineAiEventOutcome = v.union(
  v.literal("created"),
  v.literal("file_attached"),
  v.literal("unsent"),
  v.literal("unsend_fenced"),
);

export const lineTables = {
  lineBots: defineTable({
    projectId: v.id("projects"), name: v.string(), locale, ...botInfo,
    webhookSlug: v.string(), secretCipher: v.string(), tokenCipher: v.string(),
    secretHint: v.string(), tokenHint: v.string(),
    state: v.union(v.literal("active"), v.literal("disabled"), v.literal("setup")),
    allowDirectChats: v.boolean(), lastWebhookAt: v.optional(v.number()), signatureFailures: v.number(),
    lastError: v.optional(v.string()), createdAt: v.number(), updatedAt: v.number(),
    endpointLease: v.optional(v.number()),
    pendingSecretCipher: v.optional(v.string()),
    assistantRevision: v.optional(v.number()), webhookActive: v.optional(v.boolean()),
    // Messages LINE counted this month, as it last told us. No limit: the plan has none.
    quota: v.optional(v.object({ limit: v.optional(v.number()), used: v.number(), checkedAt: v.number() })),
  }).index("by_slug", ["webhookSlug"])
    .index("by_project", ["projectId"]).index("by_line_user", ["lineUserId"]),
  lineChats: defineTable({
    botId: v.id("lineBots"), projectId: v.id("projects"), kind, lineChatId: v.string(),
    // LINE's name and picture, kept for a day at most. `lineReadAt`: when they were read, null when nothing
    // is kept, absent on rows from before. `lineAskedAt`: when an opened LINE page last asked again.
    name: v.optional(v.string()), lineReadAt: v.optional(v.union(v.number(), v.null())), lineAskedAt: v.optional(v.number()),
    displayNameOverride: v.optional(v.string()), pictureUrl: v.optional(v.string()), memberCount: v.optional(v.number()),
    state: v.union(v.literal("pending"), v.literal("active"), v.literal("muted"), v.literal("left"), v.literal("rejected")),
    // The customer the chat is of, and the one of its people that what is written there counts as.
    businessId: v.optional(v.id("businesses")), ownerCustomerId: v.optional(v.id("customers")), notify, allowCreate: v.boolean(),
    // Explicit per-chat opt-in for AI Ticket intake; absent/false disables intake.
    assistantEnabled: v.optional(v.boolean()),
    assistantEnabledAt: v.optional(v.number()), assistantRevision: v.optional(v.number()),
    assistantOptIn: v.optional(v.object({ botRevision: v.number(), projectVisibilityVersion: v.number() })),
    approvedAt: v.optional(v.number()), approvedBy: v.optional(v.id("staff")),
    joinedAt: v.number(), leftAt: v.optional(v.number()), lastEventAt: v.number(),
    lastMembershipAt: v.optional(v.number()),
    // The bot answers by itself (docs/line-bots.md), on top of the assistant switch above: since when,
    // the enrollment (`joinedAt`) that has been told so, and the message that tells it.
    itselfAt: v.optional(v.number()), itselfTold: v.optional(v.number()), itselfDelivery: v.optional(v.id("lineDeliveries")),
    // New issues the bot opened on one Bangkok day.
    itselfOpened: v.optional(v.object({ day: v.number(), count: v.number() })),
  }).index("by_bot_chat", ["botId", "lineChatId"]).index("by_line_read", ["lineReadAt"])
    .index("by_business", ["businessId"]).index("by_owner", ["ownerCustomerId"]),
  lineInboundEvents: defineTable({
    botId: v.id("lineBots"), ...inbound,
    state: v.union(v.literal("pending"), v.literal("done"), v.literal("ignored"), v.literal("failed")),
    attempt: v.number(), leaseId: v.optional(v.string()), leaseExpiresAt: v.optional(v.number()),
    error: v.optional(v.string()), createdAt: v.number(), updatedAt: v.number(),
  }).index("by_bot_event", ["botId", "webhookEventId"])
    .index("by_chat_type_timestamp", ["botId", "lineChatId", "type", "timestamp"]),
  lineAiIntakes: defineTable({
    projectId: v.id("projects"),
    botId: v.id("lineBots"),
    chatId: v.id("lineChats"),
    joinedAt: v.number(),
    chatRevision: v.number(), botRevision: v.number(),
    connectionRevision: v.number(), projectVisibilityVersion: v.number(),
    kind,
    webhookEventId: v.string(),
    messageId: v.string(),
    senderDigest: v.string(),
    text: v.string(),
    files: v.array(lineAiFileRef),
    // Files sent with the message past the two that are taken, by LINE's number, so the Ticket can say how many.
    turnedAway: v.optional(v.array(v.string())),
    state: lineAiIntakeState,
    messageTimestamp: v.number(),
    windowEndsAt: v.number(),
    expiresAt: v.number(),
    availableAt: v.number(),
    attempt: v.number(),
    leaseId: v.optional(v.string()),
    leaseExpiresAt: v.optional(v.number()),
    error: v.optional(v.string()),
    unsentAt: v.optional(v.number()),
    // For a chat the bot answers by itself. The reply token and the sealed LINE user ID are erased once
    // the message is settled. `quoted` is the message of the bot it replies to.
    replyToken: v.optional(v.string()), senderCipher: v.optional(v.string()), quoted: v.optional(v.string()),
    // Where `text` tags somebody else. Their names are not sent to an AI.
    tags: v.optional(tagSpans),
    // What the AI chose and what was done, without words.
    outcome: v.optional(v.object({
      intent: v.optional(lineChoiceIntent), ref: v.optional(v.string()), sure: v.optional(v.boolean()),
      did: v.union(v.literal("opened"), v.literal("added"), v.literal("confirmed"), v.literal("answered"), v.literal("skipped"),
        /* Step 3 took the reply: added to its issue, or asked whether to open it again. */ v.literal("kept"), v.literal("asked"),
        /* It waits in the LINE Ticket suggestions. */ v.literal("passed"),
        /* The team was asked for a ready answer. */ v.literal("team"),
        /* Nothing was done or saved, and the words are gone. `why` says what stopped it. */ v.literal("dropped")),
      why: v.optional(v.union(v.literal("expired"), v.literal("chat"), v.literal("connection"), v.literal("off"))),
      // The chat was told that it was passed on.
      told: v.optional(v.boolean()),
    })),
    // When the AI was asked: a Ticket whose status changed since is not confirmed.
    askedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_bot_message", ["botId", "messageId"])
    .index("by_project_state", ["projectId", "state"])
    .index("by_chat_sender_window", ["chatId", "joinedAt", "senderDigest", "messageTimestamp"])
    .index("by_state_available", ["state", "availableAt"])
    .index("by_state_lease", ["state", "leaseExpiresAt"])
    .index("by_expires_at", ["expiresAt"]),
  // Bounded secondary lookup for O(1) file message dedup and pre-approval unsend removal.
  lineAiIntakeFiles: defineTable({
    botId: v.id("lineBots"),
    messageId: v.string(),
    intakeId: v.id("lineAiIntakes"),
    chatId: v.id("lineChats"),
    joinedAt: v.number(),
    expiresAt: v.number(),
  })
    .index("by_bot_message", ["botId", "messageId"])
    .index("by_intake", ["intakeId"])
    .index("by_expires_at", ["expiresAt"]),
  // Short-lived references for reconciling file webhooks with delayed text triggers.
  lineAiRecentFiles: defineTable({
    botId: v.id("lineBots"),
    chatId: v.id("lineChats"),
    joinedAt: v.number(),
    senderDigest: v.string(),
    chatRevision: v.number(), botRevision: v.number(),
    connectionRevision: v.number(), projectVisibilityVersion: v.number(),
    messageId: v.string(),
    webhookEventId: v.string(),
    type: lineAiFileType,
    messageTimestamp: v.number(),
    expiresAt: v.number(),
  })
    .index("by_bot_message", ["botId", "messageId"])
    .index("by_bot_event", ["botId", "webhookEventId"])
    .index("by_scope_expiry", ["botId", "chatId", "joinedAt", "senderDigest", "chatRevision",
      "botRevision", "connectionRevision", "projectVisibilityVersion", "expiresAt"])
    .index("by_expires_at", ["expiresAt"]),
  // Stable per-bot webhookEventId dedup for accepted AI intake/unsend events.
  lineAiEvents: defineTable({
    botId: v.id("lineBots"),
    webhookEventId: v.string(),
    messageId: v.string(),
    outcome: lineAiEventOutcome,
    expiresAt: v.number(),
    createdAt: v.number(),
  })
    .index("by_bot_event", ["botId", "webhookEventId"])
    .index("by_expires_at", ["expiresAt"]),
  // Bounded unsend fences blocking out-of-order delivery and redelivery resurrection.
  lineAiUnsends: defineTable({
    botId: v.id("lineBots"),
    lineChatId: v.string(),
    messageId: v.string(),
    webhookEventId: v.string(),
    unsentAt: v.number(),
    expiresAt: v.number(),
    createdAt: v.number(),
  })
    .index("by_bot_chat_message", ["botId", "lineChatId", "messageId"])
    .index("by_expires_at", ["expiresAt"]),
};
