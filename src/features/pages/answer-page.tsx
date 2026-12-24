import { useEffect, useRef, useState } from "react";
import { Maximize2, Minimize2 } from "lucide-react";
import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { useMediaQuery } from "@/lib/use-media-query";
import { cn } from "@/lib/utils";
import { pageChoices } from "../../../shared/page-questions";
import type { AskAnswer, AskQuestion } from "../../../shared/customer-asks";
import { pageName } from "../../../shared/ticket-pages";
import { usePage } from "./adapters/pages";
import { usePageCopy } from "./page-copy";
import { PageFrame } from "./page-frame";

/**
 * The plan a question is about. Beside the question on a wide screen; on a phone
 * the design stands above it, and one button shows the whole page. While somebody
 * writes, the keyboard needs that place. A page that cannot open leaves the
 * questions as they are.
 */
export function AnswerPage({ ticketId, pageId, questions, answers, look }: {
  ticketId: Id<"tickets">; pageId: Id<"ticketPages">; questions: readonly AskQuestion[]; answers: readonly AskAnswer[]; /** The question on the screen. */ look?: string;
}) {
  const copy = usePageCopy();
  const { language } = useI18n();
  const { page, error, renew } = usePage(ticketId, pageId);
  const wide = useMediaQuery("(min-width: 1024px)");
  const [large, setLarge] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const [writing, setWriting] = useState(false);
  const there = page !== undefined && page !== null;
  useEffect(() => {
    const view = box.current?.closest("[data-answer-view]");
    if (!view) return;
    let timer = 0;
    const typed = (target: EventTarget | null) => target instanceof Element && target.matches("textarea, input:not([type=radio], [type=checkbox])");
    const begin = (event: Event) => { if (typed(event.target)) { clearTimeout(timer); setWriting(true); } };
    // The tap that ends the writing is meant for what stands under the finger now, so nothing moves before it is done.
    const end = (event: Event) => { if (typed(event.target)) { clearTimeout(timer); timer = window.setTimeout(() => setWriting(false), 350); } };
    view.addEventListener("focusin", begin);
    view.addEventListener("focusout", end);
    return () => { clearTimeout(timer); view.removeEventListener("focusin", begin); view.removeEventListener("focusout", end); };
  }, [there]);
  if (page === null || (error && !page)) return null;
  const whole = large && !wide, Icon = whole ? Minimize2 : Maximize2;
  return <div ref={box} data-answer-page onKeyDown={event => { if (whole && event.key === "Escape") { event.stopPropagation(); setLarge(false); } }}
    className={cn("flex flex-col bg-background lg:col-start-1 lg:row-span-3 lg:row-start-1 lg:border-e lg:border-border/60",
      whole ? "absolute inset-0 z-10 pt-[env(safe-area-inset-top)]" : "relative h-[44dvh] shrink-0 border-b border-border/60 lg:h-auto lg:min-h-0 lg:border-b-0", writing && !wide && "hidden")}>
    {page && <PageFrame key={page.url} pageId={pageId} url={page.url} title={pageName(page.title, language)} onRenew={renew}
      show={{ page: 1, ...pageChoices(questions, answers), ...(look ? { look } : {}), ...(wide || whole ? {} : { small: true }) }} />}
    {!wide && page && <div className={whole ? "shrink-0 border-t border-border/60 px-2 pt-2 pb-[max(.5rem,env(safe-area-inset-bottom))]" : "absolute end-2 top-2"}>
      <Button type="button" variant="outline" className={cn(whole ? "w-full" : "size-control rounded-full bg-background p-0")} aria-label={whole ? undefined : copy.wholePlan} onClick={() => setLarge(!large)}>
        <Icon aria-hidden />{whole && copy.backToQuestion}</Button>
    </div>}
  </div>;
}
