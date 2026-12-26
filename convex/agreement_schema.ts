import { defineTable } from "convex/server";
import { v } from "convex/values";

/** See docs/line-bots.md. */
export const agreementTables = {
  // What a chat confirmed it agreed about one issue. The newest row counts; older ones are its history.
  ticketAgreements: defineTable({
    ticketId: v.id("tickets"), chatId: v.id("lineChats"), points: v.array(v.string()),
    // Who tapped "Right", and when. `askedAt`: an older question cannot replace a newer answer.
    personId: v.id("linePeople"), createdAt: v.number(), askedAt: v.number(),
    replacedBy: v.optional(v.id("ticketAgreements")),
    takenBackAt: v.optional(v.number()), takenBackBy: v.optional(v.id("staff")),
  }).index("by_ticket", ["ticketId"]),
};
