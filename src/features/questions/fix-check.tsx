import { useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import type { Id } from "@convex/_generated/dataModel";
import { currentNotices } from "@/features/tickets/operation-notices";
import { localizeError, useI18n } from "@/lib/i18n";
import { yesNoQuestions } from "../../../shared/customer-asks";
import { errorCode } from "../../../shared/errors";
import type { TicketSummary } from "../../../shared/ticket-contracts";
import { useCustomerAskActions } from "./adapters/customer-asks";
import { useColleagueCopy } from "./colleague-copy";
import { answersGiven, changeAnswer, forgetAnswer, onAnswersGiven, rememberAnswer, type AnswerGiven } from "./answers-given";

/** The one question behind a yes/no ask has a fixed id. */
const YES_NO_ID = yesNoQuestions("")[0].id;

export const useAnswersGiven = () => useSyncExternalStore(onAnswersGiven, answersGiven);

type Issue = Pick<TicketSummary, "_id" | "version" | "status">;

/** After an answer its buttons are gone, so the focus goes to the answer that replaced them. */
function focusAnswer(key: string) {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (document.activeElement && document.activeElement !== document.body) return;
    // The list may show the same answer behind an open issue.
    [...document.querySelectorAll<HTMLElement>(`[data-answer="${CSS.escape(key)}"]`)].reverse()
      .find(node => node.getClientRects().length && !node.closest("[inert], [aria-hidden=true]"))?.focus({ preventScroll: true });
  }));
}

/**
 * The answers given straight from a list: yes/no and "Is it fixed?". The same
 * calls change an answer that was already given, until the team has moved on.
 */
export function useQuickAnswers() {
  const { t } = useI18n();
  const colleagues = useColleagueCopy();
  const actions = useCustomerAskActions();
  // Each line is busy on its own: a second answer does not wait for the first.
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());

  async function run(key: string, act: () => Promise<AnswerGiven>) {
    if (busy.has(key)) return;
    setBusy(keys => new Set([...keys, key]));
    const live = currentNotices();
    try {
      const answer = await act();
      if (live()) rememberAnswer(answer);
    } catch (error) {
      const code = errorCode(error);
      if (answersGiven().some(item => item.key === key) && (code === "ASK_LOCKED" || code === "STATUS_UNDO_UNAVAILABLE")) changeAnswer(key, { locked: true });
      else if (code === "ASK_ANSWERED") {
        // What stands there now is somebody else's.
        forgetAnswer(key);
        if (live()) toast.info(colleagues.answeredFirst);
      } else if (live()) toast.error(localizeError(error, t));
    }
    setBusy(keys => new Set([...keys].filter(item => item !== key)));
    focusAnswer(key);
  }

  return {
    busy: (key: string) => busy.has(key),
    yesNo: (issue: Issue, ask: NonNullable<AnswerGiven["ask"]>, yes: boolean, row?: TicketSummary) => run(ask.id, async () => {
      const { answeredAt, changedAt } = await actions.answer({ id: ask.id as Id<"customerAsks">, answers: [{ questionId: YES_NO_ID, choices: [yes ? "yes" : "no"] }], requestId: crypto.randomUUID(),
        replaces: answersGiven().find(item => item.key === ask.id)?.at ?? null });
      return { key: ask.id, ticketId: issue._id, ask, yes, status: issue.status, version: issue.version, at: changedAt ?? answeredAt, row };
    }),
    fixed: (issue: Issue, yes: boolean, row?: TicketSummary) => run(issue._id, async () => {
      const ticketId = issue._id;
      let { version } = issue;
      if (yes && issue.status !== "done") {
        // "Not yet" had reopened the issue. Taking that back comes first, and asks the question again.
        ({ version } = await actions.undoConfirmFixed({ ticketId, expectedVersion: version }));
        forgetAnswer(ticketId);
      }
      ({ version } = await actions.confirmFixed({ ticketId, fixed: yes, expectedVersion: version }));
      return { key: ticketId, ticketId, yes, status: yes ? "done" : "in_progress", version, row };
    }),
  };
}
