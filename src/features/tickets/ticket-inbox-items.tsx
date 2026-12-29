import { useEffect, useState } from "react";
import { BellOff, Settings2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Choice } from "@/components/ui/choice";
import { Disclosure } from "@/components/ui/disclosure";
import { EmptyState } from "@/components/ui/empty-state";
import { Loading } from "@/components/ui/loading";
import { TicketList, TicketRow } from "@/components/ticket-row";
import { localizeError, useI18n } from "@/lib/i18n";
import { formatRelativeTime } from "@/lib/relative-time";
import { useMinute } from "@/lib/use-minute";
import { formatTicketNumber } from "../../../shared/ticket-numbers";
import { useStaffQuestionCopy } from "@/features/questions/staff-question-copy";
import { monthName } from "../../../shared/customer-report";
import { bangkokClockTime, dayName } from "../../../shared/planned-day";
import { useInboxCopy } from "./inbox-copy";
import { inboxTickets, type InboxTicket } from "./inbox-tickets";
import type { InboxProps } from "./ticket-inbox";
import { useStaffInbox } from "./adapters/inbox";
import { PushSettings } from "./push-settings";
import { keepDevice } from "./push-device";
import { usePushRenew } from "./adapters/push";

type Item = ReturnType<typeof useStaffInbox>["items"]["results"][number];

/** What the inbox shows once it is open. It loads then, so the first screen does not wait for it. */
export function InboxItems({ projectId, projectKey, openTicket, openNotice, openReports, onClose }: InboxProps & { onClose: () => void }) {
  const { items, settings, setPreference, markRead } = useStaffInbox(projectId);
  const { t, language } = useI18n();
  const copy = useStaffQuestionCopy();
  const nudgeCopy = useInboxCopy();
  const now = useMinute();
  const [saving, setSaving] = useState(false);
  // Carries notifications on after a sign-in ran out, and in the language in use now.
  const renew = usePushRenew();
  useEffect(() => { void keepDevice(endpoint => renew({ endpoint, language })).catch(() => undefined); }, [renew, language]);
  const tickets = inboxTickets(items.results);
  const { status, loadMore } = items;
  const canLoadMore = status === "CanLoadMore";
  const loadingMore = status === "LoadingMore";
  // A page can hold only items this person may no longer see; what they can see comes after it.
  const searching = !tickets.length && status !== "Exhausted";
  useEffect(() => { if (searching && canLoadMore) loadMore(50); }, [searching, canLoadMore, loadMore]);
  const nudge = (item: Item) => item.kind === "line_waiting" ? item.line === "ended" ? nudgeCopy.lineEnded : nudgeCopy.lineWaiting
    : item.kind === "line_question" ? item.line === "unanswered" ? nudgeCopy.unanswered : nudgeCopy.lineQuestion
    : item.kind === "cannot_work" ? nudgeCopy.cannotWork
    : item.kind === "untaken" || item.kind === "untaken_owner" ? nudgeCopy.untaken
    : item.kind === "reports_ready" ? nudgeCopy.sendReports
    : item.kind === "news_late" ? nudgeCopy.newsLate(bangkokClockTime(item.nextAt!)) : item.kind === "quiet" ? nudgeCopy.quiet : item.kind === "asked_when" ? nudgeCopy.askedWhen
    : item.kind === "due_today" ? nudgeCopy.dueToday : nudgeCopy.dueTomorrow(dayName(item.day!, language));
  const reason = (item: Item) => item.category === "nudge" ? nudge(item) : t(item.category === "intake" ? "inboxNew" : item.category === "assignment" ? "inboxAssigned"
    : item.event === "answers" ? "inboxAnswered" : item.event === "fixed" ? "inboxConfirmedFixed"
    : item.event === "not_fixed" ? "inboxNotFixed" : "inboxNewReply");

  function open({ newest, reasons }: InboxTicket<Item>) {
    onClose();
    if (newest.questionId) openNotice(`question:${newest.questionId}`);
    else if (newest.noticeId || newest.line) openNotice(newest.noticeId);
    else if (newest.reportMonth !== undefined) openReports();
    // A quiet Ticket is opened to write in it.
    else openTicket(newest.ticketId!, reasons.some(item => item.kind === "quiet") ? "reply" : undefined);
    // Reading the items is not worth waiting for: one that fails simply stays unread.
    Promise.all(reasons.map(item => markRead({ id: item.id }))).then(opened => {
      if (!opened.includes(true)) toast.info(t("inboxUnavailable"));
    }, () => undefined);
  }

  return <div className="grid gap-4">
    <section aria-label={t("inboxUpdates")} tabIndex={0} className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:max-h-[min(28rem,50dvh)] sm:overflow-auto sm:overscroll-contain">
      {searching ? <Loading rows={3} />
        : tickets.length ? <TicketList>{tickets.map(ticket => {
          const { newest, unread, reasons } = ticket;
          const month = newest.reportMonth;
          const about = newest.questionId ?? newest.ticketId ?? newest.noticeId ?? newest.line ?? `${month}`;
          // News for groups, LINE suggestions and the monthly reports are about no one Ticket.
          const reference = newest.number !== undefined ? formatTicketNumber(newest.number, projectKey) : month === undefined ? "LINE" : projectKey;
          const title = month !== undefined ? nudgeCopy.reports(monthName(month, language), newest.drafts!)
            : newest.line === "ended" ? nudgeCopy.lineEndedTitle(newest.ended!) : newest.line === "unanswered" ? nudgeCopy.unansweredTitle(newest.ended!) : newest.line ? nudgeCopy.lineTitle : newest.title;
          const why = [...new Set(reasons.map(reason))].join(" · ");
          return <li key={about}>
            <TicketRow<string> id={about} statusLabel={why} title={title} emphasis={unread.length > 0} reference={reference}
              label={[reference, title, why, unread.length > 0 && t("inboxUnread")].filter(Boolean).join(" · ")}
              trailing={<span className="flex h-5 items-center gap-1.5 text-xs text-muted-foreground">
                <time dateTime={new Date(newest.date).toISOString()} title={new Date(newest.date).toLocaleString(language)}>{formatRelativeTime(newest.date, now, language)}</time>
                {unread.length > 0 && <span className="size-2 rounded-full bg-primary" aria-hidden />}
              </span>}
              onSelect={() => open(ticket)} />
          </li>;
        })}</TicketList> : <EmptyState icon={BellOff} title={t("emptyInbox")} />}
      {!searching && (canLoadMore || loadingMore) && <div className="pt-2">
        <Button busy={loadingMore} variant="outline" onClick={() => {
          if (canLoadMore) loadMore(20);
        }}>{loadingMore ? t("syncing") : t("inboxMore")}</Button>
      </div>}
    </section>
    <Disclosure lazy className="border-t" icon={<Settings2 aria-hidden />} title={t("inboxSettings")}>
      {(["intake", "assignment", "reply", "nudge"] as const).map(category => <Choice key={category} disabled={!settings || saving} checked={settings?.[category] ?? false}
        onChange={async event => {
          setSaving(true);
          try { await setPreference({ projectId, category, enabled: event.target.checked }); }
          catch (error) { toast.error(localizeError(error, t)); }
          setSaving(false);
        }}>{category === "nudge" ? nudgeCopy.setting : category === "reply" ? copy.replySetting : t(category === "intake" ? "inboxIntake" : "inboxAssignments")}</Choice>)}
      <PushSettings />
    </Disclosure>
  </div>;
}
