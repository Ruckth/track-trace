import { Archive, RotateCcw } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { dayLabel } from "@/lib/activity-time";
import { focusIsFree } from "@/lib/focus";
import { localizeError, useI18n } from "@/lib/i18n";
import { formatTicketNumber } from "../../../shared/ticket-numbers";
import { useCustomerArchiveAdapter, useOwnArchivedTickets } from "./adapter";
import { currentNotices } from "./operation-notices";

type Archived = NonNullable<ReturnType<typeof useOwnArchivedTickets>>[number];

/** The last issue brought back takes the archive with it. */
const focusList = (summary: HTMLElement | null) =>
  (summary ?? document.getElementById("customer-results-heading"))?.focus({ preventScroll: true });

/** Under the list: the issues this customer archived, each with a way back for as long as it is kept. */
export function CustomerArchiveList({ projectId }: { projectId: Id<"projects"> | undefined }) {
  const { t, language } = useI18n();
  const items = useOwnArchivedTickets(projectId);
  const { restore } = useCustomerArchiveAdapter();
  const summary = useRef<HTMLElement>(null);
  const [busy, setBusy] = useState<string>();
  if (!items?.length) return null;

  async function bringBack(item: Archived, reference: string) {
    if (busy) return;
    const from = document.activeElement;
    const live = currentNotices();
    setBusy(item._id);
    try {
      await restore({ id: item._id, expectedVersion: item.version });
      if (live()) toast.success(`${reference} · ${t("ticketRestored")}`);
      if (focusIsFree(from)) focusList(summary.current);
    } catch (error) { if (live()) toast.error(localizeError(error, t)); }
    setBusy(undefined);
  }

  return <Disclosure summaryRef={summary} icon={<Archive aria-hidden />} title={`${t("ownArchive")} (${items.length})`} className="border-t border-border/60 px-1 pt-1">
    <ul className="divide-y divide-border/60">
      {items.map(item => {
        const reference = formatTicketNumber(item.ticketNumber, item.projectKey);
        return <li key={item._id} className="flex min-w-0 items-center gap-2 py-1.5">
          <div className="min-w-0 flex-1">
            <p className="line-clamp-2 text-sm font-medium [overflow-wrap:anywhere]">{item.title}</p>
            <p className="text-xs text-muted-foreground">{reference}{item.restoreUntil > Date.now() && ` · ${t("bringBackUntil", { date: dayLabel(language, item.restoreUntil) })}`}</p>
          </div>
          <Button type="button" size="sm" variant="outline" busy={busy === item._id} aria-label={t("bringBackNamed", { number: reference })}
            onClick={() => { void bringBack(item, reference); }}><RotateCcw aria-hidden />{t("bringBack")}</Button>
        </li>;
      })}
    </ul>
  </Disclosure>;
}
