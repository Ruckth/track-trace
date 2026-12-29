import { defineTable } from "convex/server";
import { v } from "convex/values";

export const versionTables = {
  // A release of a Project, named like 26.12.03. See docs/news-and-versions.md.
  projectVersions: defineTable({
    projectId: v.id("projects"), name: v.string(), day: v.number(), note: v.optional(v.string()),
    staffId: v.optional(v.id("staff")), createdAt: v.number(),
    // How many Tickets it lists now. Kept by domain/versions.ts, so a list of versions reads no Ticket.
    fixes: v.optional(v.number()),
  }).index("by_name", ["projectId", "name"]).index("by_day", ["projectId", "day"]),
  // Which version fixed what one close of a Ticket closed. `eventId` is that change in History.
  versionFixes: defineTable({
    versionId: v.id("projectVersions"), ticketId: v.id("tickets"), eventId: v.id("ticketEvents"),
    // Its close holds and its Ticket may be listed: it is in the version's number.
    counted: v.optional(v.boolean()),
  }).index("by_ticket", ["ticketId", "eventId"]).index("by_version", ["versionId", "counted"]),
};
