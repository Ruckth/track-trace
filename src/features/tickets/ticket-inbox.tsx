import { useState, type ReactNode } from "react";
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
import { statusMeta } from "@/components/ticket-status";
import { localizeError, useI18n } from "@/lib/i18n";
import { formatRelativeTime } from "@/lib/relative-time";
import type { TicketStatus } from "@/lib/types";
import { formatTicketNumber } from "../../../shared/ticket-numbers";
import { useCustomerInbox, useStaffInbox } from "./adapters/inbox";

type Props = { projectId: Id<"projects">; projectKey: string; openTicket: (id: Id<"tickets">) => void };

export function TicketInbox(props: Props & { role: "customer" | "staff"; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const { t } = useI18n();
  const labelClass = props.role === "staff" ? "hidden lg:inline" : "hidden sm:inline";
  return <>
    <Button variant="outline" className={props.compact ? "px-3 sm:px-4" : ""} aria-haspopup="dialog" hint={props.compact ? t("ticketInbox") : undefined} aria-label={props.compact ? t("ticketInbox") : undefined} onClick={() => setOpen(true)}>
      <Inbox aria-hidden /><span className={props.compact ? labelClass : undefined}>{t("ticketInbox")}</span>
    </Button>
    <Dialog open={open} onOpenChange={setOpen} title={t("ticketInbox")} description={props.projectKey} mobileFullScreen>
      {open && (props.role === "staff"
        ? <StaffInboxItems {...props} onClose={() => setOpen(false)} />
        : <CustomerInboxItems {...props} onClose={() => setOpen(false)} />)}
    </Dialog>
  </>;
}

function CustomerInboxItems({ projectId, projectKey, openTicket, onClose }: Props & { onClose: () => void }) {
  const { items, enabled, setPreference, markRead } = useCustomerInbox(projectId);
  const { t } = useI18n();
  const [saving, setSaving] = useState(false);
  return <div className="grid gap-4">
    <InboxList projectKey={projectKey} items={items} openTicket={openTicket} onClose={onClose}
      markRead={id => markRead({ id })} label={item => (item.restored ? t("inboxRestored") + " · " : "") + t(statusMeta(item.status).labelKey)} />
    <InboxSettings>
      <Choice checked={enabled === true} disabled={enabled == null || saving}
        onChange={async event => {
          setSaving(true);
          try { await setPreference({ projectId, enabled: event.target.checked }); }
          catch (error) { toast.error(localizeError(error, t)); }
          setSaving(false);
        }}>{t("statusInboxPreference")}</Choice>
    </InboxSettings>
  </div>;
}

function StaffInboxItems({ projectId, projectKey, openTicket, onClose }: Props & { onClose: () => void }) {
  const { items, settings, setPreference, markRead } = useStaffInbox(projectId);
  const { t } = useI18n();
  const [saving, setSaving] = useState(false);
  return <div className="grid gap-4">
    <InboxList projectKey={projectKey} items={items} openTicket={openTicket} onClose={onClose}
      markRead={id => markRead({ id })} label={item => t(item.category === "intake" ? "inboxNew" : "inboxAssigned")} />
    <InboxSettings>
      {(["intake", "assignment"] as const).map(category => <Choice key={category} disabled={!settings || saving} checked={settings?.[category] ?? false}
        onChange={async event => {
          setSaving(true);
          try { await setPreference({ projectId, category, enabled: event.target.checked }); }
          catch (error) { toast.error(localizeError(error, t)); }
          setSaving(false);
        }}>{t(category === "intake" ? "inboxIntake" : "inboxAssignments")}</Choice>)}
    </InboxSettings>
  </div>;
}

function InboxSettings({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  return <Disclosure boxed icon={<Settings2 aria-hidden />} title={t("inboxSettings")} bodyClassName="border-t border-border/60 py-1">{children}</Disclosure>;
}

type InboxRow = { id: string; title: string; ticketId: Id<"tickets">; number: number; read: boolean; date: number; status?: TicketStatus };
function InboxList<Row extends InboxRow>({ projectKey, items, openTicket, onClose, label, markRead }: {
  projectKey: string; items: { results: Row[]; status: string; loadMore: (numItems: number) => void };
  openTicket: Props["openTicket"]; onClose: () => void; label: (row: Row) => string;
  markRead: (id: Row["id"]) => Promise<boolean>;
}) {
  const { t, language } = useI18n();
  const canLoadMore = items.status === "CanLoadMore";
  const loadingMore = items.status === "LoadingMore";
  const empty = <EmptyState icon={BellOff} title={t("emptyInbox")} />;
  if (items.status === "LoadingFirstPage") return <section aria-label={t("inboxUpdates")}><Loading rows={3} /></section>;
  if (!items.results.length && !canLoadMore && !loadingMore) return <section aria-label={t("inboxUpdates")}>{empty}</section>;

  return <section aria-label={t("inboxUpdates")} tabIndex={0} className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:max-h-[min(28rem,50dvh)] sm:overflow-auto sm:overscroll-contain">
    {items.results.length ? <TicketList>{items.results.map(item => <li key={item.id}>
      <TicketRow id={item.ticketId} status={item.status} statusLabel={label(item)} title={item.title} emphasis={!item.read} reference={formatTicketNumber(item.number, projectKey)}
        label={[formatTicketNumber(item.number, projectKey), item.title, label(item), !item.read && t("inboxUnread")].filter(Boolean).join(" · ")}
        trailing={<span className="flex h-5 items-center gap-1.5 text-xs text-muted-foreground">
          <time dateTime={new Date(item.date).toISOString()} title={new Date(item.date).toLocaleString(language)}>{formatRelativeTime(item.date, Date.now(), language)}</time>
          {!item.read && <span className="size-2 rounded-full bg-primary" aria-hidden />}
        </span>}
        facts={!item.read && <span className="font-medium text-foreground">{t("inboxUnread")}</span>}
        onSelect={async ticketId => {
          try {
            if (!await markRead(item.id)) { toast.info(t("inboxUnavailable")); return; }
            onClose();
            openTicket(ticketId);
          } catch (error) { toast.error(localizeError(error, t)); }
        }} />
    </li>)}</TicketList> : empty}
    {(canLoadMore || loadingMore) && <div className="pt-2">
      <Button busy={loadingMore} variant="outline" onClick={() => {
        if (canLoadMore) items.loadMore(20);
      }}>{loadingMore ? t("syncing") : t("inboxMore")}</Button>
    </div>}
  </section>;
}
