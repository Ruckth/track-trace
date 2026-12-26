import { defineTable } from "convex/server";
import { v } from "convex/values";

/** What became of one message to one group. */
export const noticeOutcome = v.union(v.literal("waiting"), v.literal("sent"), v.literal("failed"), v.literal("limit"), v.literal("unknown"));

/** One piece of news for many groups, and its ending. See docs/line-bots.md. */
export const lineNoticeTables = {
  lineNotices: defineTable({
    projectId: v.id("projects"), kind: v.union(v.literal("problem"), v.literal("planned")),
    // The words are erased long before the row, which keeps only counts.
    textTh: v.optional(v.string()), textEn: v.optional(v.string()),
    endTextTh: v.optional(v.string()), endTextEn: v.optional(v.string()),
    nextAt: v.optional(v.number()), endedAt: v.optional(v.number()),
    staffId: v.id("staff"), createdAt: v.number(), requestId: v.string(),
    // Present while the notice, or with `ending` its ending, waits to go out and can be taken back.
    sendAt: v.optional(v.number()), ending: v.optional(v.boolean()), morning: v.optional(v.boolean()), attempt: v.optional(v.number()),
    // When words were last sent. Present while the row holds words.
    wordsAt: v.optional(v.number()),
    // When the promise of `nextAt` is looked at next. Absent once it is settled.
    dueAt: v.optional(v.number()),
  }).index("by_project", ["projectId", "createdAt"])
    .index("by_request", ["projectId", "requestId"])
    .index("by_send", ["sendAt"])
    .index("by_words", ["wordsAt"])
    .index("by_created", ["createdAt"])
    .index("by_due", ["dueAt"]),
  lineNoticeChats: defineTable({
    noticeId: v.id("lineNotices"), chatId: v.id("lineChats"), joinedAt: v.number(), people: v.number(),
    deliveryId: v.optional(v.id("lineDeliveries")), state: noticeOutcome,
    endDeliveryId: v.optional(v.id("lineDeliveries")), endState: v.optional(noticeOutcome),
  }).index("by_notice", ["noticeId"]),
};
