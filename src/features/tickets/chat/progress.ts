import type { FunctionReturnType } from "convex/server";
import type { api } from "@convex/_generated/api";

export type ProgressWord = "started" | "fixed" | "notFixed" | "saidFixed";
export type ProgressLine = { id: string; word: ProgressWord; /** Missing when nothing wrote down the moment. */ at?: number };
export type ProgressChange = FunctionReturnType<typeof api.conversations.progress>[number];

/**
 * The few changes a reader of the chat wants to know, oldest first: the team started, the team fixed it, and
 * whether the customer agreed. `since` leaves out what happened before the oldest message on the page.
 */
export function progressLines(changes: ProgressChange[], { since = 0, confirmed = false }: { since?: number; confirmed?: boolean }): ProgressLine[] {
  const lines: ProgressLine[] = [];
  let started = false, fixed = false;
  for (const { id, at, status, by } of [...changes].reverse()) {
    if (status === "done") {
      lines.push({ id, at, word: "fixed" });
      fixed = true;
      continue;
    }
    if (fixed && by === "customer") lines.push({ id, at, word: "notFixed" });
    // Work begins once, and again after it was fixed.
    else if ((!started || fixed) && status !== "new") {
      lines.push({ id, at, word: "started" });
      started = true;
    }
    fixed = false;
  }
  const shown = lines.filter(line => line.at! >= since);
  return confirmed ? [...shown, { id: "confirmed", word: "saidFixed" }] : shown;
}
