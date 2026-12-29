import { useEffect, useState } from "react";
import { Inbox } from "lucide-react";
import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Loading } from "@/components/ui/loading";
import { useI18n } from "@/lib/i18n";
import { lazyWithPreload } from "@/lib/lazy-with-preload";
import { useStaffQuestionCopy } from "@/features/questions/staff-question-copy";
import { usePushRenew, useStaffUnread } from "./adapters/inbox";

export type InboxProps = { projectId: Id<"projects">; projectKey: string; openTicket: (id: Id<"tickets">, section?: "reply", note?: string) => void; /** Without a notice: the LINE page, where the suggestions wait. */
  openNotice: (id?: string) => void; openReports: () => void };

const InboxItems = lazyWithPreload(() => import("./ticket-inbox-items").then(module => module.InboxItems));

// Loads beside the workspace: it takes taps on a notification in this tab, and says who is at this browser now.
// Outside the component: the React Compiler cannot read an import inside one.
const pushDevice = () => import("./push-device");
const keepPushDevice = (renew: (endpoint: string) => Promise<unknown>) => void pushDevice().then(push => push.keepDevice(renew)).catch(() => undefined);

/** The staff inbox: one row per Ticket, with the number of unread ones on its button. */
export function TicketInbox(props: InboxProps) {
  const unread = useStaffUnread(props.projectId);
  const [open, setOpen] = useState(false);
  // Something new is likely to be opened next.
  useEffect(() => { if (unread) void InboxItems.preload(); }, [unread]);
  const { t, language } = useI18n();
  const renew = usePushRenew();
  useEffect(() => keepPushDevice(endpoint => renew({ endpoint, language })), [renew, language]);
  const copy = useStaffQuestionCopy();
  const name = unread ? `${t("ticketInbox")}, ${copy.unreadCount(unread)}` : t("ticketInbox");
  return <>
    <Button variant="outline" className="relative px-3 sm:px-4" aria-haspopup="dialog" hint={name}
      aria-label={name} onPointerEnter={InboxItems.preload} onFocus={InboxItems.preload} onClick={() => setOpen(true)}>
      <Inbox aria-hidden /><span className="hidden lg:inline">{t("ticketInbox")}</span>
      {/* Drawn by CSS, so the number is not read as part of the button's words; the name says it in full. */}
      {unread > 0 && <span aria-hidden data-count={unread >= 10 ? "9+" : unread} className="absolute -end-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-xs font-semibold leading-none tabular-nums text-primary-foreground before:content-[attr(data-count)]" />}
    </Button>
    <Dialog open={open} onOpenChange={setOpen} title={t("ticketInbox")} description={props.projectKey} mobileFullScreen>
      {open && <InboxItems fallback={<Loading rows={3} />} {...props} onClose={() => setOpen(false)} />}
    </Dialog>
  </>;
}
