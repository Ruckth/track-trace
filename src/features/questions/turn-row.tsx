import { ChevronRight, CircleCheck, ListChecks, MessageCircle, MessageCircleQuestion, ThumbsDown, ThumbsUp, Check, X } from "lucide-react";
import type { ReactNode } from "react";
import { stretchedTarget } from "@/components/ticket-row";
import { Button } from "@/components/ui/button";
import type { Id } from "@convex/_generated/dataModel";
import { cn } from "@/lib/utils";
import { fill, useQuestionCopy } from "./question-copy";
import { ExamplePreview } from "./question-view";

export type TurnKind = "questions" | "yesno" | "reply" | "fixed";
const icons = { questions: ListChecks, yesno: MessageCircleQuestion, reply: MessageCircle, fixed: CircleCheck };

/** The picture before the words: the code it is about, or what kind of thing is asked. */
function Art({ kind, example }: { kind: TurnKind; example?: { kind: "text" | "code"; text: string } }) {
  const Icon = icons[kind];
  return <span aria-hidden className="shrink-0">
    {/* Words are too small to read here; only code keeps its shape. */}
    {example?.kind === "code" && kind !== "fixed"
      ? <ExamplePreview thumbnail kind={example.kind} text={example.text} className="size-10 rounded-lg border p-0.5" />
      : <span className={cn("grid size-10 place-items-center", kind === "fixed" ? "text-tone-emerald" : "text-primary")}><Icon className="size-6" /></span>}
  </span>;
}

/**
 * One thing the customer can do, as a line in a list: tapping it does the next
 * thing, and two buttons answer without leaving.
 */
export function TurnRow({ ticketId, kind, example, questionCount, title, note, meta, label, onOpen, buttons, selected = false }: {
  ticketId: Id<"tickets">; kind: TurnKind; example?: { kind: "text" | "code"; text: string };
  /** For a set of questions. */
  questionCount?: number;
  title: string;
  /** Words under the title that need the row's whole width, also beside buttons. */
  note?: ReactNode;
  meta: ReactNode; label: string; onOpen: () => void;
  buttons?: ReactNode; selected?: boolean;
}) {
  const copy = useQuestionCopy();
  return <div data-turn-row data-ticket-row={ticketId}
    className={cn("relative flex min-w-0 items-center gap-3 px-1 py-2 transition-colors [overflow-wrap:anywhere] hover:bg-muted sm:px-2",
      selected && "shadow-[inset_3px_0_0_hsl(var(--primary))] forced-colors:outline forced-colors:outline-2 forced-colors:-outline-offset-2 forced-colors:outline-[Highlight]")}>
    <Art kind={kind} example={example} />
    {/* On larger screens the answer stands beside the question instead of below it. */}
    <div className="min-w-0 flex-1 sm:grid sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-x-3">
      <button type="button" data-ticket-id={ticketId} aria-label={label} aria-current={selected ? "true" : undefined}
        className={cn("-my-0.5 block min-h-6 w-full", stretchedTarget)} onClick={onOpen}>
        <span className="line-clamp-2 text-sm font-semibold leading-5">{title}</span>
      </button>
      {note}
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 sm:contents">
        <div className="flex min-w-20 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground sm:col-start-1">
          {kind === "questions" && questionCount !== undefined && <span className="font-semibold text-foreground">{questionCount === 1 ? copy.oneQuestion : fill(copy.manyQuestions, { n: questionCount })}</span>}
          {meta}
        </div>
        {buttons && <div role="group" aria-label={kind === "fixed" ? `${title}, ${copy.isItFixed}` : title} className="relative z-[1] ms-auto flex shrink-0 gap-1.5 pt-1 sm:col-start-2 sm:row-span-3 sm:row-start-1 sm:pt-0">{buttons}</div>}
      </div>
    </div>
    {!buttons && <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
  </div>;
}

/** Yes or No for a question; thumbs for "Is it fixed?". Neither stands out: the team wants the true answer. */
export function YesNoButtons({ fixed = false, current, focusCurrent = false, busy, onAnswer }: {
  fixed?: boolean;
  /** The answer already given, while it is being changed. */
  current?: boolean;
  /** They took the place of the button that was pressed. */
  focusCurrent?: boolean;
  busy: boolean; onAnswer: (yes: boolean) => void;
}) {
  const copy = useQuestionCopy();
  const Yes = fixed ? ThumbsUp : Check;
  const No = fixed ? ThumbsDown : X;
  const pill = "aria-pressed:font-semibold aria-pressed:ring-2 aria-pressed:ring-primary";
  const pressed = (yes: boolean) => current === undefined ? undefined : current === yes;
  return <>
    <Button type="button" variant="outline" className={pill} busy={busy} aria-pressed={pressed(true)} autoFocus={focusCurrent && current === true}
      onClick={() => onAnswer(true)}><Yes aria-hidden className={cn(fixed ? "text-tone-emerald" : "text-primary")} />{fixed ? copy.fixedYes : copy.yes}</Button>
    <Button type="button" variant="outline" className={pill} busy={busy} aria-pressed={pressed(false)} autoFocus={focusCurrent && current === false}
      onClick={() => onAnswer(false)}><No aria-hidden className={cn(fixed ? "text-tone-red" : "text-primary")} />{fixed ? copy.fixedNo : copy.no}</Button>
  </>;
}
