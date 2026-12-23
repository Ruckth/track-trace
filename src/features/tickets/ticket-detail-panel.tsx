import { Archive, ArrowLeft, ArrowRight, Maximize2, Minimize2, ChevronDown, ChevronLeft, ChevronRight, Ellipsis, FileCode2, Flag, History, ListPlus, MessageCircleQuestion, Paperclip, Pencil, RotateCcw } from "lucide-react";
import { lazy, Suspense, useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { Id } from "@convex/_generated/dataModel";
import { AnnotationList, DescriptionWithTags } from "@/components/annotation-notes";
import { MediaThumbs } from "@/components/media-thumbs";
import type { MediaViewerHandle } from "@/components/media-viewer";
import { TicketStatusDot, TicketStatusMark } from "@/components/ticket-status-mark";
import { statuses, statusMeta } from "@/components/ticket-status";
import { TicketTagEditor } from "@/components/ticket-tag-editor";
import { TicketTagList } from "@/components/ticket-tags";
import { TicketUrgency } from "@/components/ticket-urgency";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { customerReplied } from "@/components/ticket-customer-reply";
import { Button, IconButton } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Dialog } from "@/components/ui/dialog";
import { Disclosure, DisclosureRow } from "@/components/ui/disclosure";
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { HintTrigger } from "@/components/ui/hint";
import { Loading } from "@/components/ui/loading";
import { Notice } from "@/components/ui/notice";
import { Spinner } from "@/components/ui/spinner";
import { localizeError, useI18n } from "@/lib/i18n";
import { staffTicketActions } from "@/lib/staff-ticket-queue";
import { type Annotation, isActiveAnnotation, type Ticket, type TicketStatus } from "@/lib/types";
import { cn } from "@/lib/utils";
import { formatTicketNumber } from "../../../shared/ticket-numbers";
import type { MessageEvidenceInput } from "../../../shared/ticket-evidence";
import { TicketAssignment, TicketAssignmentButton } from "@/features/routing/ticket-assignment";
import { TicketConversation, type AvailableMessageEvidence } from "./ticket-conversation";
import { LastChangeLine } from "./last-change-line";
import { DetailEdit } from "./ticket-detail-edit";
import { useTicketReplyDraft } from "./reply-drafts";
import { TicketHistory } from "./ticket-history";
import { useTicketOperations } from "./use-ticket-operations";
import { TicketReferenceCopy } from "./ticket-reference-copy";
import { TicketUrgencyEdit } from "./ticket-urgency-edit";
import { useExplorerCopy } from "@/lib/explorer-copy";
import { useStepCopy } from "@/lib/step-copy";
import { useStaffCopy } from "@/lib/staff-copy";
import { IssueAsks } from "@/features/questions/issue-asks";
import { customerStateKeys, customerStateMark } from "./customer-ticket-row";
import { customerTicketState } from "../../../shared/ticket-state";
import { StaffAsks } from "@/features/questions/staff-asks";
import { StaffTicketRead } from "./ticket-inbox";
import { urgencyBand } from "@/lib/urgency-score";

const MediaViewer = lazy(() => import("@/components/media-viewer").then(module => ({ default: module.MediaViewer })));
const TicketSteps = lazy(() => import("@/features/steps/ticket-steps").then(module => ({ default: module.TicketSteps })));
const TicketPages = lazy(() => import("./ticket-pages").then(module => ({ default: module.TicketPages })));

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
type RoleActions = ({ role: "staff" } & StaffDetailActions) | { role: "customer"; onArchiveRequest: (ticket: Ticket) => Promise<void> };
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
  const reference = ticket ? formatTicketNumber(ticket.ticketNumber, ticket.projectKey) : undefined;
  // Customers have their list beside this, or one step back; staff walk through a queue.
  const tools = props.role === "staff" ? <>
    {onToggleFocus && <IconButton className="hidden lg:inline-flex" aria-pressed={props.focusMode} onClick={() => navigate(onToggleFocus)} label={t("queueFocus")}>
      {props.focusMode ? <Minimize2 /> : <Maximize2 />}
    </IconButton>}
    <IconButton disabled={!onPrevious} onClick={onPrevious && (() => navigate(onPrevious))} label={t("detailPrevious")}><ChevronLeft /></IconButton>
    <IconButton disabled={!onNext} onClick={onNext && (() => navigate(onNext))} label={t("detailNext")}><ChevronRight /></IconButton>
  </> : ticket && <CustomerStatus ticket={ticket} />;
  const content = <>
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
    className="aurora-ticket min-w-0 space-y-2 p-3 pt-1.5 outline-none focus-visible:ring-inset focus-visible:ring-ring sm:focus-visible:ring-2 max-sm:-mx-3 max-sm:-mt-3 max-sm:rounded-none max-sm:border-x-0 max-sm:border-t-0 max-sm:pt-0 sm:px-5 sm:pb-5 sm:pt-3">
    {/* On phones this is the page's only bar, so it stays in reach. */}
    <nav aria-label={t("ticket")} className="flex min-w-0 flex-wrap items-center gap-x-1 max-sm:sticky max-sm:top-0 max-sm:z-10 max-sm:-mx-3 max-sm:border-b max-sm:border-border/60 max-sm:bg-card max-sm:px-3">
      <IconButton className="-ms-2" onClick={close} label={t("detailBack")}><ArrowLeft /></IconButton>
      {reference && <TicketReferenceCopy reference={reference} />}
      <div className="ms-auto flex items-center">{tools}</div>
    </nav>
    {content}
  </section>;
  return <Dialog open mobileFullScreen placement={props.focusMode ? "fullscreen" : "side"} onOpenChange={open => { if (!open) close(); }} title={reference ?? t("ticket")}
    actions={<>{reference && <TicketReferenceCopy iconOnly reference={reference} />}{tools}</>}>{content}</Dialog>;
}

/** What the state means for the customer, in the words of their list. */
function CustomerStatus({ ticket }: { ticket: Ticket }) {
  const { t } = useI18n();
  const state = customerTicketState(ticket);
  if (state === "your_turn") return <Chip tone="primary" icon={MessageCircleQuestion}>{t(customerStateKeys[state])}</Chip>;
  return <TicketStatusMark status={customerStateMark(state, ticket.status)} label={t(customerStateKeys[state])} />;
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
  const { s: stepCopy } = useStepCopy();
  const [planning, setPlanning] = useState(false);
  const staff = props.role === "staff";
  const archived = ticket.lifecycle === "archived";
  const number = formatTicketNumber(ticket.ticketNumber, ticket.projectKey);
  const primary = staffTicketActions[ticket.status];
  const [edit, setEdit] = useState<"content" | "urgency" | null>(null);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [assigning, setAssigning] = useState(false);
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
  const quoteUnlocked = useSyncExternalStore(replyDraft.subscribe, replyDraft.canQuote);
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
  const urgencyControl = <Button type="button" ref={urgencyButton} size="sm" variant="ghost" className="px-1.5 text-muted-foreground" aria-label={`${t("detailUrgency")} · ${urgencyText}`}
    hint={t("detailUrgency")} aria-expanded={edit === "urgency"} disabled={edit === "content"} onClick={() => setEdit(edit === "urgency" ? null : "urgency")}>
    {ticket.urgencyScore === undefined ? <><Flag aria-hidden />{explorerCopy.bands.unscored}</> : <TicketUrgency score={ticket.urgencyScore} />}
  </Button>;
  const planWaits = Boolean(ticket.steps && !ticket.steps.approved && ticket.steps.total) && ticket.status !== "done";
  const facts = props.role === "staff" && (archived ? <TicketStatusMark status={ticket.status} className="min-h-control-sm" /> : <>
    {/* On phones the two status controls keep their own line. */}
    <div className="flex min-w-0 items-center justify-between gap-1.5 max-sm:w-full">
      <StatusMenu status={ticket.status} busy={props.statusBusy} number={number} onSelect={status => props.onMove(ticket._id, status)} />
      {/* A plan that waits has its own "Approve and start", so the page never shows two ways to begin.
          While the customer has the next step, moving on is possible but not the obvious thing to do. */}
      {!planWaits && <Button variant={ticket.status === "waiting" && !customerReplied(ticket) ? "outline" : "default"} aria-disabled={props.statusBusy || undefined} className={busyControl} aria-label={t(primary.label) + " · " + number} onClick={() => {
        if (!props.statusBusy) props.onMove(ticket._id, primary.status);
      }}>{t(primary.label)}<ArrowRight aria-hidden className="max-sm:hidden" /></Button>}
    </div>
    {urgencyControl}
    <TicketAssignmentButton ticket={ticket} open={assigning} onToggle={() => setAssigning(!assigning)} />
  </>);

  return <div className="min-w-0 space-y-2.5 [overflow-wrap:anywhere]">
    <header className="flex min-w-0 items-start gap-1">
      <h2 id={props.heading} tabIndex={-1} className="min-w-0 flex-1 text-lg font-semibold leading-6 tracking-tight">{ticket.title}</h2>
      {/* A 44 px button overlaps the space around this 24 px line instead of stretching it. */}
      {!archived && edit !== "content" && <div className="flex h-6 shrink-0 items-center">
        <IconButton size="sm" className="text-muted-foreground" ref={editButton} onClick={() => setEdit("content")} label={t(staff ? "edit" : "editTicket")}><Pencil /></IconButton>
      </div>}
    </header>
    {!archived && edit === "content" && <DetailEdit item={ticket} staff={staff} operations={operations} onClose={finishEdit} />}
    {props.role === "staff" ? <>
      {!archived && <StaffTicketRead key={ticket._id} id={ticket._id} />}
      <StaffAsks ticket={ticket} facts={facts}>
        {!archived && <LastChangeLine ticket={ticket} returnFocus={() => document.getElementById(props.heading)} />}
        {!archived && props.statusRecovery}
        {!archived && edit === "urgency" && <TicketUrgencyEdit item={ticket} operations={operations} onClose={finishEdit} />}
        <TicketAssignment ticket={ticket} open={assigning} />
        <div className="space-y-1.5">{description}</div>
      </StaffAsks>
      {(ticket.steps || planning) && <Suspense fallback={<Loading rows={1} />}><TicketSteps ticket={ticket} /></Suspense>}
      {archived ? <div className="space-y-1">
        <Button disabled={busy} onClick={changeLifecycle}><RotateCcw />{busy ? staffCopy.restoring : t("restore")}</Button>
        {error && <Notice>{error}</Notice>}
      </div> : <TicketConversation ticket={ticket} role="staff" onOpenMedia={openThreadMedia} onOpenEvidence={openThreadEvidence} evidenceRequest={evidenceRequest} />}
    </> : <>
      {!archived && props.onOpenAsk && <IssueAsks ticket={ticket} onOpenAsk={props.onOpenAsk} />}
      <TicketConversation ticket={ticket} role="customer" onOpenMedia={openThreadMedia} onOpenEvidence={openThreadEvidence} evidenceRequest={evidenceRequest}
        onOpenAsk={props.onOpenAsk} focusReply={props.focusReply} onReplyFocused={props.onReplyFocused}>{description}</TicketConversation>
    </>}
    <div className="border-t border-border/60 pt-1.5">
      {ticket.media.length > 0 && <Disclosure summaryRef={mediaButton} icon={<Paperclip aria-hidden />} title={t("detailMedia", { count: ticket.media.length })}
        aside={!mediaOpen && <MediaThumbs media={ticket.media} />}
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
      <DisclosureRow className="-mx-2" parts={[
        { id: "pages", title: t("pagesTitle"), icon: <FileCode2 aria-hidden />, content: <div className="px-2"><Suspense fallback={<Loading />}><TicketPages ticket={ticket} staff={staff} /></Suspense></div> },
        { id: "history", title: t("detailHistory"), icon: <History aria-hidden />, content: <div className="space-y-2 px-2">
          <p className="text-xs text-muted-foreground">
            {staff ? <>{staffCopy.origin[ticket.origin]}{ticket.createdVia ? ` ${staffCopy.via[ticket.createdVia]}` : ""}</> : t("threadPrivate")}
            {" · "}{t("createdAt", { date: formatDate(ticket.createdAt) })} · {t("updatedOn", { date: formatDate(ticket.updatedAt) })}
          </p>
          <TicketHistory key={ticket._id} id={ticket._id} staff={staff} />
        </div> },
        ...(archived || !staff ? [] : [{ id: "more", title: t("detailActions"), icon: <Ellipsis aria-hidden />, content: <div className="space-y-3 px-2">
          <Disclosure lazy title={t("ticketTags")}><TicketTagEditor item={ticket} /></Disclosure>
          <Button type="button" variant="outline" disabled={busy} className="text-destructive" onClick={() => setConfirming(true)}>{t("archive")}</Button>
          {error && <Notice>{error}</Notice>}
        </div> }]),
      ]}>
        {staff && !archived && !ticket.steps && !planning && ticket.status !== "done" && <Button type="button" variant="ghost" size="sm" className="text-muted-foreground"
          hint={stepCopy.addSteps} onClick={() => setPlanning(true)}><ListPlus aria-hidden />{stepCopy.steps}</Button>}
        {props.role === "customer" && !archived && <Button type="button" variant="ghost" size="sm" className="text-muted-foreground" busy={busy} disabled={edit === "content"} onClick={() => {
          const request = () => {
            if (busy) return;
            setBusy(true);
            void props.onArchiveRequest(ticket).finally(() => setBusy(false));
          };
          if (viewer.current) viewer.current.requestClose(request);
          else request();
        }}><Archive aria-hidden />{t("archive")}</Button>}
      </DisclosureRow>
    </div>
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
    <DropdownMenuContent align="start" className="w-60">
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
