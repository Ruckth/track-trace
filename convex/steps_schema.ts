import { defineTable } from "convex/server";
import { v } from "convex/values";

export const stepState = v.union(v.literal("todo"), v.literal("in_progress"), v.literal("check"),
  v.literal("stuck"), v.literal("done"), v.literal("skip"));

export const stepKind = v.object({
  key: v.string(), name: v.string(), steps: v.array(v.object({ key: v.string(), name: v.string() })),
});

/** `revision` moves on every write, so a decision or Undo never lands on a step that changed. */
export const stepValue = v.object({
  key: v.string(),
  state: stepState,
  revision: v.number(),
  updatedAt: v.number(),
  // What the agent wants staff to look at.
  say: v.optional(v.string()),
  question: v.optional(v.string()),
  choices: v.optional(v.array(v.string())),
  answer: v.optional(v.string()),
  // Absent when staff wrote the answer.
  answerFrom: v.optional(v.literal("customer")),
  // Why staff sent it back; an empty note still marks a sent-back step.
  note: v.optional(v.string()),
  // Staff passed this question on to the customer. What became of it is read from the question itself.
  askId: v.optional(v.id("customerAsks")),
  // How many pages or pieces of code are linked. They load only when the step is opened.
  links: v.optional(v.number()),
});

export const stepLink = v.union(
  v.object({
    kind: v.literal("code"), repo: v.string(), path: v.string(), start: v.number(), from: v.number(), to: v.number(),
    text: v.string(), commit: v.optional(v.string()),
  }),
  // A staff-only page, and the place in it to look at.
  v.object({ kind: v.literal("page"), pageId: v.id("ticketPages"), path: v.string(), spot: v.optional(v.string()) }),
);

const ticketId = v.id("tickets");
const partFields = {
  key: v.string(), name: v.string(), kind: v.string(), order: v.number(), steps: v.array(stepValue),
};

export const stepAction = v.union(v.literal("planned"), v.literal("approved"), v.literal("edited"), v.literal("updated"),
  v.literal("checked"), v.literal("sent_back"), v.literal("asked"), v.literal("answered"), v.literal("set"), v.literal("undone"));

/**
 * Steps of a big Ticket. Customer code never reads these tables; Tickets only
 * carry `hasSteps`, which no projection returns.
 */
export const stepTables = {
  ticketStepPlans: defineTable({
    ticketId,
    kinds: v.array(stepKind),
    // Moves when the plan's shape changes, so staff approve exactly what they saw.
    revision: v.number(),
    approvedAt: v.optional(v.number()),
    approvedByStaffId: v.optional(v.id("staff")),
    // Parts staff removed after approval. The agent re-sending its file does not bring them back.
    removed: v.optional(v.array(v.string())),
    // Questions its stuck steps passed on, so lists tell what waits for staff without reading the parts.
    asks: v.optional(v.array(v.id("customerAsks"))),
    counts: v.object({ done: v.number(), in_progress: v.number(), check: v.number(), stuck: v.number(), todo: v.number() }),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_ticket", ["ticketId"]),
  // One row per part, so agents working on different parts rarely touch the same row.
  ticketParts: defineTable({ ticketId, ...partFields })
    .index("by_ticket", ["ticketId", "order"])
    .index("by_ticket_key", ["ticketId", "key"]),
  // What to look at for one step. It stays with the step until the agent sends something newer.
  ticketStepLinks: defineTable({ ticketId, part: v.string(), step: v.string(), order: v.number(), link: stepLink,
    // Copied from the link: a page nothing links to any more is retired.
    pageId: v.optional(v.id("ticketPages")), createdAt: v.number() })
    .index("by_ticket", ["ticketId", "part", "step"])
    .index("by_page", ["pageId"]),
  // Short-lived addresses, one person each, for pages opened inside the app.
  ticketPageViews: defineTable({ ticketId, pageId: v.id("ticketPages"), staffId: v.optional(v.id("staff")), customerId: v.optional(v.id("customers")), key: v.string(), expiresAt: v.number(),
    // Opened from a ready answer on a page anyone with the link may open. It ends when the page is shared that way no more.
    anyone: v.optional(v.literal(true)) })
    .index("by_key", ["key"])
    .index("by_viewer", ["pageId", "staffId", "expiresAt"])
    .index("by_customer", ["pageId", "customerId", "expiresAt"])
    .index("by_ticket", ["ticketId"]),
  ticketStepEvents: defineTable({
    ticketId,
    action: stepAction,
    agent: v.boolean(),
    actorStaffId: v.optional(v.id("staff")),
    changes: v.array(v.object({ part: v.string(), step: v.optional(v.string()), from: v.optional(stepState), to: v.optional(stepState) })),
    // The first changed part and step by name, kept after a part is removed.
    label: v.optional(v.string()),
    text: v.optional(v.string()),
    requestId: v.optional(v.string()),
    inputDigest: v.optional(v.string()),
    undo: v.optional(v.union(
      v.object({ part: v.string(), step: stepValue, revision: v.number() }),
      v.object({ removed: v.object(partFields) }),
    )),
    undoneAt: v.optional(v.number()),
    createdAt: v.number(),
  }).index("by_ticket", ["ticketId"])
    .index("by_ticket_request", ["ticketId", "requestId"]),
};
