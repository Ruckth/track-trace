import { defineTable } from "convex/server";
import { v } from "convex/values";
import { lineAiFileRef } from "./line_schema";

const enrollment = { chatId: v.id("lineChats"), joinedAt: v.number() };

/** What goes with an issue the bot opened or added to. See docs/line-bots.md. */
export const lineNewIssueTables = {
  // Photos and videos on their way from LINE to the Ticket. A row goes once every file is on it or given up.
  lineFileCopies: defineTable({
    ...enrollment, projectId: v.id("projects"), botId: v.id("lineBots"), ticketId: v.id("tickets"),
    // The message they were sent with. Withdrawn, none of them goes.
    textMessageId: v.string(), files: v.array(lineAiFileRef),
    sessionId: v.id("sessionAdmissions"), customerId: v.id("customers"),
    // Sent by a person marked as Team, with these words of the team's. The files go on them.
    teamMessageId: v.optional(v.id("ticketMessages")),
    // The chat has been told that a file was left out.
    told: v.boolean(), createdAt: v.number(),
  }).index("by_ticket", ["ticketId"]),
  // "Can you still work?" One for each issue it was asked about.
  lineWorkAsks: defineTable({
    ...enrollment, ticketId: v.id("tickets"), askedAt: v.number(),
    // A "Yes" leaves the question open, so that somebody can still say "No". A "No" ends it.
    yesAt: v.optional(v.number()), answeredAt: v.optional(v.number()),
  }).index("by_ticket", ["ticketId"]),
  lineWorkQuestions: defineTable({
    projectId: v.id("projects"), off: v.boolean(), en: v.optional(v.string()), th: v.optional(v.string()),
    updatedAt: v.number(), updatedBy: v.optional(v.id("staff")),
  }).index("by_project", ["projectId"]),
};
