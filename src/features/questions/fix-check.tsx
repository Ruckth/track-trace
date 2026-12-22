import { useState } from "react";
import { toast } from "sonner";
import type { Id } from "@convex/_generated/dataModel";
import { currentNotices } from "@/features/tickets/operation-notices";
import { localizeError, useI18n } from "@/lib/i18n";
import { yesNoQuestions } from "../../../shared/customer-asks";
import { useCustomerAskActions } from "./adapters/customer-asks";
import { useQuestionCopy } from "./question-copy";

const UNDO_TIME = 6_000;
/** The one question behind a yes/no ask has a fixed id. */
const YES_NO_ID = yesNoQuestions("")[0].id;

/**
 * The answers given straight from the list: yes/no and "Is it fixed?". Each
 * shows a toast whose Undo puts the question back for six seconds.
 */
export function useQuickAnswers() {
  const { t } = useI18n();
  const copy = useQuestionCopy();
  const actions = useCustomerAskActions();
  // Each line is busy on its own: a second answer does not wait for the first.
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());

  async function run(key: string, message: string, act: () => Promise<() => Promise<unknown>>) {
    if (busy.has(key)) return false;
    setBusy(keys => new Set([...keys, key]));
    const live = currentNotices();
    const fail = (error: unknown) => { if (live()) toast.error(localizeError(error, t)); };
    let done = false;
    try {
      const undo = await act();
      done = true;
      if (live()) toast.success(message, { duration: UNDO_TIME, action: { label: t("undo"), onClick: () => { void undo().catch(fail); } } });
    } catch (error) { fail(error); }
    setBusy(keys => new Set([...keys].filter(item => item !== key)));
    return done;
  }

  return {
    busy: (key: string) => busy.has(key),
    yesNo: (askId: string, yes: boolean) => run(askId, copy.answerSent, async () => {
      const id = askId as Id<"customerAsks">;
      await actions.answer({ id, answers: [{ questionId: YES_NO_ID, choices: [yes ? "yes" : "no"] }], requestId: crypto.randomUUID() });
      return () => actions.retract({ id });
    }),
    fixed: (ticket: { _id: Id<"tickets">; version: number }, fixed: boolean) => run(ticket._id, fixed ? copy.thanksFixed : copy.lookAgain, async () => {
      const { version } = await actions.confirmFixed({ ticketId: ticket._id, fixed, expectedVersion: ticket.version });
      return () => actions.undoConfirmFixed({ ticketId: ticket._id, expectedVersion: version });
    }),
  };
}
