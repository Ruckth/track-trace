import { useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { focusIsFree } from "@/lib/focus";
import { localizeError, useI18n } from "@/lib/i18n";
import { useSendMessage } from "@/features/tickets/adapters/conversation";
import { changeAnswer, type AnswerGiven } from "./answers-given";
import { fill, useQuestionCopy } from "./question-copy";
import { MAX_REPLY_LENGTH } from "../../../shared/reply-text";
import { YesNoButtons } from "./turn-row";

/** The answer in place of the buttons. Change brings them back and sends nothing until the other one is chosen. */
export function GivenAnswer({ answer, locked, busy, onAnswer }: {
  answer: AnswerGiven; locked: boolean; busy: boolean; onAnswer: (yes: boolean) => Promise<void>;
}) {
  const copy = useQuestionCopy();
  const [changing, setChanging] = useState(false);
  // Change and the two answers take each other's place, and the focus goes along.
  const [returned, setReturned] = useState(false);
  const back = (from: Element | null) => { setReturned(focusIsFree(from)); setChanging(false); };
  const fixed = !answer.ask;
  if (changing && !locked) return <YesNoButtons fixed={fixed} current={answer.yes} focusCurrent busy={busy} onAnswer={yes => {
    const from = document.activeElement;
    if (yes === answer.yes) back(from);
    else void onAnswer(yes).then(() => back(from));
  }} />;
  const said = fixed ? (answer.yes ? copy.fixedYes : copy.fixedNo) : answer.yes ? copy.yes : copy.no;
  return <span className="flex min-w-0 flex-wrap items-center justify-end gap-x-1 text-control">
    <span role="status" className="font-medium">{fill(copy.youAnswered, { x: said })}</span>
    {locked ? <span className="text-xs text-muted-foreground">{copy.lockedLine}</span>
      : <Button type="button" size="sm" variant="text" data-answer={answer.key} autoFocus={returned} onClick={() => setChanging(true)}>{copy.change}</Button>}
  </span>;
}

/** After "Not yet": one optional line to the team, sent like any other message. */
export function NotFixedNote({ answer }: { answer: AnswerGiven }) {
  const { t } = useI18n();
  const copy = useQuestionCopy();
  const send = useSendMessage();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  // The same words sent again after a lost response are one message.
  const attempt = useRef({ body: "", requestId: "" });

  async function submit(event: FormEvent) {
    event.preventDefault();
    const body = text.trim();
    if (!body || busy) return;
    if (attempt.current.body !== body) attempt.current = { body, requestId: crypto.randomUUID() };
    setBusy(true);
    try {
      await send({ id: answer.ticketId as Id<"tickets">, ...attempt.current });
      changeAnswer(answer.key, { note: body });
    } catch (error) { toast.error(localizeError(error, t)); }
    setBusy(false);
  }

  if (answer.note) return <p role="status" className="px-1 pb-2 text-xs text-muted-foreground [overflow-wrap:anywhere] sm:px-3">{fill(copy.noteSent, { x: answer.note })}</p>;
  return <form className="flex items-center gap-1.5 px-1 pb-2 sm:px-3" onSubmit={event => { void submit(event); }}>
    <Input aria-label={copy.howIsItNow} placeholder={copy.howIsItNow} maxLength={MAX_REPLY_LENGTH} value={text} readOnly={busy} onChange={event => setText(event.target.value)} />
    <Button type="submit" variant="outline" busy={busy} aria-disabled={!text.trim() || undefined}>{copy.send}</Button>
  </form>;
}
