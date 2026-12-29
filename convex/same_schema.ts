import { defineTable } from "convex/server";
import { v } from "convex/values";
import { closingValidator } from "./closing_schema";

/** What goes to every Ticket of one press. */
export const sameWhat = v.union(
  v.object({ kind: v.literal("reply"), body: v.string() }),
  v.object({ kind: v.literal("day"), day: v.number(), reason: v.optional(v.string()) }),
  v.object({ kind: v.literal("fixed"), fixedIn: v.optional(v.string()), closing: v.optional(closingValidator) }),
);

export const sameItem = v.object({
  ticketId: v.id("tickets"),
  state: v.union(v.literal("waiting"), v.literal("sent"), v.literal("refused")),
  why: v.optional(v.string()),
  // As it was when somebody pressed: what changed since is not sent over.
  customer: v.optional(v.string()),
  asks: v.array(v.id("customerAsks")),
  /** A Restricted Ticket gets it only when somebody ticked it. */
  restricted: v.boolean(),
  /** Who pressed Try again. */
  sessionId: v.optional(v.id("sessionAdmissions")),
  againAt: v.optional(v.number()),
});

export const sameTables = {
  // One problem that several Tickets of a Project have. Staff only: see docs/shared-problems.md.
  sharedProblems: defineTable({
    projectId: v.id("projects"), title: v.string(), createdAt: v.number(), updatedAt: v.number(),
    // Kept by domain/same_count.ts, so a list row reads no other Ticket.
    tickets: v.number(), customers: v.number(),
  }).index("by_project", ["projectId", "updatedAt"]).index("by_tickets", ["tickets", "updatedAt"]),
  // One "for all": the same words or day for the ticked Tickets, each through the operation staff use by hand.
  sharedSends: defineTable({
    sharedId: v.id("sharedProblems"), what: sameWhat, requestId: v.string(),
    sessionId: v.id("sessionAdmissions"), staffId: v.optional(v.id("staff")),
    // `waiting` is the time to take it back.
    state: v.union(v.literal("waiting"), v.literal("going"), v.literal("undone")),
    createdAt: v.number(), sendAt: v.number(), items: v.array(sameItem),
  }).index("by_shared", ["sharedId"]).index("by_request", ["sharedId", "requestId"]),
};
