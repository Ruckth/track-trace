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
    // News. A title, the day it starts and one picture (a `chatPictures` name). See domain/news.ts.
    titleTh: v.optional(v.string()), titleEn: v.optional(v.string()), startsOn: v.optional(v.number()), picture: v.optional(v.string()),
    // It also goes to the customer's app; both lists left out: all customers of the Project.
    // `audience` names single people, as news was saved before customers could be chosen. It is read and no longer written.
    app: v.optional(v.boolean()), audience: v.optional(v.array(v.id("customers"))), audienceBusinesses: v.optional(v.array(v.id("businesses"))),
    // When the app began to show it, and when staff took it out again.
    appAt: v.optional(v.number()), takenBackAt: v.optional(v.number()),
    // Present while the notice, or with `ending` its ending, waits to go out and can be taken back.
    sendAt: v.optional(v.number()), ending: v.optional(v.boolean()), morning: v.optional(v.boolean()), attempt: v.optional(v.number()),
    // When words were last sent. Present while the row holds words.
    wordsAt: v.optional(v.number()),
    // News the app shows keeps its words until then. Absent: they go by `wordsAt`.
    eraseAt: v.optional(v.number()),
    // "It works again" as the app shows it, from the time it was due, whatever LINE took.
    appEnd: v.optional(v.object({ th: v.optional(v.string()), en: v.optional(v.string()), at: v.number() })),
    // When the promise of `nextAt` is looked at next. Absent once it is settled.
    dueAt: v.optional(v.number()),
  }).index("by_project", ["projectId", "createdAt"])
    .index("by_request", ["projectId", "requestId"])
    .index("by_send", ["sendAt"])
    .index("by_erase", ["eraseAt", "wordsAt"])
    .index("by_created", ["createdAt"])
    .index("by_app", ["projectId", "appAt"])
    .index("by_due", ["dueAt"]),
  lineNoticeChats: defineTable({
    noticeId: v.id("lineNotices"), chatId: v.id("lineChats"), joinedAt: v.number(), people: v.number(),
    deliveryId: v.optional(v.id("lineDeliveries")), state: noticeOutcome,
    endDeliveryId: v.optional(v.id("lineDeliveries")), endState: v.optional(noticeOutcome),
  }).index("by_notice", ["noticeId"]),
  // Who has read or closed a piece of news in the app.
  newsSeen: defineTable({ noticeId: v.id("lineNotices"), customerId: v.id("customers"), at: v.number() })
    .index("by_person", ["customerId", "noticeId"]).index("by_notice", ["noticeId"]),
};
