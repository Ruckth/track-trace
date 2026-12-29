import { ArrowLeft } from "lucide-react";
import { useEffect, useEffectEvent, useId, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import type { Id } from "@convex/_generated/dataModel";
import type { MediaViewerHandle } from "@/components/media-viewer";
import { Button, IconButton } from "@/components/ui/button";
import { Loading } from "@/components/ui/loading";
import { Notice } from "@/components/ui/notice";
import { useI18n } from "@/lib/i18n";
import { lazyWithPreload } from "@/lib/lazy-with-preload";
import type { Ticket } from "@/lib/types";
import { formatTicketNumber, parseTicketReference } from "../../../shared/ticket-numbers";
import { TicketListNotice } from "./ticket-list-notice";
import type { DetailSection } from "./use-workspace-navigation";

/** The chat and its bar. A list needs none of it, so it downloads after the list is on screen, or straight away when the address already names an issue. */
const CustomerIssue = lazyWithPreload(() => import("./chat/customer-issue").then(module => module.CustomerIssue));
const IssueBar = lazyWithPreload(() => import("./chat/customer-issue").then(module => module.IssueBar));
export const preloadCustomerIssue = () => Promise.all([CustomerIssue.preload(), IssueBar.preload()]);

export type CustomerIssueProps = {
  ticket: Ticket | null | undefined; ticketId: string | null;
  onClose: () => void;
  inResults?: boolean;
  /** What lies over the chat, from the address. */
  section?: DetailSection | null;
  onOpenSection: (section: DetailSection) => void; onCloseSection: () => void;
  /** Opens a question set over this issue. */
  onOpenAsk?: (askId: string) => void;
  /** After an answer: the next issue that waits, at its question when it has one. */
  onOpenNext?: (ticketId: Id<"tickets">, askId?: string) => void;
  /** Opened to write the reply the team asked for. */
  focusReply?: boolean; onReplyFocused?: () => void;
  /** Something else lies over all of it, so nobody reads the messages now. */
  behind?: boolean;
  /** Opens a template page over this issue. */
  onOpenPage?: (pageId: Id<"ticketPages">) => void;
  /** An open page. Inside, so closing it never closes the issue too. */
  overlay?: ReactNode;
};

/** An open issue: its bar, the messages, and the box to answer in. On a phone it fills the screen above the keyboard. */
export function CustomerIssuePanel(props: CustomerIssueProps & { onArchiveRequest: (ticket: Ticket) => Promise<void> }) {
  const { t } = useI18n();
  const { ticket, ticketId, section, focusReply } = props;
  const panel = useRef<HTMLElement>(null);
  const viewer = useRef<MediaViewerHandle>(null);
  const heading = useId();
  // The issue and the code that shows it load side by side.
  useEffect(() => {
    if (!ticketId) return;
    void preloadCustomerIssue();
  }, [ticketId]);
  // What opens over the chat, and a reply to write, take the focus themselves.
  const arrive = useEffectEvent(() => { if (!section && !focusReply) panel.current?.focus({ preventScroll: true }); });
  useEffect(() => { if (ticketId) arrive(); }, [ticketId]);

  /** The issue somebody looks for a word in, and the place of its field. */
  const [findIn, setFindIn] = useState<string>();
  const [slot, setSlot] = useState<HTMLElement | null>(null);

  /** A note that is not saved yet is asked about first. */
  const leave = (action: () => void) => viewer.current ? viewer.current.requestClose(action) : action();
  const close = () => leave(props.onClose);
  if (!ticketId) return null;
  const asked = ticket === null ? parseTicketReference(ticketId) : null;
  const covered = Boolean(ticket && section);
  const finding = findIn === ticketId;
  // At once, so the keyboard of a phone opens with the tap.
  const find = ticket && ticket.lifecycle === "active" && ticket.hasCustomerOwner ? () => flushSync(() => setFindIn(ticketId)) : undefined;
  function endFind() {
    flushSync(() => setFindIn(undefined));
    const buttons = panel.current?.querySelectorAll<HTMLElement>("[data-issue-find], [data-issue-details]");
    [...buttons ?? []].find(button => button.getClientRects().length)?.focus({ preventScroll: true });
  }
  return <section id="customer-ticket-detail" data-chat tabIndex={-1} ref={panel} aria-label={ticket ? finding ? ticket.title : undefined : t("ticket")} aria-labelledby={ticket && !finding ? heading : undefined}
    onKeyDown={event => {
      // One key, and only while the focus is in the chat: people who speak to their computer can press it by accident. "ฝ" is the same key on a Thai keyboard.
      if ((event.key === "/" || event.key === "ฝ") && find && !finding && !covered && !event.defaultPrevented && !event.altKey && !event.ctrlKey && !event.metaKey
        && !(event.target as Element).closest("input, textarea, select, [contenteditable], [role=dialog], [role=alertdialog], [role=menu]")) {
        event.preventDefault();
        find();
        return;
      }
      if (event.key !== "Escape" || event.defaultPrevented || (event.target as Element).closest("[role=dialog], [role=alertdialog]")) return;
      event.stopPropagation();
      if (finding) endFind();
      else close();
    }}
    className="relative flex min-w-0 flex-col bg-background outline-none [overflow-wrap:anywhere] max-lg:fixed max-lg:inset-x-0 max-lg:top-[var(--visible-top,0px)] max-lg:z-20 max-lg:h-[var(--visible-height,100dvh)] lg:h-full">
    <nav aria-label={t("ticket")} inert={covered && !finding} className="flex min-h-[max(3rem,calc(var(--control)+.5rem))] shrink-0 items-center gap-1 border-b px-1 pt-[env(safe-area-inset-top)] sm:px-2 lg:ps-6">
      {finding ? <div ref={setSlot} className="flex min-w-0 flex-1 items-center gap-1" /> : <>
      {/* On a computer the list stands beside it, so this shows only for the keyboard. */}
      <IconButton className="lg:sr-only lg:focus-visible:not-sr-only" onClick={close} label={t("detailBack")}><ArrowLeft /></IconButton>
      {ticket && <IssueBar ticket={ticket} heading={heading} onFind={find} onOpenSection={props.onOpenSection}
        fallback={<h2 id={heading} className="min-w-0 flex-1 truncate text-sm font-semibold">{ticket.title}</h2>} />}
      </>}
    </nav>
    {ticket ? <>
      <TicketListNotice key={`notice-${ticketId}`} className="shrink-0 border-b px-3 py-1 sm:px-4 lg:ps-6" inResults={props.inResults} archived={ticket.lifecycle === "archived"} />
      <CustomerIssue key={ticket._id} {...props} ticket={ticket} covered={covered} heading={heading} finding={finding && slot ? { slot, onClose: endFind } : undefined} onFind={find} onCloseSection={() => leave(props.onCloseSection)}
        onViewerChange={handle => { viewer.current = handle; }} onArchive={() => new Promise<void>(done => leave(() => { void props.onArchiveRequest(ticket).finally(done); }))}
        fallback={<div className="flex-1 px-3 pt-3"><Loading rows={3} /></div>} />
      {props.overlay}
    </> : <div className="p-3">{ticket === null ? <Notice action={<Button size="sm" onClick={close}>{t("yourTickets")}</Button>}>
      {asked && `${formatTicketNumber(asked.ticketNumber, asked.projectKey)} · `}{t("ticketMissing")}
    </Notice> : <Loading rows={2} />}</div>}
  </section>;
}
