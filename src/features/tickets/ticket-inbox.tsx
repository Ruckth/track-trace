import { useEffect, useState } from "react";
import { BellOff, Inbox, Settings2 } from "lucide-react";
import { toast } from "sonner";
import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { Choice } from "@/components/ui/choice";
import { Dialog } from "@/components/ui/dialog";
import { Disclosure } from "@/components/ui/disclosure";
import { EmptyState } from "@/components/ui/empty-state";
import { Loading } from "@/components/ui/loading";
import { TicketList, TicketRow } from "@/components/ticket-row";
import { localizeError, useI18n } from "@/lib/i18n";
import { formatRelativeTime } from "@/lib/relative-time";
import { useMinute } from "@/lib/use-minute";
import { formatTicketNumber } from "../../../shared/ticket-numbers";
import { useStaffQuestionCopy } from "@/features/questions/staff-question-copy";
import { useStaffCopy } from "@/lib/staff-copy";
import { bangkokClockTime, dayName } from "../../../shared/planned-day";
import { inboxTickets, type InboxTicket } from "./inbox-tickets";
import { useStaffInbox, useStaffMarkTicketRead, useStaffUnread } from "./adapters/inbox";

type Props = { projectId: Id<"projects">; projectKey: string; openTicket: (id: Id<"tickets">, section?: "reply") => void; openNotice: (id: Id<"lineNotices">) => void };

/** Opening a staff Ticket reads its customer replies. */
export function StaffTicketRead({ id }: { id: Id<"tickets"> }) {
  const markTicketRead = useStaffMarkTicketRead();
  // Nothing to report: an unread item simply stays unread.
  useEffect(() => { markTicketRead({ ticketId: id }).catch(() => undefined); }, [id, markTicketRead]);
  return null;
}

/** The staff inbox: one row per Ticket, with the number of unread ones on its button. */
export function TicketInbox(props: Props) {
  const unread = useStaffUnread(props.projectId);
  const [open, setOpen] = useState(false);
  const { t } = useI18n();
  const copy = useStaffQuestionCopy();
  const name = unread ? `${t("ticketInbox")}, ${copy.unreadCount(unread)}` : t("ticketInbox");
  return <>
    <Button variant="outline" className="relative px-3 sm:px-4" aria-haspopup="dialog" hint={name}
      aria-label={name} onClick={() => setOpen(true)}>
      <Inbox aria-hidden /><span className="hidden lg:inline">{t("ticketInbox")}</span>
      {/* Drawn by CSS, so the number is not read as part of the button's words; the name says it in full. */}
      {unread > 0 && <span aria-hidden data-count={unread >= 10 ? "9+" : unread} className="absolute -end-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-xs font-semibold leading-none tabular-nums text-primary-foreground before:content-[attr(data-count)]" />}
    </Button>
    <Dialog open={open} onOpenChange={setOpen} title={t("ticketInbox")} description={props.projectKey} mobileFullScreen>
      {open && <InboxItems {...props} onClose={() => setOpen(false)} />}
    </Dialog>
  </>;
}

type Item = ReturnType<typeof useStaffInbox>["items"]["results"][number];

function InboxItems({ projectId, projectKey, openTicket, openNotice, onClose }: Props & { onClose: () => void }) {
  const { items, settings, setPreference, markRead } = useStaffInbox(projectId);
  const { t, language } = useI18n();
  const copy = useStaffQuestionCopy();
  const staffCopy = useStaffCopy();
  const now = useMinute();
  const [saving, setSaving] = useState(false);
  const tickets = inboxTickets(items.results);
  const { status, loadMore } = items;
  const canLoadMore = status === "CanLoadMore";
  const loadingMore = status === "LoadingMore";
  // A page can hold only items this person may no longer see; what they can see comes after it.
  const searching = !tickets.length && status !== "Exhausted";
  useEffect(() => { if (searching && canLoadMore) loadMore(50); }, [searching, canLoadMore, loadMore]);
  const nudge = (item: Item) => item.kind === "news_late" ? staffCopy.nudgeNewsLate(bangkokClockTime(item.nextAt!)) : item.kind === "quiet" ? staffCopy.nudgeQuiet : item.kind === "asked_when" ? staffCopy.nudgeAskedWhen
    : item.kind === "due_today" ? staffCopy.nudgeDueToday : staffCopy.nudgeDueTomorrow(dayName(item.day!, language));
  const reason = (item: Item) => item.category === "nudge" ? nudge(item) : t(item.category === "intake" ? "inboxNew" : item.category === "assignment" ? "inboxAssigned"
    : item.event === "answers" ? "inboxAnswered" : item.event === "fixed" ? "inboxConfirmedFixed"
    : item.event === "not_fixed" ? "inboxNotFixed" : "inboxNewReply");

  function open({ newest, reasons }: InboxTicket<Item>) {
    onClose();
    if (newest.noticeId) openNotice(newest.noticeId);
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
          const about = newest.ticketId ?? newest.noticeId!;
          const reference = newest.number === undefined ? "LINE" : formatTicketNumber(newest.number, projectKey);
          const why = [...new Set(reasons.map(reason))].join(" · ");
          return <li key={about}>
            <TicketRow<string> id={about} statusLabel={why} title={newest.title} emphasis={unread.length > 0} reference={reference}
              label={[reference, newest.title, why, unread.length > 0 && t("inboxUnread")].filter(Boolean).join(" · ")}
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
    <Disclosure className="border-t" icon={<Settings2 aria-hidden />} title={t("inboxSettings")}>
      {(["intake", "assignment", "reply", "nudge"] as const).map(category => <Choice key={category} disabled={!settings || saving} checked={settings?.[category] ?? false}
        onChange={async event => {
          setSaving(true);
          try { await setPreference({ projectId, category, enabled: event.target.checked }); }
          catch (error) { toast.error(localizeError(error, t)); }
          setSaving(false);
        }}>{category === "nudge" ? staffCopy.reminderSetting : category === "reply" ? copy.replySetting : t(category === "intake" ? "inboxIntake" : "inboxAssignments")}</Choice>)}
    </Disclosure>
  </div>;
}
