import { defineTable } from "convex/server";
import { v } from "convex/values";

export const closingValidator = v.object({ problem: v.string(), changed: v.string(), todo: v.optional(v.string()), pictures: v.optional(v.array(v.string())) });

export const closingTables = {
  // What the AI drafted, to tell whether lines went out as it wrote them.
  lineClosingDrafts: defineTable({
    ticketId: v.id("tickets"), problem: v.string(), changed: v.string(), todo: v.string(), createdAt: v.number(),
  }).index("by_ticket", ["ticketId"]),
  // What the customer reads about one close of a Ticket. `eventId` is that change in History.
  ticketClosings: defineTable({
    ticketId: v.id("tickets"), eventId: v.id("ticketEvents"),
    problem: v.string(), changed: v.string(), todo: v.optional(v.string()),
    pictures: v.optional(v.array(v.string())),
    by: v.union(v.literal("staff"), v.literal("agent"), v.literal("ai")),
    sessionId: v.id("sessionAdmissions"), staffId: v.optional(v.id("staff")),
    createdAt: v.number(),
  }).index("by_ticket", ["ticketId", "eventId"]),
};
