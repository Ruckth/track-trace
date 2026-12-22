import { CircleCheck, ListChecks, MessageCircle, MessageCircleQuestion, ThumbsDown, ThumbsUp, Check, X } from "lucide-react";
import type { ReactNode } from "react";
import { stretchedTarget } from "@/components/ticket-row";
import { Button, IconButton } from "@/components/ui/button";
import type { Id } from "@convex/_generated/dataModel";
import { cn } from "@/lib/utils";
import { fill, useQuestionCopy } from "./question-copy";
import { ExamplePreview } from "./question-view";

export type CardKind = "questions" | "yesno" | "reply" | "fixed";
const icons = { questions: ListChecks, yesno: MessageCircleQuestion, reply: MessageCircle, fixed: CircleCheck };

/** The picture before the words: the first example, or what kind of thing is asked. */
function Art({ kind, example }: { kind: CardKind; example?: { kind: "text" | "code"; text: string } }) {
  const Icon = icons[kind];
  return example && kind !== "fixed"
    ? <ExamplePreview thumbnail kind={example.kind} text={example.text} className="size-16 shrink-0 self-start rounded-lg p-1" />
    : <span aria-hidden className={cn("grid size-16 shrink-0 self-start place-items-center rounded-lg",
      kind === "fixed" ? "bg-tone-emerald/10 text-tone-emerald" : "bg-primary/10 text-primary")}><Icon className="size-7" /></span>;
}

/**
 * One thing the customer can do, as a card: tapping it does the next thing, the
 * small button opens the conversation, and two buttons answer without leaving.
 */
export function TurnCard({ ticketId, kind, example, title, meta, label, onOpen, conversation, buttons, selected = false }: {
  ticketId: Id<"tickets">; kind: CardKind; example?: { kind: "text" | "code"; text: string };
  title: string; meta: ReactNode; label: string; onOpen: () => void;
  conversation?: { onOpen: () => void; unread?: string };
  buttons?: ReactNode; selected?: boolean;
}) {
  const copy = useQuestionCopy();
  return <div data-turn-card data-ticket-row={ticketId}
    className={cn("ticket-surface min-w-0 [overflow-wrap:anywhere]", selected && "ring-2 ring-primary")}>
    <div className="relative flex min-w-0 items-center gap-3 p-2">
      <Art kind={kind} example={example} />
      <div className="min-w-0 flex-1">
        <button type="button" data-ticket-id={ticketId} aria-label={label} aria-current={selected ? "true" : undefined}
          className={cn("block w-full", stretchedTarget)} onClick={onOpen}>
          <span className="line-clamp-2 text-sm font-semibold leading-5">{title}</span>
        </button>
        <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">{meta}</div>
      </div>
      {conversation && <div className="relative z-[1] shrink-0">
        <IconButton data-conversation label={fill(copy.conversation, { x: title }) + (conversation.unread ? `, ${conversation.unread}` : "")}
          onClick={conversation.onOpen}><MessageCircle aria-hidden /></IconButton>
        {conversation.unread && <span aria-hidden className="absolute right-1.5 top-1.5 size-2.5 rounded-full bg-primary" />}
      </div>}
    </div>
    {buttons && <div role="group" aria-label={kind === "fixed" ? `${title}, ${copy.isItFixed}` : title} className="grid grid-cols-2 gap-2 px-2 pb-2">{buttons}</div>}
  </div>;
}

/** Yes or No for a question; thumbs for "Is it fixed?". Neither stands out: the team wants the true answer. */
export function YesNoButtons({ fixed = false, busy, onAnswer }: {
  fixed?: boolean; busy: boolean; onAnswer: (yes: boolean) => void;
}) {
  const copy = useQuestionCopy();
  const Yes = fixed ? ThumbsUp : Check;
  const No = fixed ? ThumbsDown : X;
  return <>
    <Button type="button" variant="outline" busy={busy}
      onClick={() => onAnswer(true)}><Yes aria-hidden className={cn(fixed && "text-tone-emerald")} />{fixed ? copy.fixedYes : copy.yes}</Button>
    <Button type="button" variant="outline" busy={busy}
      onClick={() => onAnswer(false)}><No aria-hidden className={cn(fixed && "text-tone-red")} />{fixed ? copy.fixedNo : copy.no}</Button>
  </>;
}
