/** A LINE message that waits for staff, and the one line in the inbox that says some wait. See docs/line-bots.md. */
import type { WithoutSystemFields } from "convex/server";
import type { LineChoice } from "../../shared/line-choice";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { notifyProjectNudge } from "./staff_inbox";

/** How long a suggestion waits when the chat was told that the message was passed on. */
export const TOLD_WAIT_MS = 7 * 24 * 60 * 60_000;

export async function saveSuggestion(ctx: MutationCtx, draft: WithoutSystemFields<Doc<"lineAiDrafts">>) {
  await ctx.db.insert("lineAiDrafts", draft);
  await notifyProjectNudge(ctx, draft.projectId, { kind: "line_waiting" });
}

/** Says how many the chat was told about and ended with nobody acting on them. */
export async function tellUnread(ctx: MutationCtx, ended: Doc<"lineAiDrafts">[]) {
  const counts = new Map<Id<"projects">, number>();
  for (const draft of ended) if (draft.state === "review" && draft.told) counts.set(draft.projectId, (counts.get(draft.projectId) ?? 0) + 1);
  for (const [projectId, count] of counts) await notifyProjectNudge(ctx, projectId, { kind: "line_waiting", ended: count });
}

type Intake = Doc<"lineAiIntakes">;
export const understood = (choice: LineChoice | undefined): Pick<NonNullable<Intake["outcome"]>, "intent" | "ref" | "sure"> =>
  choice ? { intent: choice.intent, ...(choice.ref ? { ref: choice.ref } : {}), sure: choice.sure } : {};

export type Passed = {
  connection: Doc<"lineAiConnections">; choice?: LineChoice; warning?: string;
  /** Read for suggestions only, where the bot does not answer by itself. */
  suggestion?: Doc<"lineAiDrafts">["suggestion"];
};

/**
 * A suggestion for staff from one message, filled in with what the AI understood. The words stay until it is
 * reviewed. `says`: the chat reads now that it was passed on, which the caller then does.
 */
export async function passToStaff(ctx: MutationCtx, row: Intake, { connection, choice, warning, suggestion, says }: Passed & { says: boolean }) {
  const now = Date.now(), other = choice?.other;
  const create = choice?.intent === "report" || other?.intent === "report";
  // A chat that was told waits longer for somebody. One read again keeps the time it has.
  const told = row.outcome?.told ?? says;
  const expiresAt = says && !row.outcome?.told ? now + TOLD_WAIT_MS : row.expiresAt;
  await saveSuggestion(ctx, {
    intakeId: row._id, projectId: row.projectId, state: "review",
    suggestion: suggestion ?? {
      intent: create ? "create" : "clarify", title: choice?.title ?? null, description: null,
      ticketNumber: choice?.ref ?? null, reply: null, evidence: choice?.summary ? [choice.summary] : [],
    },
    warning, ...(told ? { told } : {}),
    ...(choice ? { understood: {
      intent: choice.intent, ...(choice.ref ? { ref: choice.ref } : {}), sure: choice.sure,
      ...(other ? { other: { intent: other.intent, ...(other.ref ? { ref: other.ref } : {}) } } : {}),
    } } : {}),
    connectionRevision: connection.revision, authorizationRevision: connection.authorizationRevision,
    createdAt: now, expiresAt,
  });
  await ctx.db.patch(row._id, {
    state: "draft", replyToken: undefined, senderCipher: undefined, leaseId: undefined, leaseExpiresAt: undefined,
    expiresAt, outcome: { ...understood(choice), did: "passed", ...(told ? { told } : {}) }, updatedAt: now,
  });
  if (expiresAt !== row.expiresAt) {
    // Its files can be withdrawn as long as it waits.
    for (const link of await ctx.db.query("lineAiIntakeFiles").withIndex("by_intake", q => q.eq("intakeId", row._id)).take(2)) {
      await ctx.db.patch(link._id, { expiresAt });
    }
  }
}
