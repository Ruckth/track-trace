import { lazy, Suspense, type ReactNode } from "react";
import { ListChecks, Plus } from "lucide-react";
import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Loading } from "@/components/ui/loading";
import { Notice } from "@/components/ui/notice";
import { FixedCheck } from "@/features/questions/fixed-check";
import { usePageAsk } from "@/features/questions/adapters/customer-asks";
import { useConversationPages } from "@/features/tickets/adapters/pages";
import { localizeError, useI18n } from "@/lib/i18n";
import type { Ticket } from "@/lib/types";
import { pageChoices } from "../../../shared/page-questions";
import { pageName } from "../../../shared/ticket-pages";
import { formatTicketNumber } from "../../../shared/ticket-numbers";
import { usePage } from "./adapters/pages";
import { usePageCopy } from "./page-copy";
import { PageFrame } from "./page-frame";
import { SharePage } from "./share-page";

// Staff only, and only where a LINE bot serves the Project.
const AnswerFromPage = lazy(() => import("@/features/line/answer-from-page").then(module => ({ default: module.AnswerFromPage })));

/** A template page over the Ticket, on the whole screen. Back and the close button lead to the Ticket. */
export function PageViewer({ ticket, pageId, step, staff, back, onNewIssue, onOpenAsk, onClose }: {
  ticket: Ticket; pageId: Id<"ticketPages">; step?: string; staff: boolean; /** Words for the way back to the Ticket, for staff. */ back?: string; onNewIssue?: () => void; /** Answers the questions of a plan. */ onOpenAsk?: (askId: string) => void; onClose: () => void;
}) {
  const { t, language } = useI18n();
  const copy = usePageCopy();
  const listed = useConversationPages(ticket._id, true)?.find(item => item._id === pageId);
  const { page, error, retry, renew } = usePage(ticket._id, pageId, listed?.publishedAt);
  const title = page ? pageName(page.title, language) : t("pagesTitle");
  const ask = usePageAsk(page?.askId);
  const live = ask?.state === "open" || ask?.state === "answered" ? ask : undefined, answered = live?.state === "answered";
  // Staff can try the choices themselves until the customer has answered. After that everybody sees the plan that was chosen.
  const show = live && (answered || onOpenAsk) ? { page: 1 as const, ...pageChoices(live.questions ?? [], live.answers ?? []) } : undefined;
  // What the reader can do next, right under what they just read.
  const next: ReactNode = staff ? page?.template === "check" && back && <Button type="button" variant="outline" onClick={onClose}>{back}</Button> : (page?.template === "result" ? <FixedCheck ticket={ticket} />
    : live && onOpenAsk ? <Button type="button" variant={answered ? "outline" : "default"} onClick={() => onOpenAsk(live.id)}><ListChecks aria-hidden />{answered ? copy.yourAnswers : copy.answer(live.questionCount)}</Button>
    : page?.template === "guide" && onNewIssue && <Button type="button" onClick={onNewIssue}><Plus aria-hidden />{t("newTicket")}</Button>);
  return <Dialog open fill placement="fullscreen" title={title} onOpenChange={open => { if (!open) onClose(); }}
    actions={staff && listed && page && <SharePage ticketId={ticket._id} page={listed} name={title} hasCustomer={Boolean(ticket.hasCustomerOwner)} />}>
    {page ? <PageFrame key={page.url} pageId={pageId} url={page.url} title={title} step={step} show={show} onRenew={renew} />
      : <div className="space-y-3 p-4">
        {page === null ? <Notice>{t("pageUnavailable")}</Notice> : error ? <>
          <Notice>{localizeError(error, t)}</Notice>
          <Button type="button" variant="outline" onClick={retry}>{t("reload")}</Button>
        </> : <Loading rows={3} />}
      </div>}
    {page && next && <div className="flex shrink-0 justify-center px-2 pt-1.5 pb-[calc(.375rem+env(safe-area-inset-bottom))] empty:hidden">{next}</div>}
    {staff && page?.answerable && <div className="flex shrink-0 justify-center px-2 py-1.5"><Suspense fallback={null}>
      <AnswerFromPage projectId={ticket.projectId} reference={formatTicketNumber(ticket.ticketNumber, ticket.projectKey)} pageId={pageId} />
    </Suspense></div>}
  </Dialog>;
}
