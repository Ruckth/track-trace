import { defineTable } from "convex/server";
import { v } from "convex/values";

/** The browsers that asked for notifications, one row each. Only the person's live sign-in on it gets any. */
export const pushTables = {
  pushDevices: defineTable({
    staffId: v.string(),
    // The address at the browser's push service, and the keys that only this browser can read with.
    endpoint: v.string(), p256dh: v.string(), auth: v.string(),
    admissionId: v.id("sessionAdmissions"),
    label: v.string(),
    language: v.union(v.literal("en"), v.literal("th")),
  }).index("by_staff", ["staffId"]).index("by_endpoint", ["endpoint"]),
};
