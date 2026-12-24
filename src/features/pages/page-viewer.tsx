import type { ReactNode } from "react";
import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Loading } from "@/components/ui/loading";
import { Notice } from "@/components/ui/notice";
import { FixedCheck } from "@/features/questions/issue-asks";
import { useConversationPages } from "@/features/tickets/adapters/pages";
import { localizeError, useI18n } from "@/lib/i18n";
import type { Ticket } from "@/lib/types";
import { pageName, TEMPLATE_SANDBOX } from "../../../shared/ticket-pages";
import { usePage } from "./adapters/pages";
import { SharePage } from "./share-page";

/** A template page over the Ticket, on the whole screen. Back and the close button lead to the Ticket. */
export function PageViewer({ ticket, pageId, staff, onClose }: { ticket: Ticket; pageId: Id<"ticketPages">; staff: boolean; onClose: () => void }) {
  const { t, language } = useI18n();
  const { page, error, retry } = usePage(ticket._id, pageId);
  const listed = useConversationPages(ticket._id, staff)?.find(item => item._id === pageId);
  const title = page ? pageName(page.title, language) : t("pagesTitle");
  // What the reader can do next, right under what they just read.
  const next: ReactNode = page?.template === "result" && !staff && <FixedCheck ticket={ticket} />;
  return <Dialog open fill placement="fullscreen" title={title} onOpenChange={open => { if (!open) onClose(); }}
    actions={listed && page && <SharePage ticketId={ticket._id} page={listed} name={title} hasCustomer={Boolean(ticket.hasCustomerOwner)} />}>
    {page ? <iframe title={title} src={page.url} sandbox={TEMPLATE_SANDBOX} referrerPolicy="no-referrer" className="block min-h-0 w-full flex-1 border-0" />
      : <div className="space-y-3 p-4">
        {page === null ? <Notice>{t("pageUnavailable")}</Notice> : error ? <>
          <Notice>{localizeError(error, t)}</Notice>
          <Button type="button" variant="outline" onClick={retry}>{t("reload")}</Button>
        </> : <Loading rows={3} />}
      </div>}
    {page && next && <div className="shrink-0 px-2 pt-1.5 pb-[calc(.375rem+env(safe-area-inset-bottom))] empty:hidden">{next}</div>}
  </Dialog>;
}
