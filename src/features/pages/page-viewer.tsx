import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Loading } from "@/components/ui/loading";
import { Notice } from "@/components/ui/notice";
import { localizeError, useI18n } from "@/lib/i18n";
import { pageName, TEMPLATE_SANDBOX } from "../../../shared/ticket-pages";
import { usePage } from "./adapters/pages";

/** A template page over the Ticket, on the whole screen. Back and the close button lead to the Ticket. */
export function PageViewer({ ticketId, pageId, onClose }: { ticketId: Id<"tickets">; pageId: Id<"ticketPages">; onClose: () => void }) {
  const { t, language } = useI18n();
  const { page, error, retry } = usePage(ticketId, pageId);
  const title = page ? pageName(page.title, language) : t("pagesTitle");
  return <Dialog open fill placement="fullscreen" title={title} onOpenChange={open => { if (!open) onClose(); }}>
    {page ? <iframe title={title} src={page.url} sandbox={TEMPLATE_SANDBOX} referrerPolicy="no-referrer" className="block min-h-0 w-full flex-1 border-0" />
      : <div className="space-y-3 p-4">
        {page === null ? <Notice>{t("pageUnavailable")}</Notice> : error ? <>
          <Notice>{localizeError(error, t)}</Notice>
          <Button type="button" variant="outline" onClick={retry}>{t("reload")}</Button>
        </> : <Loading rows={3} />}
      </div>}
  </Dialog>;
}
