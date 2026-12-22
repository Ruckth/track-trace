import { ChevronRight, CircleCheck, ListChecks, MessageCircle, MessageCircleQuestion, ThumbsDown, ThumbsUp, Check, X } from "lucide-react";
import type { ReactNode } from "react";
import { stretchedTarget } from "@/components/ticket-row";
import { Button } from "@/components/ui/button";
import type { Id } from "@convex/_generated/dataModel";
import { cn } from "@/lib/utils";
import { useQuestionCopy } from "./question-copy";
import { ExamplePreview } from "./question-view";

export type TurnKind = "questions" | "yesno" | "reply" | "fixed";
const icons = { questions: ListChecks, yesno: MessageCircleQuestion, reply: MessageCircle, fixed: CircleCheck };

/** The picture before the words: the first example, or what kind of thing is asked. */
function Art({ kind, example }: { kind: TurnKind; example?: { kind: "text" | "code"; text: string } }) {
  const Icon = icons[kind];
  return example && kind !== "fixed"
    ? <ExamplePreview thumbnail kind={example.kind} text={example.text} className="size-12 shrink-0 rounded-lg bg-primary/10 p-0.5" />
    : <span aria-hidden className={cn("grid size-12 shrink-0 place-items-center rounded-lg",
      kind === "fixed" ? "bg-tone-emerald/10 text-tone-emerald" : "bg-primary/10 text-primary")}><Icon className="size-6" /></span>;
}

/**
 * One thing the customer can do, as a line in a list: tapping it does the next
 * thing, and two buttons answer without leaving.
 */
export function TurnRow({ ticketId, kind, example, title, meta, label, onOpen, buttons, selected = false }: {
  ticketId: Id<"tickets">; kind: TurnKind; example?: { kind: "text" | "code"; text: string };
  title: string; meta: ReactNode; label: string; onOpen: () => void;
  buttons?: ReactNode; selected?: boolean;
}) {
  const copy = useQuestionCopy();
  return <div data-turn-row data-ticket-row={ticketId}
    className={cn("relative flex min-w-0 items-center gap-3 px-1 py-2 transition-colors [overflow-wrap:anywhere] hover:bg-field/70 sm:px-3",
      selected && "bg-primary/10 shadow-[inset_3px_0_0_hsl(var(--primary))] hover:bg-primary/15 forced-colors:outline forced-colors:outline-2 forced-colors:-outline-offset-2 forced-colors:outline-[Highlight]")}>
    <Art kind={kind} example={example} />
    <div className="min-w-0 flex-1">
      <button type="button" data-ticket-id={ticketId} aria-label={label} aria-current={selected ? "true" : undefined}
        className={cn("block w-full", stretchedTarget)} onClick={onOpen}>
        <span className="line-clamp-2 text-sm font-semibold leading-5">{title}</span>
      </button>
      <div className="flex min-w-0 items-center gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">{meta}</div>
        {buttons && <div role="group" aria-label={kind === "fixed" ? `${title}, ${copy.isItFixed}` : title} className="relative z-[1] flex shrink-0 gap-1.5 pt-1">{buttons}</div>}
      </div>
    </div>
    {!buttons && <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
  </div>;
}

/** Yes or No for a question; thumbs for "Is it fixed?". Neither stands out: the team wants the true answer. */
export function YesNoButtons({ fixed = false, busy, onAnswer }: {
  fixed?: boolean; busy: boolean; onAnswer: (yes: boolean) => void;
}) {
  const copy = useQuestionCopy();
  const Yes = fixed ? ThumbsUp : Check;
  const No = fixed ? ThumbsDown : X;
  const pill = "rounded-full bg-card/80 shadow-sm hover:bg-card active:bg-card";
  return <>
    <Button type="button" variant="ghost" className={pill} busy={busy}
      onClick={() => onAnswer(true)}><Yes aria-hidden className={cn(fixed ? "text-tone-emerald" : "text-primary")} />{fixed ? copy.fixedYes : copy.yes}</Button>
    <Button type="button" variant="ghost" className={pill} busy={busy}
      onClick={() => onAnswer(false)}><No aria-hidden className={cn(fixed ? "text-tone-red" : "text-primary")} />{fixed ? copy.fixedNo : copy.no}</Button>
  </>;
}
