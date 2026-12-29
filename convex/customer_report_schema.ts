import { defineTable } from "convex/server";
import { v } from "convex/values";

const issue = { ticketId: v.id("tickets"), reference: v.string(), title: v.string() };

export const reportLines = v.object({ th: v.array(v.string()), en: v.array(v.string()) });
export const reportFacts = {
  // Saved when the draft is made. They do not change afterwards.
  fixed: v.number(), open: v.number(), usualFixMs: v.optional(v.number()),
  fixedList: v.array(v.object({ ...issue, at: v.number(), line: v.optional(v.string()), version: v.optional(v.string()) })),
  openList: v.array(v.object({ ...issue, plannedFor: v.optional(v.number()) })),
};

export const customerReportTables = {
  // The monthly report of one customer in one Project, which its people read. See docs/line-bots.md.
  customerReports: defineTable({
    projectId: v.id("projects"),
    // From before customers had several people: the one person it was written for.
    businessId: v.optional(v.id("businesses")), customerId: v.optional(v.id("customers")),
    // The start of the month in Bangkok (shared/customer-report.ts).
    month: v.number(),
    ...reportFacts,
    lines: reportLines,
    // Ready: somebody pressed Send and can still take it back. The customer reads only what is sent.
    state: v.union(v.literal("draft"), v.literal("ready"), v.literal("sent"), v.literal("skipped")),
    sendAt: v.optional(v.number()), sentBy: v.optional(v.id("staff")), sentAt: v.optional(v.number()),
    // What one press on Send holds, so that Undo takes back that and no more.
    press: v.optional(v.string()),
    // When the customer's LINE chats are told. Night waits for the morning.
    tellAt: v.optional(v.number()),
    // It lists a Ticket that may no longer be shown, so it was not sent.
    blocked: v.optional(v.boolean()),
    // LINE refused the line about it for good.
    refused: v.optional(v.boolean()),
  }).index("by_customer_month", ["customerId", "projectId", "month"])
    .index("by_business_month", ["businessId", "projectId", "month"])
    .index("by_project_month", ["projectId", "month", "state"])
    .index("by_project_state", ["projectId", "state", "month"])
    .index("by_press", ["press"]),
};
