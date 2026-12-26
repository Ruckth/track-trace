/** A LINE message that waits for staff, and the one line in the inbox that says some wait. See docs/line-bots.md. */
import type { WithoutSystemFields } from "convex/server";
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
