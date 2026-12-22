import { ArrowLeft, ArrowRight, Maximize2, Minimize2, ChevronDown, ChevronLeft, ChevronRight, LockKeyhole, Paperclip, Pencil, RotateCcw } from "lucide-react";
import { lazy, Suspense, useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { Id } from "@convex/_generated/dataModel";
import { AnnotationList, DescriptionWithTags } from "@/components/annotation-notes";
import type { MediaViewerHandle } from "@/components/media-viewer";
import { TicketStatusDot, TicketStatusMark } from "@/components/ticket-status-mark";
import { statuses, statusMeta } from "@/components/ticket-status";
import { TicketTagEditor } from "@/components/ticket-tag-editor";
import { TicketTagList } from "@/components/ticket-tags";
import { TicketUrgency } from "@/components/ticket-urgency";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { Button, IconButton } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Disclosure } from "@/components/ui/disclosure";
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { HintTrigger } from "@/components/ui/hint";
import { Loading } from "@/components/ui/loading";
import { Notice } from "@/components/ui/notice";
import { Spinner } from "@/components/ui/spinner";
import { Surface } from "@/components/ui/surface";
import { localizeError, useI18n } from "@/lib/i18n";
import { staffTicketActions } from "@/lib/staff-ticket-queue";
import { type Annotation, isActiveAnnotation, type Ticket, type TicketStatus } from "@/lib/types";
import { cn } from "@/lib/utils";
import { formatTicketNumber } from "../../../shared/ticket-numbers";
import type { MessageEvidenceInput } from "../../../shared/ticket-evidence";
import { TicketAssignment, TicketAssignmentFacts } from "@/features/routing/ticket-assignment";
import { TicketConversation, type AvailableMessageEvidence } from "./ticket-conversation";
import { DetailEdit } from "./ticket-detail-edit";
import { useTicketReplyDraft } from "./reply-drafts";
import { TicketHistory } from "./ticket-history";
import { useTicketOperations } from "./use-ticket-operations";
import { TicketReferenceCopy } from "./ticket-reference-copy";
import { TicketUrgencyEdit } from "./ticket-urgency-edit";
import { useExplorerCopy } from "@/lib/explorer-copy";
import { useStaffCopy } from "@/lib/staff-copy";
import { IssueAsks } from "@/features/questions/issue-asks";
import { customerStateKeys, customerStateMark } from "./customer-ticket-row";
import { customerTicketState } from "../../../shared/ticket-state";
import { StaffAsks } from "@/features/questions/staff-asks";
import { StaffTicketRead } from "./ticket-inbox";
import { urgencyBand } from "@/lib/urgency-score";

const MediaViewer = lazy(() => import("@/components/media-viewer").then(module => ({ default: module.MediaViewer })));
const TicketPages = lazy(() => import("./ticket-pages").then(module => ({ default: module.TicketPages })));
const customerProgress = {
  new: "statusNextNew", acknowledged: "statusNextAcknowledged", in_progress: "statusNextInProgress",
  waiting: "statusNextWaiting", done: "statusNextDone",
} as const;

export type DetailNavigation = {
  onClose: () => void;
  onPrevious?: () => void;
  onNext?: () => void;
  inline?: boolean;
  focusMode?: boolean;
  onToggleFocus?: () => void;
  inResults?: boolean;
  initialSection?: "summary" | "media" | null;
  /** Customer only: opens a question set over this issue. */
  onOpenAsk?: (askId: string) => void;
  /** Customer only: opened to write the reply the team asked for. */
  focusReply?: boolean;
  onReplyFocused?: () => void;
};
export type StaffDetailActions = {
  statusBusy?: boolean;
  statusRecovery?: ReactNode;
  onMove: (id: Id<"tickets">, status: TicketStatus) => void;
  onArchive: (id: Id<"tickets">) => Promise<void>;
  /** Resolves false when the restore outcome is unconfirmed; the Ticket then stays open. */
  onRestore?: (id: Id<"tickets">) => Promise<boolean | void>;
};
type RoleActions = ({ role: "staff" } & StaffDetailActions) | { role: "customer"; onArchiveRequest: (ticket: Ticket) => void };
type PanelProps = DetailNavigation & RoleActions & {
  ticket: Ticket | null | undefined; ticketId: string | null;
};

export function TicketDetailPanel(props: PanelProps) {
  const { t } = useI18n();
  const { ticket, ticketId, onPrevious, onNext, onToggleFocus, inline, initialSection } = props;
  const panel = useRef<HTMLElement>(null);
  const viewer = useRef<MediaViewerHandle>(null);
  const heading = useId();
  useEffect(() => {
    if (ticketId && inline && initialSection !== "media") panel.current?.focus();
  }, [ticketId, inline, initialSection]);

  function navigate(action: () => void) {
    if (viewer.current) viewer.current.requestClose(action);
    else action();
  }
  const close = () => navigate(props.onClose);
  if (!ticketId) return null;
  const title = ticket ? formatTicketNumber(ticket.ticketNumber, ticket.projectKey) : t("ticket");
  const navigation = <nav aria-label={t("ticket")} className="flex flex-wrap items-center justify-between gap-1 border-b border-border/50 pb-2">
    {inline && <Button type="button" variant="ghost" className="px-2" onClick={close}><ArrowLeft />{t("detailBack")}</Button>}
    <div className="ml-auto flex flex-wrap gap-1">
      {onToggleFocus && <Button type="button" variant="ghost" className="hidden px-2 lg:inline-flex" aria-pressed={props.focusMode} onClick={() => navigate(onToggleFocus)}>
        {props.focusMode ? <Minimize2 aria-hidden /> : <Maximize2 aria-hidden />}{t("queueFocus")}
      </Button>}
      <IconButton disabled={!onPrevious} onClick={onPrevious && (() => navigate(onPrevious))} label={t("detailPrevious")}><ChevronLeft /></IconButton>
      <IconButton disabled={!onNext} onClick={onNext && (() => navigate(onNext))} label={t("detailNext")}><ChevronRight /></IconButton>
    </div>
  </nav>;
  const content = <>
    {navigation}
    {ticket && <TicketListNotice key={`notice-${ticketId}`} inResults={props.inResults} archived={ticket.lifecycle === "archived"} />}
    {ticket ? <DetailContent key={ticket._id} {...props} ticket={ticket} onViewerChange={handle => { viewer.current = handle; }} heading={heading} />
      : ticket === undefined ? <Loading rows={2} /> : <Notice>{t("ticketMissing")}</Notice>}
  </>;
  if (inline) return <section id={props.role === "customer" ? "customer-ticket-detail" : "staff-ticket-detail"} tabIndex={-1} ref={panel} onKeyDown={event => {
    if (event.key === "Escape" && !event.defaultPrevented && !(event.target as Element).closest("[role=dialog], [role=alertdialog]")) {
      event.stopPropagation();
      close();
    }
  }} aria-label={ticket ? undefined : t("ticket")} aria-labelledby={ticket ? heading : undefined}
    className="aurora-ticket min-w-0 space-y-3 p-3 outline-none focus-visible:ring-2 focus-visible:ring-ring sm:p-5">{content}</section>;
  return <Dialog open mobileFullScreen placement={props.focusMode ? "fullscreen" : "side"} onOpenChange={open => { if (!open) close(); }} title={title}>{content}</Dialog>;
}

function TicketListNotice({ inResults, archived }: { inResults?: boolean; archived: boolean }) {
  const { t } = useI18n();
  const [wasListed, setWasListed] = useState(inResults === true);
  useEffect(() => { if (inResults) setWasListed(true); }, [inResults]);
  const leftResults = wasListed && inResults === false;
  return <div role="status" aria-live="polite" className={leftResults ? undefined : "sr-only"}>
    {leftResults && <Notice tone="info" role={undefined}>{t(archived ? "detailArchivedOutsideResults" : "detailLeftResults")}</Notice>}
  </div>;
}

function DetailContent(props: PanelProps & { ticket: Ticket; heading: string; onViewerChange: (handle: MediaViewerHandle | null) => void }) {
  const { t, formatDate } = useI18n();
  const { ticket, initialSection, onClose, onViewerChange } = props;
  const viewer = useRef<MediaViewerHandle | null>(null);
  const operations = useTicketOperations();
  const staffCopy = useStaffCopy();
  const explorerCopy = useExplorerCopy();
  const staff = props.role === "staff";
  const archived = ticket.lifecycle === "archived";
  const number = formatTicketNumber(ticket.ticketNumber, ticket.projectKey);
  const meta = statusMeta(ticket.status);
  const primary = staffTicketActions[ticket.status];
  const [edit, setEdit] = useState<"content" | "urgency" | null>(null);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [mediaOpen, setMediaOpen] = useState(initialSection === "media");
  const [mediaIndex, setMediaIndex] = useState(0);
  const [evidenceRequest, setEvidenceRequest] = useState<{ item: MessageEvidenceInput; nonce: number } | null>(null);
  const mediaButton = useRef<HTMLButtonElement>(null);
  const pendingPin = useRef<Annotation | null>(null);
  const annotations = (ticket.annotations ?? []).filter(isActiveAnnotation);
  const deleted = (ticket.annotations ?? []).filter(note => !isActiveAnnotation(note));
  const editButton = useRef<HTMLButtonElement>(null);
  const urgencyButton = useRef<HTMLButtonElement>(null);
  const replyDraft = useTicketReplyDraft(ticket._id, ticket.projectId);
  const quoteUnlocked = useSyncExternalStore(replyDraft.owner.subscribe, replyDraft.canQuote);
  const canQuoteEvidence = ticket.hasCustomerOwner && !archived && ticket.status !== "done" && quoteUnlocked;

  useEffect(() => {
    if (initialSection === "media") {
      setMediaOpen(true);
      mediaButton.current?.focus({ preventScroll: true });
      mediaButton.current?.scrollIntoView({ block: "start" });
    }
  }, [initialSection]);

  function openThreadMedia(key: string) {
    const index = ticket.media.findIndex(file => file.key === key);
    if (index < 0) return;
    setMediaIndex(index);
    setMediaOpen(true);
    if (viewer.current) viewer.current.focusMedia(index);
    requestAnimationFrame(() => {
      mediaButton.current?.focus({ preventScroll: true });
      mediaButton.current?.scrollIntoView({ block: "start" });
    });
  }

  function focusPin(note: Annotation) {
    setMediaIndex(note.mediaIndex);
    setMediaOpen(true);
    mediaButton.current?.scrollIntoView({ block: "start" });
    if (viewer.current) viewer.current.focusAnnotation(note);
    else pendingPin.current = note;
  }

  function openThreadEvidence(evidence: AvailableMessageEvidence) {
    if (evidence.kind === "media") {
      openThreadMedia(evidence.mediaKey);
      return;
    }
    const note = annotations.find(item => item.id === evidence.annotationId);
    if (note) focusPin(note);
    else openThreadMedia(evidence.mediaKey);
  }

  function quoteEvidence(item: MessageEvidenceInput) {
    if (!canQuoteEvidence || !replyDraft.canQuote()) return;
    setEvidenceRequest(previous => ({ item, nonce: (previous?.nonce ?? 0) + 1 }));
  }

  function finishEdit() {
    const trigger = edit === "content" ? editButton : urgencyButton;
    setEdit(null);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }

  async function changeLifecycle() {
    if (props.role !== "staff" || busy) return;
    setBusy(true);
    setError("");
    let done = false;
    try {
      if (archived) {
        if (props.onRestore) {
          if (await props.onRestore(ticket._id) !== false) done = true;
        } else {
          await operations.restore(ticket);
          done = true;
        }
      } else {
        await props.onArchive(ticket._id);
        done = true;
      }
    } catch (err) { setError(localizeError(err, t)); }
    setBusy(false);
    if (done && !props.inline) onClose();
  }

  const description = <>
    <TicketTagList tags={ticket.tags} />
    {archived && <p className="text-sm font-medium">{t("archivedOn", { date: formatDate(ticket.archivedAt ?? ticket.updatedAt) })}</p>}
    {ticket.description ? <DescriptionWithTags text={ticket.description} annotations={annotations} onFocus={focusPin} />
      : <p className="text-sm text-muted-foreground">{t("noDescription")}</p>}
  </>;

  const urgencyText = ticket.urgencyScore === undefined ? explorerCopy.bands.unscored
    : `${explorerCopy.bands[urgencyBand(ticket.urgencyScore)]} · ${ticket.urgencyScore}`;
  const customerState = customerTicketState(ticket);
  const statusLabel = t(staff ? meta.labelKey : customerStateKeys[customerState]);
  const statusBadge = <TicketStatusMark status={staff ? ticket.status : customerStateMark(customerState, ticket.status)}
    label={statusLabel} className="min-h-control-sm" />;
  // With a question on top a line about who works next would contradict it; "Fixed" already says it all.
  const asking = Boolean(ticket.openAsks?.length) || ticket.status === "done";

  return <div className="min-w-0 space-y-3 [overflow-wrap:anywhere]">
    <header className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <TicketReferenceCopy reference={number} />
        {/* On phones staff actions keep their own line, so a longer status name never moves the title. */}
        <div className={cn("flex min-w-0 flex-wrap items-center gap-1.5", props.role === "staff" && !archived
          ? "w-full justify-between sm:ms-auto sm:w-auto sm:justify-end" : "ms-auto justify-end")}>
          {props.role === "staff" && !archived ? <>
            <StatusMenu status={ticket.status} busy={props.statusBusy} number={number} onSelect={status => props.onMove(ticket._id, status)} />
            <Button aria-disabled={props.statusBusy || undefined} className={busyControl} aria-label={t(primary.label) + " · " + number} onClick={() => {
              if (!props.statusBusy) props.onMove(ticket._id, primary.status);
            }}>{t(primary.label)}<ArrowRight aria-hidden className="max-sm:hidden" /></Button>
          </> : statusBadge}
        </div>
      </div>
      <h2 id={props.heading} tabIndex={-1} className="text-lg font-semibold leading-snug tracking-tight">{ticket.title}</h2>
      {!staff && !archived && <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-muted-foreground">
        {!asking && <p className="text-sm">{t(ticket.status === "waiting" && ticket.latestReply?.answeredCustomerRequest && !ticket.latestReply.awaitingCustomer
          ? "detailCustomerWaiting" : customerProgress[ticket.status])}</p>}
        <span className="inline-flex items-center gap-1 text-xs"><LockKeyhole className="size-3" aria-hidden />{t("threadPrivate")}</span>
      </div>}
      {staff && description}
      {props.role === "staff" && !archived && <>
        {props.statusRecovery}
        <div className="flex flex-wrap items-end gap-x-5 gap-y-1">
          <dl className="contents text-control">
            <div>
              <dt className="text-xs text-muted-foreground">{explorerCopy.urgency}</dt>
              <dd><Button type="button" ref={urgencyButton} size="sm" variant="ghost" className="-ms-1.5 gap-1.5 px-1.5" aria-label={`${t("detailUrgency")} · ${urgencyText}`}
                onClick={() => setEdit("urgency")}>
                <TicketUrgency labelled score={ticket.urgencyScore} /><Pencil aria-hidden className="text-muted-foreground" />
              </Button></dd>
            </div>
            <TicketAssignmentFacts ticket={ticket} />
          </dl>
          <Button type="button" size="sm" variant="ghost" className="ms-auto" ref={editButton} onClick={() => setEdit("content")}><Pencil aria-hidden />{t("edit")}</Button>
        </div>
        {edit === "content" && <DetailEdit item={ticket} mode={edit} staff operations={operations} onClose={finishEdit} />}
        {edit === "urgency" && <TicketUrgencyEdit item={ticket} operations={operations} onClose={finishEdit} />}
      </>}
    </header>
    {!staff && !archived && props.onOpenAsk && <IssueAsks ticket={ticket} onOpenAsk={props.onOpenAsk} />}
    {!staff && <TicketConversation ticket={ticket} role="customer" onOpenMedia={openThreadMedia} onOpenEvidence={openThreadEvidence} evidenceRequest={evidenceRequest}
      onOpenAsk={props.onOpenAsk} focusReply={props.focusReply} onReplyFocused={props.onReplyFocused}>{description}</TicketConversation>}
    {error && !staff && <Notice>{error}</Notice>}
    {archived ? staff && <div className="space-y-1">
      <Button disabled={busy} onClick={changeLifecycle}><RotateCcw />{busy ? staffCopy.restoring : t("restore")}</Button>
      {error && <Notice>{error}</Notice>}
    </div> : <>
      {!staff && (edit === "content"
        ? <><h3 className="text-sm font-semibold">{t("editTicket")}</h3>
          <DetailEdit item={ticket} mode={edit} staff={false} operations={operations} onClose={finishEdit} /></>
        : <Button type="button" variant="outline" ref={editButton} onClick={() => setEdit("content")}><Pencil aria-hidden />{t("editTicket")}</Button>)}
      {staff && <StaffTicketRead key={ticket._id} id={ticket._id} />}
      {staff && <StaffAsks ticket={ticket} />}
      {staff && <TicketAssignment ticket={ticket} />}
      {staff && <TicketConversation ticket={ticket} role="staff" onOpenMedia={openThreadMedia} onOpenEvidence={openThreadEvidence} evidenceRequest={evidenceRequest} />}
    </>}
    {staff && archived && <TicketAssignment ticket={ticket} />}
    <Surface level="list" className="px-3">
      {ticket.media.length > 0 && <Disclosure summaryRef={mediaButton} icon={<Paperclip aria-hidden />} title={t("detailMedia", { count: ticket.media.length })}
        open={mediaOpen} onOpenChange={open => {
          // The viewer may still hold an unsaved note, so it decides whether the section can close.
          if (!open && viewer.current) viewer.current.requestClose(() => setMediaOpen(false));
          else setMediaOpen(open);
        }}>
        {mediaOpen && <Suspense fallback={<Loading />}>
          <MediaViewer ref={handle => {
            viewer.current = handle;
            onViewerChange(handle);
            if (handle && pendingPin.current) { handle.focusAnnotation(pendingPin.current); pendingPin.current = null; }
          }} media={ticket.media} initialIndex={mediaIndex} annotations={annotations} readOnly={archived}
            onQuoteMedia={canQuoteEvidence ? index => { const file = ticket.media[index]; if (file) quoteEvidence({ kind: "media", mediaKey: file.key }); } : undefined}
            onQuoteAnnotation={canQuoteEvidence ? note => quoteEvidence({ kind: "annotation", annotationId: note.id }) : undefined}
            onCreateAnnotation={async input => { await operations.addAnnotation(ticket, input); }}
            onUpdateAnnotation={async input => { await operations.updateAnnotation(ticket, input); }}
            onDeleteAnnotation={id => operations.removeAnnotation(ticket, id)} />
          <AnnotationList annotations={annotations} deletedAnnotations={deleted} readOnly={archived} onFocus={focusPin}
            onQuote={canQuoteEvidence ? note => quoteEvidence({ kind: "annotation", annotationId: note.id }) : undefined}
            onUpdate={async (annotationId, text) => { await operations.updateAnnotation(ticket, { annotationId, text }); }}
            onDelete={id => operations.removeAnnotation(ticket, id)} onRestore={id => operations.restoreAnnotation(ticket, id)} />
        </Suspense>}
      </Disclosure>}
      <Disclosure lazy title={t("pagesTitle")}><Suspense fallback={<Loading />}>
        <TicketPages ticket={ticket} staff={staff} />
      </Suspense></Disclosure>
      <TicketHistory key={ticket._id} id={ticket._id} staff={staff} />
      {!archived && <Disclosure lazy title={t("detailActions")}>
        <div className="space-y-4">
          {props.role === "staff" && <Disclosure lazy title={t("ticketTags")}><TicketTagEditor item={ticket} /></Disclosure>}
          <Button type="button" variant="outline" disabled={busy || (!staff && edit === "content")} className="text-destructive" onClick={() => {
            if (props.role === "staff") setConfirming(true);
            else {
              const request = () => props.onArchiveRequest(ticket);
              if (viewer.current) viewer.current.requestClose(request);
              else request();
            }
          }}>{t("archive")}</Button>
          {staff && error && <Notice>{error}</Notice>}
        </div>
      </Disclosure>}
    </Surface>
    <footer className="px-1 text-xs leading-5 text-muted-foreground">
      {staff && <>{staffCopy.origin[ticket.origin]}{ticket.createdVia ? ` ${staffCopy.via[ticket.createdVia]}` : ""} · </>}
      {t("createdAt", { date: formatDate(ticket.createdAt) })} · {t("updatedOn", { date: formatDate(ticket.updatedAt) })}
    </footer>
    {staff && <AlertDialog open={confirming} onOpenChange={setConfirming} title={staffCopy.archiveTitle(number)}
      description={t("archiveConfirm")} confirmLabel={t("archive")}
      onConfirm={() => {
        if (viewer.current) viewer.current.requestClose(() => { void changeLifecycle(); });
        else void changeLifecycle();
      }} />}
  </div>;
}

/** Keep the busy controls focusable. The handlers block writes while aria-disabled announces the state. */
const busyControl = "aria-disabled:cursor-progress aria-disabled:opacity-60";

/** Staff status popup: every workflow state, current one checked. Moves go
 * through the caller so busy, conflict and undo rules stay shared. */
function StatusMenu({ status, busy, number, onSelect }: { status: TicketStatus; busy?: boolean; number: string; onSelect: (status: TicketStatus) => void }) {
  const { t } = useI18n();
  const label = t(statusMeta(status).labelKey);
  return <DropdownMenu onOpenChange={(open, details) => { if (open && busy) details.cancel(); }}>
    <HintTrigger hint={t("detailStatus")} render={<DropdownMenuTrigger aria-disabled={busy || undefined} aria-label={`${t("detailStatus")} · ${label} · ${number}`}
      className={cn("aurora-control inline-flex min-h-control items-center gap-1.5 rounded-full ps-3 pe-2.5 transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring data-[popup-open]:border-primary/60", busyControl)}>
      <TicketStatusMark status={status} />
      {busy ? <Spinner aria-hidden className="text-muted-foreground" /> : <ChevronDown aria-hidden className="size-4 text-muted-foreground" />}
    </DropdownMenuTrigger>} />
    <DropdownMenuContent align="end" className="w-60">
      <DropdownMenuRadioGroup value={status} onValueChange={value => {
        const next = statuses.find(option => option.value === value);
        if (next && next.value !== status && !busy) onSelect(next.value);
      }}>
        <DropdownMenuLabel>{t("detailStatus")}</DropdownMenuLabel>
        {statuses.map(option => <DropdownMenuRadioItem key={option.value} value={option.value} closeOnClick>
          <TicketStatusDot status={option.value} />{t(option.labelKey)}
        </DropdownMenuRadioItem>)}
      </DropdownMenuRadioGroup>
    </DropdownMenuContent>
  </DropdownMenu>;
}
