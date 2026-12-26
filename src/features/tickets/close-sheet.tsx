import { useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { MessageCircle, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogFooter } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { useStaffCopy } from "@/lib/staff-copy";
import { useStepCopy } from "@/lib/step-copy";
import { useTicketLineChat } from "./adapters/line";
import { CLOSING_LIMIT, type Closing } from "../../../shared/ticket-closing";
import type { ClosingDraft, CloseRequest } from "./use-close-sheet";

/** A pasted line break would be refused; here it is only a space. */
const oneLine = (value: string) => value.replace(/[\r\n\u2028\u2029]+/g, " ");

/** The one question before a Ticket that somebody outside sees is resolved: what was fixed, and what is still open. */
export function CloseSheet({ open, request, initial, onDraft, onAnswer, onCancel }: {
  open: boolean; request: CloseRequest; initial: ClosingDraft;
  onDraft: (draft: ClosingDraft) => void;
  /** `lines` left out: resolve and send nothing extra. */
  onAnswer: (lines?: Closing) => void;
  onCancel: () => void;
}) {
  const copy = useStaffCopy(), stepCopy = useStepCopy();
  const { ticketId, reference, unanswered, left, hasCustomer } = request;
  const line = useTicketLineChat(ticketId);
  const [draft, setDraft] = useState(initial);
  const problem = useRef<HTMLInputElement>(null), changed = useRef<HTMLInputElement>(null), todo = useRef<HTMLInputElement>(null);
  const only = useRef<HTMLButtonElement>(null);
  // A keyboard that opens by itself would cover "Close only".
  const [touch] = useState(() => window.matchMedia("(pointer: coarse)").matches);
  const ready = Boolean(draft.problem.trim() && draft.changed.trim());

  function type(key: keyof ClosingDraft, value: string) {
    const next = { ...draft, [key]: oneLine(value) };
    setDraft(next);
    onDraft(next);
  }
  /** Enter walks down the fields and sends from the last one. */
  function enter(event: KeyboardEvent, next?: RefObject<HTMLInputElement | null>) {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    const missing = !draft.problem.trim() ? problem : !draft.changed.trim() ? changed : undefined;
    if (!next && !missing) return;
    event.preventDefault();
    (next ?? missing)!.current?.focus();
  }
  const field = (key: keyof ClosingDraft, ref: RefObject<HTMLInputElement | null>, next?: RefObject<HTMLInputElement | null>) =>
    <Input ref={ref} value={draft[key]} maxLength={CLOSING_LIMIT} autoComplete="off" enterKeyHint={next ? "next" : "send"}
      onChange={event => type(key, event.target.value)} onKeyDown={event => enter(event, next)} />;

  return <Dialog open={open} onOpenChange={next => { if (!next) onCancel(); }} title={copy.closeTitle(reference)} size="sm"
    initialFocus={() => (touch ? only : problem).current}>
    <form className="space-y-2.5" onSubmit={event => {
      event.preventDefault();
      if (ready) onAnswer({ problem: draft.problem, changed: draft.changed, ...(draft.todo.trim() ? { todo: draft.todo } : {}) });
    }}>
      {(unanswered > 0 || left > 0) && <Notice tone="warning">
        {unanswered > 0 && <p>{copy.unansweredTitle(unanswered)} · {copy.unansweredBody(reference)}</p>}
        {left > 0 && <p>{stepCopy.leftTitle(left)}</p>}
      </Notice>}
      <Field label={copy.closingProblem}>{field("problem", problem, changed)}</Field>
      <Field label={copy.closingChanged}>{field("changed", changed, todo)}</Field>
      <Field label={copy.closingTodo} hint={copy.closingOptional}>{field("todo", todo)}</Field>
      {(line || hasCustomer) && <p className="flex min-w-0 items-start gap-1.5 text-xs text-muted-foreground">
        <MessageCircle aria-hidden className="mt-px size-3.5 shrink-0" />
        <span className="min-w-0 [overflow-wrap:anywhere]">{line ? copy.closeToLine(line.chat) : copy.closeToApp}</span>
      </p>}
      <DialogFooter>
        <Button ref={only} type="button" variant="outline" onClick={() => onAnswer()}>{copy.closeOnly}</Button>
        <Button type="submit" disabled={!ready}><Send aria-hidden />{copy.closeSend}</Button>
      </DialogFooter>
    </form>
  </Dialog>;
}
