// Not compiled: on a form this small, the memo code costs more to download than it saves.
"use no memo";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { localizeError, useI18n } from "@/lib/i18n";
import type { AskAnswer } from "../../../shared/customer-asks";
import { errorCode } from "../../../shared/errors";
import { useCustomerAskActions, type useAsk } from "./adapters/customer-asks";
import { clearAnswerDraft, loadAnswerDraft, saveAnswerDraft, type AnswerDraft } from "./answer-drafts";
import { answersById, sameAnswers, type Answers } from "./answer-logic";
import { forgetAnswer } from "./answers-given";
import { useColleagueCopy } from "./colleague-copy";

export type Ask = NonNullable<ReturnType<typeof useAsk>>;

/** When the answer that stands was given or last changed. */
const lastGiven = ({ answeredAt, changedAt }: { answeredAt?: number; changedAt?: number }) => changedAt ?? answeredAt ?? null;

/** What this person is answering to one ask: kept on the device until it is sent. */
export function useAnswer(customerId: string, askId: string, ask: Ask) {
  const { t } = useI18n();
  const colleagues = useColleagueCopy();
  const actions = useCustomerAskActions();
  const questions = ask.questions ?? [];
  const [stored] = useState(() => loadAnswerDraft(customerId, askId));
  const [editing, setEditing] = useState(() => stored?.editing === true);
  const [answers, setAnswers] = useState<Answers>(() => stored?.answers ?? answersById(ask.answers));
  const [at, setAt] = useState(() => stored?.index ?? 0);
  const [saved, setSaved] = useState(stored !== undefined);
  // Of whose answer this form knows. Another one since is a colleague's, and stays until it was read.
  const given = lastGiven(ask);
  const [replaces, setReplaces] = useState(() => stored?.replaces !== undefined ? stored.replaces : stored && !stored.editing ? null : given);
  const [unsent, setUnsent] = useState(stored !== undefined);
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const request = useRef<{ content: string; id: string }>(undefined);
  /** The answer that stands, shown in the form while `answers` keeps this person's own unsent words. */
  const [standing, setStanding] = useState<Answers>();
  // Read by the delayed move, whose render does not know the choice that started it. Empty while `standing` is shown.
  const latest = useRef<Answers | undefined>(answers);

  const index = Math.min(at, Math.max(questions.length - 1, 0));
  // About a price that is a colleague's to decide about, they read the questions and send nothing.
  const form = !ask.ownOnly && (ask.state === "open" || (editing && !ask.locked && ask.state === "answered"));
  const shown = form && standing ? standing : answers;

  const draftOf = (next: Answers, position: number, changing: boolean, instead: number | null): AnswerDraft =>
    ({ answers: next, index: position, replaces: instead, ...(changing ? { editing: true } : {}) });
  function keep(next: Answers, position: number, changing = editing, instead = replaces) {
    setStanding(undefined);
    latest.current = next;
    setAnswers(next);
    setUnsent(true);
    setSaved(saveAnswerDraft(customerId, askId, draftOf(next, position, changing, instead)));
  }

  function write(answer: AskAnswer) {
    setFailure("");
    keep({ ...shown, [answer.questionId]: answer }, index);
  }

  function moveTo(position: number) {
    setAt(position);
    if (latest.current && Object.keys(latest.current).length) saveAnswerDraft(customerId, askId, draftOf(latest.current, position, editing, replaces));
  }

  /** Whether the answers arrived. */
  async function deliver(list: AskAnswer[]) {
    const content = JSON.stringify(list);
    // A retry of the same answers replays instead of counting as a change.
    if (request.current?.content !== content) request.current = { content, id: crypto.randomUUID() };
    setBusy(true);
    setFailure("");
    let sent = false;
    try {
      const done = await actions.answer({ id: ask.id, answers: list, requestId: request.current.id, replaces });
      setReplaces(lastGiven(done));
      setUnsent(false);
      clearAnswerDraft(customerId, askId);
      forgetAnswer(ask.id);
      setSaved(false);
      setEditing(false);
      sent = true;
    } catch (err) {
      // Withdrawn or locked: the live ask already shows it; say why nothing was sent.
      const code = errorCode(err);
      if (code === "ASK_WITHDRAWN" || code === "ASK_LOCKED") toast.info(localizeError(err, t));
      // The colleague's answer comes up by itself, with these ones under it.
      else if (code === "ASK_ANSWERED") {
        setEditing(false);
        setFailure(colleagues.answeredFirst);
      } else setFailure(code === "PRICE_OWN_PERSON" ? colleagues.price(ask.priceBy ?? "") : localizeError(err, t));
    }
    setBusy(false);
    return sent;
  }

  /** Begins with the answer that stands, or with what this person wrote before somebody else answered. */
  function startChange(from: Answers) {
    setEditing(true);
    setFailure("");
    setReplaces(given);
    setAt(0);
    // Their own unsent words stay kept until they edit what stands here instead.
    if (unsent && !sameAnswers(questions, answers, from)) {
      latest.current = undefined;
      setStanding(from);
    } else keep(from, 0, true, given);
    requestAnimationFrame(() => headingRef.current?.focus({ preventScroll: true }));
  }

  return { questions, answers: shown, index, form, saved, unsent, failure, setFailure, busy, headingRef, keep, write, moveTo, deliver, startChange };
}
