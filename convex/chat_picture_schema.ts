import { defineTable } from "convex/server";
import { v } from "convex/values";

export const chatPictureTables = {
  // The copies anyone with the address can open, for LINE groups. See docs/line-bots.md.
  chatPictures: defineTable({
    // 128 random bits; R2 keeps the copy as `chat/{name}`.
    name: v.string(),
    // A Ticket's picture, or else the picture of one piece of news.
    ticketId: v.optional(v.id("tickets")),
    noticeId: v.optional(v.id("lineNotices")),
    // Where it was taken from: one of a page's pictures, or a photo on the Ticket.
    pageId: v.optional(v.id("ticketPages")), mediaKey: v.optional(v.string()),
    order: v.number(),
    // "writing" until storage confirms it. "gone": closed, and waiting to be removed.
    state: v.union(v.literal("writing"), v.literal("ready"), v.literal("gone")),
    width: v.number(), height: v.number(),
    // About 2 KB, for the screens that show what the group will get.
    thumb: v.optional(v.string()),
    // Removed after this unless something comes to use it.
    expiresAt: v.optional(v.number()),
    createdAt: v.number(),
  }).index("by_name", ["name"])
    .index("by_ticket", ["ticketId", "state"])
    .index("by_page", ["pageId", "state"])
    .index("by_expires", ["expiresAt"]),
};
