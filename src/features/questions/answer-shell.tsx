/** What every screen of one ask stands in, and what more than one of them shows. */
// Not compiled: on a form this small, the memo code costs more to download than it saves.
"use no memo";
import { ArrowLeft, ArrowRight, Check, MessageCircle, Undo2 } from "lucide-react";
import { Suspense, type KeyboardEvent, type ReactNode, type Ref } from "react";
import type { Id } from "@convex/_generated/dataModel";
import { Button, IconButton } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { cn } from "@/lib/utils";
import { useColleagueCopy } from "./colleague-copy";
import { useQuestionCopy } from "./question-copy";

/**
 * One line of controls, a scrolling body that starts with what this is about, and a bottom bar that stays in reach:
 * at the bottom of a phone, right under the answers on a computer. Short questions keep it in one place.
 */
export function Shell({ title, sub, onBack, onConversation, progress, footer, bodyRef, pane, children }: {
  title: string; sub?: ReactNode; onBack: () => void; progress?: ReactNode; footer?: ReactNode;
  /** The messages behind the questions. */
  onConversation?: () => void;
  /** The page the questions belong to. */
  pane?: ReactNode;
  bodyRef?: Ref<HTMLDivElement>; children: ReactNode;
}) {
  const copy = useQuestionCopy();
  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "Escape" || event.defaultPrevented || (event.target as Element).closest("[role=dialog], [role=alertdialog]")) return;
    // An example that just opened does not have the focus yet. Escape is for it, not for the questions behind it.
    if (document.querySelector("[role=dialog][data-open], [role=alertdialog][data-open]")) return;
    event.stopPropagation();
    onBack();
  }
  return <section id="customer-ticket-detail" data-answer-view tabIndex={-1} onKeyDown={onKeyDown} aria-label={title}
    className={cn("flex min-w-0 flex-col bg-background outline-none [overflow-wrap:anywhere] max-lg:fixed max-lg:inset-0 max-lg:z-40",
      pane ? "lg:fixed lg:inset-0 lg:z-40 lg:grid lg:grid-cols-[minmax(0,1fr)_26rem] lg:grid-rows-[auto_minmax(0,1fr)_auto]" : "lg:h-full")}>
    <header className="col-start-2 flex shrink-0 items-start gap-1 px-1 pt-[max(.25rem,env(safe-area-inset-top))] sm:px-2">
      <IconButton label={copy.back} onClick={onBack}><ArrowLeft aria-hidden /></IconButton>
      <div className="min-w-0 flex-1">{progress}</div>
      {onConversation && <IconButton data-conversation label={copy.conversation} onClick={onConversation}><MessageCircle aria-hidden /></IconButton>}
    </header>
    {pane && <Suspense fallback={null}>{pane}</Suspense>}
    <div ref={bodyRef} className={cn("col-start-2 min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain px-3 pb-3 pt-1 sm:px-4 sm:pb-4 lg:ps-6", !pane && "lg:min-h-80 lg:flex-initial")}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
        <h2 data-answer-title tabIndex={-1} className="line-clamp-1 min-w-0 font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring">{title}</h2>
        {sub}
      </div>
      {children}
    </div>
    {footer && <footer className="col-start-2 flex shrink-0 flex-wrap items-center gap-1.5 border-t px-2 pt-2 pb-[max(.5rem,env(safe-area-inset-bottom))] sm:px-3">{footer}</footer>}
  </section>;
}

/** Once on screen, so a screen reader starts at the top of the new view. */
export function focusOnMount(node: HTMLElement | null) { node?.focus({ preventScroll: true }); }

/** To the next ask that waits, or out when there is none. */
export function Onward({ next, onNext, onBack }: {
  next: { ticketId: Id<"tickets">; askId: string } | undefined;
  onNext: (ticketId: Id<"tickets">, askId: string) => void; onBack: () => void;
}) {
  const copy = useQuestionCopy();
  return next ? <Button type="button" className="ml-auto" onClick={() => onNext(next.ticketId, next.askId)}>
    {copy.next}<ArrowRight aria-hidden />
  </Button> : <Button type="button" className="ml-auto" onClick={onBack}><Check aria-hidden />{copy.done}</Button>;
}

/** Why the last send did not go through. */
export function Failure({ text }: { text: string }) {
  return text && <Notice className="w-full">{text}</Notice>;
}

/** The bottom bar under an answer, or under questions that are only read. */
export function StandingFooter({ failure, onChange, onward }: {
  failure: string;
  /** Left out when the answer can no longer be changed. */
  onChange?: () => void;
  onward: ReactNode;
}) {
  const copy = useQuestionCopy();
  return <>
    <Failure text={failure} />
    {onChange && <Button type="button" variant="ghost" onClick={onChange}><Undo2 aria-hidden />{copy.change}</Button>}
    {onward}
  </>;
}

/** What was written here and never went. */
export function NotSent({ children }: { children: ReactNode }) {
  return <section className="space-y-1 border-t pt-3">
    <h3 className="text-sm font-semibold">{useColleagueCopy().notSent}</h3>
    {children}
  </section>;
}
