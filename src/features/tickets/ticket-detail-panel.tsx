import { ArrowLeft, Maximize2, Minimize2, ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { Id } from "@convex/_generated/dataModel";
import type { MediaViewerHandle } from "@/components/media-viewer";
import { Button, IconButton } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Loading } from "@/components/ui/loading";
import { Notice } from "@/components/ui/notice";
import { lazyWithPreload } from "@/lib/lazy-with-preload";
import { useI18n } from "@/lib/i18n";
import { type Ticket, type TicketStatus } from "@/lib/types";
import { cn } from "@/lib/utils";
import { formatTicketNumber, parseTicketReference } from "../../../shared/ticket-numbers";
import { TicketReferenceCopy } from "./ticket-reference-copy";

/**
 * Everything below the title bar. A list needs none of it, so it downloads after
 * the list is on screen, or straight away when the address already names a Ticket.
 */
const DetailContent = lazyWithPreload(() => import("./ticket-detail-content").then(module => module.DetailContent));
const CustomerStatus = lazyWithPreload(() => import("./ticket-detail-content").then(module => module.CustomerStatus));
export const preloadTicketDetail = () => Promise.all([DetailContent.preload(), CustomerStatus.preload()]);

export type DetailNavigation = {
  onClose: () => void;
  onPrevious?: () => void;
  onNext?: () => void;
  inline?: boolean;
  focusMode?: boolean;
  onToggleFocus?: () => void;
  inResults?: boolean;
  initialSection?: "summary" | "media" | "reply" | null;
  /** Customer only: opens a question set over this issue. */
  onOpenAsk?: (askId: string) => void;
  /** Customer only: opened to write the reply the team asked for. */
  focusReply?: boolean;
  onReplyFocused?: () => void;
  /** Opens a template page over this Ticket. */
  onOpenPage?: (pageId: Id<"ticketPages">) => void;
  /** What lies over this Ticket, such as an open page. Inside, so closing it never closes the Ticket too. */
  overlay?: ReactNode;
};
export type StaffDetailActions = {
  statusBusy?: boolean;
  statusRecovery?: ReactNode;
  onMove: (id: Id<"tickets">, status: TicketStatus) => void;
  onArchive: (id: Id<"tickets">) => Promise<void>;
  /** Resolves false when the restore outcome is unconfirmed; the Ticket then stays open. */
  onRestore?: (id: Id<"tickets">) => Promise<boolean | void>;
};
type RoleActions = ({ role: "staff" } & StaffDetailActions) | { role: "customer"; onArchiveRequest: (ticket: Ticket) => Promise<void> };
export type PanelProps = DetailNavigation & RoleActions & {
  ticket: Ticket | null | undefined; ticketId: string | null;
};

export function TicketDetailPanel(props: PanelProps) {
  const { t } = useI18n();
  const { ticket, ticketId, onPrevious, onNext, onToggleFocus, inline, initialSection } = props;
  const panel = useRef<HTMLElement>(null);
  const viewer = useRef<MediaViewerHandle>(null);
  const heading = useId();
  // The Ticket and the code that shows it load side by side.
  useEffect(() => { if (ticketId) void preloadTicketDetail(); }, [ticketId]);
  useEffect(() => {
    if (ticketId && inline && initialSection !== "media" && initialSection !== "reply") panel.current?.focus();
  }, [ticketId, inline, initialSection]);

  function navigate(action: () => void) {
    if (viewer.current) viewer.current.requestClose(action);
    else action();
  }
  const close = () => navigate(props.onClose);
  if (!ticketId) return null;
  const missing = ticket === null;
  const asked = missing ? parseTicketReference(ticketId) : null;
  const reference = ticket ? formatTicketNumber(ticket.ticketNumber, ticket.projectKey) : undefined;
  // Customers have their list beside this, or one step back; staff walk through a queue.
  const tools = missing ? null : props.role === "staff" ? <>
    {onToggleFocus && <IconButton className="hidden lg:inline-flex" aria-pressed={props.focusMode} onClick={() => navigate(onToggleFocus)} label={t("queueFocus")}>
      {props.focusMode ? <Minimize2 /> : <Maximize2 />}
    </IconButton>}
    <IconButton disabled={!onPrevious} onClick={onPrevious && (() => navigate(onPrevious))} label={t("detailPrevious")}><ChevronLeft /></IconButton>
    <IconButton disabled={!onNext} onClick={onNext && (() => navigate(onNext))} label={t("detailNext")}><ChevronRight /></IconButton>
  </> : ticket && <CustomerStatus ticket={ticket} fallback={null} />;
  const content = <>
    {ticket && <TicketListNotice key={`notice-${ticketId}`} inResults={props.inResults} archived={ticket.lifecycle === "archived"} />}
    {ticket ? <DetailContent key={ticket._id} {...props} onNext={onNext && (() => navigate(onNext))} ticket={ticket} onViewerChange={handle => { viewer.current = handle; }} heading={heading} fallback={<Loading rows={2} />} />
      : !missing ? <Loading rows={2} /> : <Notice action={<Button size="sm" onClick={close}>{t(props.role === "staff" ? "detailBack" : "yourTickets")}</Button>}>
        {asked && `${formatTicketNumber(asked.ticketNumber, asked.projectKey)} · `}{t("ticketMissing")}
      </Notice>}
    {ticket && props.overlay}
  </>;
  if (inline) return <section id={props.role === "customer" ? "customer-ticket-detail" : "staff-ticket-detail"} tabIndex={-1} ref={panel} onKeyDown={event => {
    if (event.key === "Escape" && !event.defaultPrevented && !(event.target as Element).closest("[role=dialog], [role=alertdialog]")) {
      event.stopPropagation();
      close();
    }
  }} aria-label={ticket ? undefined : t("ticket")} aria-labelledby={ticket ? heading : undefined}
    className={cn("min-w-0 space-y-2 rounded outline-none sm:focus-visible:outline-2 sm:focus-visible:outline-offset-8 sm:focus-visible:outline-ring max-sm:-mx-3 max-sm:-mt-3 max-sm:px-3 lg:[&:not(:only-child)]:border-s lg:[&:not(:only-child)]:ps-5", missing ? "max-sm:pt-3" : "max-sm:pt-0")}>
    {/* On phones this is the page's only bar, so it stays in reach. A missing Ticket has its own way back. */}
    {!missing && <nav aria-label={t("ticket")} className="flex min-w-0 flex-wrap items-center gap-x-1 max-sm:sticky max-sm:top-0 max-sm:z-10 max-sm:-mx-3 max-sm:border-b max-sm:border-border max-sm:bg-background max-sm:px-3">
      <IconButton className="-ms-2" onClick={close} label={t("detailBack")}><ArrowLeft /></IconButton>
      {reference && <TicketReferenceCopy reference={reference} />}
      <div className="ms-auto flex items-center">{tools}</div>
    </nav>}
    {content}
  </section>;
  return <Dialog open mobileFullScreen placement={props.focusMode ? "fullscreen" : "side"} onOpenChange={open => { if (!open) close(); }} title={reference ?? t("ticket")}
    actions={<>{reference && <TicketReferenceCopy iconOnly reference={reference} />}{tools}</>}>{content}</Dialog>;
}

function TicketListNotice({ inResults, archived }: { inResults?: boolean; archived: boolean }) {
  const { t } = useI18n();
  const [wasListed, setWasListed] = useState(inResults === true);
  useEffect(() => { if (inResults) setWasListed(true); }, [inResults]);
  const leftResults = wasListed && inResults === false;
  // An archived Ticket shows its date and Restore, so there the news is for screen readers only.
  return <p role="status" aria-live="polite" className={leftResults && !archived ? "text-xs text-muted-foreground" : "sr-only"}>
    {leftResults && t(archived ? "detailArchivedOutsideResults" : "detailLeftResults")}
  </p>;
}
