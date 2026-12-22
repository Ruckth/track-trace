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
  // Why staff sent it back; an empty note still marks a sent-back step.
  note: v.optional(v.string()),
});

const ticketId = v.id("tickets");
const partFields = {
  key: v.string(), name: v.string(), kind: v.string(), order: v.number(), steps: v.array(stepValue),
};

export const stepAction = v.union(v.literal("planned"), v.literal("approved"), v.literal("edited"), v.literal("updated"),
  v.literal("checked"), v.literal("sent_back"), v.literal("answered"), v.literal("set"), v.literal("undone"));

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
    counts: v.object({ done: v.number(), in_progress: v.number(), check: v.number(), stuck: v.number(), todo: v.number() }),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_ticket", ["ticketId"]),
  // One row per part, so agents working on different parts rarely touch the same row.
  ticketParts: defineTable({ ticketId, ...partFields })
    .index("by_ticket", ["ticketId", "order"])
    .index("by_ticket_key", ["ticketId", "key"]),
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
