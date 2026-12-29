import { Component, useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { MessageCircle, Send, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogFooter } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { useCopy, useI18n } from "@/lib/i18n";
import { useStaffCopy } from "@/lib/staff-copy";
import { useStepCopy } from "@/lib/step-copy";
import { useDraftClosing, useDraftOffered, useTicketLineChat } from "./adapters/line";
import { closeDraftCopy } from "./close-draft-copy";
import { VersionPick } from "@/features/news/version-pick";
import { ClosePhotos } from "./close-photos";
import { CLOSING_LIMIT, type Closing } from "../../../shared/ticket-closing";
import type { ClosingDraft, CloseRequest } from "./use-close-sheet";

type Line = "problem" | "changed" | "todo";
const LINES: Line[] = ["problem", "changed", "todo"];

/** A backend one release behind has no photos to offer, and closing still works. */
class Quiet extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? null : this.props.children; }
}

/** A pasted line break would be refused; here it is only a space. */
const oneLine = (value: string) => value.replace(/[\r\n\u2028\u2029]+/g, " ");

function Who({ children }: { children: ReactNode }) {
  return <p className="flex min-w-0 items-start gap-1.5 text-xs text-muted-foreground">
    <MessageCircle aria-hidden className="mt-px size-3.5 shrink-0" />
    <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
  </p>;
}

/** Who reads the lines. In a group everybody does, so no price belongs in them. */
function Readers({ ticketId, hasCustomer }: { ticketId: CloseRequest["ticketId"]; hasCustomer: boolean }) {
  const copy = useStaffCopy(), line = useTicketLineChat(ticketId);
  if (line === undefined) return null;
  if (line) return <Who>{(hasCustomer ? copy.closeToBoth : copy.closeToLine)(line.chat)}{!line.person && copy.closeToGroup}</Who>;
  return hasCustomer ? <Who>{copy.closeToApp}</Who> : null;
}

/** A question that failed is said, not hidden: a group may still read along. */
class OrSay extends Component<{ words: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <Who>{this.props.words}</Who> : this.props.children; }
}

/** Asks the AI for the lines that are still empty. Nothing is asked until it is pressed, and nothing is sent by it. */
function Draft({ ticketId, full, onLines }: { ticketId: CloseRequest["ticketId"]; full: boolean; onLines: (lines: Record<Line, string>) => boolean }) {
  const offered = useDraftOffered(ticketId), draft = useDraftClosing(), copy = useCopy(closeDraftCopy);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string>();
  if (!offered) return null;
  async function ask() {
    setBusy(true);
    setSaid(undefined);
    const answer = await draft({ ticketId }).catch(() => ({ state: "failed" as const }));
    setBusy(false);
    if (answer.state !== "drafted") setSaid(copy[answer.state]);
    else if (!onLines(answer.lines)) setSaid(copy.nothing);
  }
  return <div className="flex flex-wrap items-center gap-2">
    <Button type="button" size="sm" variant="outline" busy={busy} disabled={full} onClick={() => void ask()}><Sparkles aria-hidden />{copy.draft}</Button>
    <p role="status" className="text-xs text-muted-foreground">{said}</p>
  </div>;
}

/** The one question before a Ticket that somebody outside sees is resolved: what was fixed, and what is still open. */
export function CloseSheet({ open, request, initial, onDraft, onAnswer, onCancel }: {
  open: boolean; request: CloseRequest; initial: ClosingDraft;
  onDraft: (draft: ClosingDraft) => void;
  /** `lines` left out: resolve and send nothing extra. A picked version goes either way. */
  onAnswer: (lines?: Closing, fixedIn?: string) => void;
  onCancel: () => void;
}) {
  const copy = useStaffCopy(), stepCopy = useStepCopy(), draftCopy = useCopy(closeDraftCopy);
  const { t } = useI18n();
  const { ticketId, reference, unanswered, left, hasCustomer, versionOnly, many } = request;
  const [draft, setDraft] = useState(initial);
  // What is in the fields when an answer arrives, which can be later than the last render.
  const latest = useRef(initial), shown = useRef(false);
  useEffect(() => {
    shown.current = open;
    return () => { shown.current = false; };
  }, [open]);
  const problem = useRef<HTMLInputElement>(null), changed = useRef<HTMLInputElement>(null), todo = useRef<HTMLInputElement>(null);
  const only = useRef<HTMLButtonElement>(null);
  // A keyboard that opens by itself would cover "Close only".
  const [touch] = useState(() => window.matchMedia("(pointer: coarse)").matches);
  const ready = Boolean(draft.problem.trim() && draft.changed.trim());

  function change(part: Partial<ClosingDraft>) {
    const next = latest.current = { ...latest.current, ...part };
    setDraft(next);
    onDraft(next);
  }
  /** Only empty lines are filled, so no word of staff's is replaced. False: there was nothing to put anywhere. */
  function fill(lines: Record<Line, string>) {
    if (!shown.current) return true;
    const empty = LINES.filter(key => lines[key] && !latest.current[key].trim());
    if (empty.length) change(Object.fromEntries(empty.map(key => [key, lines[key]])));
    return empty.length > 0;
  }
  const type = (key: Line, value: string) => change({ [key]: oneLine(value) });
  /** Enter walks down the fields and sends from the last one. */
  function enter(event: KeyboardEvent, next?: RefObject<HTMLInputElement | null>) {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    const missing = !draft.problem.trim() ? problem : !draft.changed.trim() ? changed : undefined;
    if (!next && !missing) return;
    event.preventDefault();
    (next ?? missing)!.current?.focus();
  }
  const field = (key: Line, ref: RefObject<HTMLInputElement | null>, next?: RefObject<HTMLInputElement | null>) =>
    <Input ref={ref} value={draft[key]} maxLength={CLOSING_LIMIT} autoComplete="off" enterKeyHint={next ? "next" : "send"} className="max-sm:scroll-mb-16"
      onChange={event => type(key, event.target.value)} onKeyDown={event => enter(event, next)} />;

  const warnings = (unanswered > 0 || left > 0) && <Notice tone="warning">
    {unanswered > 0 && <><p className="font-semibold">{copy.unansweredTitle(unanswered)}</p><p>{copy.unansweredBody(reference)}</p></>}
    {left > 0 && <p className="font-semibold">{stepCopy.leftTitle(left)}</p>}
  </Notice>;
  const version = <Quiet><VersionPick ticketId={ticketId} picked={draft.fixedIn} onPick={fixedIn => change({ fixedIn })} /></Quiet>;

  // Nothing is written for anybody: which version, if any, and Enter resolves.
  if (versionOnly) return <Dialog open={open} onOpenChange={next => { if (!next) onCancel(); }} title={copy.closeTitle(reference)} size="sm"
    initialFocus={() => only.current}>
    <div className="space-y-2.5">
      {warnings}
      {version}
      <DialogFooter><Button ref={only} type="button" onClick={() => onAnswer(undefined, draft.fixedIn)}>{warnings ? stepCopy.leftConfirm : t("queueResolve")}</Button></DialogFooter>
    </div>
  </Dialog>;

  return <Dialog open={open} onOpenChange={next => { if (!next) onCancel(); }} title={copy.closeTitle(reference)} size="sm" mobileWorkspace
    initialFocus={() => (touch ? only : problem).current}>
    <form className="space-y-2.5" onSubmit={event => {
      event.preventDefault();
      if (ready) onAnswer({ problem: draft.problem, changed: draft.changed, ...(draft.todo.trim() ? { todo: draft.todo } : {}), ...(draft.pictures?.length ? { pictures: draft.pictures } : {}) }, draft.fixedIn);
    }}>
      {warnings}
      {/* Above the fields: who reads decides what to write. */}
      {many ? <Who>{many.readers ?? draftCopy.toMany}</Who> : <>
        <OrSay words={copy.closeUnknown}><Readers ticketId={ticketId} hasCustomer={hasCustomer} /></OrSay>
        <Quiet><Draft ticketId={ticketId} full={LINES.every(key => draft[key].trim())} onLines={fill} /></Quiet>
      </>}
      <Field label={copy.closingProblem}>{field("problem", problem, changed)}</Field>
      <Field label={copy.closingChanged}>{field("changed", changed, todo)}</Field>
      <Field label={copy.closingTodo} hint={copy.closingOptional}>{field("todo", todo)}</Field>
      {/* A picture and a drafted line belong to one Ticket. */}
      {!many && <Quiet><ClosePhotos ticketId={ticketId} picked={draft.pictures ?? []} onPick={pictures => change({ pictures })} /></Quiet>}
      {version}
      {/* On a phone the keyboard takes half the screen, and both ways out stay above it. */}
      <DialogFooter className="max-sm:sticky max-sm:-bottom-2 max-sm:border-t max-sm:bg-background max-sm:pb-3.5 max-sm:pt-2">
        <Button ref={only} type="button" variant="outline" onClick={() => onAnswer(undefined, draft.fixedIn)}>{copy.closeOnly}</Button>
        <Button type="submit" disabled={!ready}><Send aria-hidden />{copy.closeSend}</Button>
      </DialogFooter>
    </form>
  </Dialog>;
}
