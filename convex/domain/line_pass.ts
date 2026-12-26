/** A message the bot does not act on by itself becomes a suggestion for staff. See docs/line-bots.md. */
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { LineChoice } from "../../shared/line-choice";

type Draft = {
  connection: Doc<"lineAiConnections">; warning?: string;
  choice?: Pick<LineChoice, "intent" | "ref" | "sure" | "title" | "summary">;
};

export const understood = (choice: Draft["choice"]) =>
  choice ? { intent: choice.intent, ...(choice.ref ? { ref: choice.ref } : {}), sure: choice.sure } : {};

/** A suggestion, filled in with what the AI understood. The words stay until it is reviewed. */
export async function draftForStaff(ctx: MutationCtx, row: Doc<"lineAiIntakes">, { connection, choice, warning }: Draft) {
  const now = Date.now(), create = choice?.intent === "report";
  await ctx.db.insert("lineAiDrafts", {
    intakeId: row._id, projectId: row.projectId, state: "review",
    suggestion: {
      intent: create ? "create" : "clarify", title: choice?.title ?? null, description: null,
      ticketNumber: choice?.ref ?? null, reply: null, evidence: choice?.summary ? [choice.summary] : [],
    },
    warning, ...(choice ? { understood: { intent: choice.intent, ...(choice.ref ? { ref: choice.ref } : {}) } } : {}),
    connectionRevision: connection.revision, authorizationRevision: connection.authorizationRevision,
    createdAt: now, expiresAt: row.expiresAt,
  });
  await ctx.db.patch(row._id, {
    state: "draft", replyToken: undefined, senderCipher: undefined, leaseId: undefined, leaseExpiresAt: undefined,
    outcome: { ...understood(choice), did: "passed" }, updatedAt: now,
  });
}
