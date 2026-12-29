import { defineTable } from "convex/server";
import { v } from "convex/values";

/** Notes only the team sees. Only convex/domain/ticket_notes.ts reads their words; tests/ticket_notes_boundary.test.ts holds that. */
export const noteTables = {
  ticketNotes: defineTable({
    ticketId: v.id("tickets"), staffId: v.string(), body: v.string(),
    /** Who the words name now, and who was alerted once already. */
    mentions: v.array(v.string()), alerted: v.array(v.string()),
    /** The sign-in that wrote it, so a note from a Ticket key shows the key's name. */
    sessionId: v.optional(v.id("sessionAdmissions")),
    requestId: v.optional(v.string()),
    editedAt: v.optional(v.number()),
    /** What Undo of the last edit puts back. */
    before: v.optional(v.object({ body: v.string(), editedAt: v.optional(v.number()) })),
    /** Deleted, and kept for a moment so that Undo can bring it back. */
    deletedAt: v.optional(v.number()),
  }).index("by_ticket", ["ticketId"]).index("by_request", ["ticketId", "requestId"]),
};
