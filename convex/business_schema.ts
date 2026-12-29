import { defineTable } from "convex/server";
import { v } from "convex/values";

/** How somebody told us about a Ticket a colleague wrote down for them. */
export const toldVia = v.union(v.literal("phone"), v.literal("visit"), v.literal("chat"));
const contactVia = v.union(v.literal("app"), v.literal("line"), toldVia);

export const businessTables = {
  // A customer: whoever the work is for. The people who sign in are rows of `customers`, each of exactly one business.
  businesses: defineTable({
    name: v.string(),
    // The name as people compare it, so the same customer is not added twice.
    nameKey: v.string(),
    // The person it was made for, when nobody chose a customer for them. The backfill finds its own work by it.
    madeFor: v.optional(v.id("customers")),
    createdByStaffId: v.optional(v.id("staff")),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_name_key", ["nameKey"]).index("by_made_for", ["madeFor"]),
  // A customer in one Project, for the list staff read. It opens nothing: who may read is asked of the Ticket and the person.
  businessProjects: defineTable({
    projectId: v.id("projects"),
    businessId: v.id("businesses"),
    /** Active Tickets that are not done. */
    open: v.number(),
    /** The last time they told us something, and how. What a LINE chat heard is on the chat. */
    contact: v.optional(v.object({ at: v.number(), via: contactVia })),
  }).index("by_project", ["projectId", "businessId"]).index("by_business", ["businessId"]),
};
