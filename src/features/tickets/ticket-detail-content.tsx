import { Archive, ArrowRight, CalendarDays, ChevronDown, Ellipsis, FileCode2, Flag, History, ListPlus, MessageCircleQuestion, Paperclip, Pencil, RotateCcw, StickyNote, Users } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AgainMark } from "@/components/again-mark";
import { AnnotationList, DescriptionWithTags } from "@/components/annotation-notes";
import { MediaThumbs } from "@/components/media-thumbs";
import type { MediaViewerHandle } from "@/components/media-viewer";
import { TicketStatusDot, TicketStatusMark } from "@/components/ticket-status-mark";
import { statuses, statusMeta } from "@/components/ticket-status";
import { TicketTagEditor } from "@/components/ticket-tag-editor";
import { TicketTagList } from "@/components/ticket-tags";
import { TicketUrgency } from "@/components/ticket-urgency";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { customerReplied, TicketCustomerReply } from "@/components/ticket-customer-reply";
import { Button, buttonVariants, IconButton } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Disclosure, DisclosureRow } from "@/components/ui/disclosure";
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { HintTrigger } from "@/components/ui/hint";
import { Loading } from "@/components/ui/loading";
import { Notice } from "@/components/ui/notice";
import { Spinner } from "@/components/ui/spinner";
import { localizeError, useCopy, useI18n } from "@/lib/i18n";
import { lazyWithPreload } from "@/lib/lazy-with-preload";
import { mediaUxCopy } from "@/lib/media-ux-copy";
import { fetchPhoto } from "@/lib/small-picture";
import { planWaits, staffTicketActions } from "@/lib/staff-ticket-queue";
import { type Annotation, isActiveAnnotation, type Ticket, type TicketStatus } from "@/lib/types";
import { cn } from "@/lib/utils";
import { formatTicketNumber } from "../../../shared/ticket-numbers";
import type { MessageEvidenceInput } from "../../../shared/ticket-evidence";
import { TicketAssignment, TicketAssignmentButton } from "@/features/routing/ticket-assignment";
import type { AvailableMessageEvidence } from "./chat/message-evidence";
import { LinkedText } from "./chat/message-text";
import { TicketConversation } from "./ticket-conversation";
import { ClosingLines } from "./closing-lines";
import { LastChange } from "./last-change-line";
import { DetailEdit } from "./ticket-detail-edit";
import { useTicketReplyDraft } from "./reply-draft";
import { TicketAgreement } from "./ticket-agreement";
import { TicketHistory } from "./ticket-history";
import { filesMissedCopy } from "./files-missed-copy";
import { useTicketOperations } from "./use-ticket-operations";
import { TicketUrgencyEdit, type UrgencyEditHandle } from "./ticket-urgency-edit";
import { useExplorerCopy } from "@/lib/explorer-copy";
import { useStepCopy } from "@/lib/step-copy";
import { formatRelativeTime } from "@/lib/relative-time";
import { useStaffCopy } from "@/lib/staff-copy";
import { useCustomersCopy } from "@/features/customers/customers-copy";
import { bangkokDay, shortDay } from "../../../shared/planned-day";
import { TicketDayEdit, type DayEditHandle } from "./ticket-day-edit";
import { useMinute } from "@/lib/use-minute";
import type { PanelProps } from "./ticket-detail-panel";
import { useNewestPage } from "@/features/pages/adapters/pages";
import { PageAhead } from "@/features/pages/page-ahead";
import { KindControl } from "@/features/quotes/kind-control";
import { RequestPanel } from "@/features/quotes/request-panel";
import { StaffAsks } from "@/features/questions/staff-asks";
import { StaffTicketRead } from "./staff-ticket-read";
import { urgencyBand } from "@/lib/urgency-score";

const MediaViewer = lazyWithPreload(() => import("@/components/media-viewer").then(module => module.MediaViewer));
// Staff only: neither these nor their words travel with a customer's screens.
const TicketSame = lazy(() => import("@/features/same/ticket-same").then(module => ({ default: module.TicketSame })));
const SameButton = lazy(() => import("@/features/same/ticket-same").then(module => ({ default: module.SameButton })));
const TicketSteps = lazy(() => import("@/features/steps/ticket-steps").then(module => ({ default: module.TicketSteps })));
const TicketCustomerDialog = lazy(() => import("@/features/customers/screens").then(module => ({ default: module.TicketCustomerDialog })));
const TicketPages = lazy(() => import("./ticket-pages").then(module => ({ default: module.TicketPages })));

export function DetailContent(props: PanelProps & { ticket: Ticket; heading: string; onViewerChange: (handle: MediaViewerHandle | null) => void }) {
  const { t, language, formatDate } = useI18n();
  const { ticket, initialSection, onClose, onViewerChange } = props;
  const viewer = useRef<MediaViewerHandle | null>(null);
  const operations = useTicketOperations();
  const staffCopy = useStaffCopy();
  const missedCopy = useCopy(filesMissedCopy);
  const explorerCopy = useExplorerCopy();
  const stepCopy = useStepCopy();
  const today = bangkokDay(useMinute());
  const [planning, setPlanning] = useState(false);
  const archived = ticket.lifecycle === "archived";
  const number = formatTicketNumber(ticket.ticketNumber, ticket.projectKey);
  const primary = staffTicketActions[ticket.status];
  const [edit, setEdit] = useState<"content" | "urgency" | "day" | null>(null);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const customers = useCustomersCopy();
  const [choosing, setChoosing] = useState(false);
  const [mediaOpen, setMediaOpen] = useState(initialSection === "media");
  const [mediaIndex, setMediaIndex] = useState(0);
  const firstFile = ticket.media.at(0);
  const firstType = firstFile?.type, firstUrl = firstFile?.url;
  useEffect(() => {
    if (firstType === undefined || firstUrl === undefined) return;
    let open = true;
    void MediaViewer.preload().then(() => { if (open) fetchPhoto({ type: firstType, url: firstUrl }); });
    return () => { open = false; };
  }, [firstType, firstUrl]);
  const [evidenceRequest, setEvidenceRequest] = useState<{ item: MessageEvidenceInput; nonce: number } | null>(null);
  const mediaButton = useRef<HTMLButtonElement>(null);
  const pendingPin = useRef<Annotation | null>(null);
  const annotations = (ticket.annotations ?? []).filter(isActiveAnnotation);
  const deleted = (ticket.annotations ?? []).filter(note => !isActiveAnnotation(note));
  const editButton = useRef<HTMLButtonElement>(null);
  const urgencyButton = useRef<HTMLButtonElement>(null);
  const urgencyForm = useRef<UrgencyEditHandle>(null);
  const statusPressed = useRef(false);
  const dayButton = useRef<HTMLButtonElement>(null);
  const dayForm = useRef<DayEditHandle>(null);
  // Opened to write to a quiet chat. Once the cursor is there, a later change does not pull it back.
  const [replyWanted, setReplyWanted] = useState(initialSection === "reply");
  useEffect(() => { if (initialSection === "reply") setReplyWanted(true); }, [initialSection]);
  const replyDraft = useTicketReplyDraft(ticket._id, ticket.projectId);
  const quoteUnlocked = useSyncExternalStore(replyDraft.subscribe, replyDraft.canQuote);
  // An archived Ticket opens no pages.
  const openPage = archived ? undefined : props.onOpenPage;
  const newest = useNewestPage(ticket._id, openPage !== undefined);
  const canQuoteEvidence = ticket.hasCustomerOwner && !archived && ticket.status !== "done" && quoteUnlocked;

  useEffect(() => {
    if (initialSection === "media") {
      setMediaOpen(true);
      mediaButton.current?.focus({ preventScroll: true });
      mediaButton.current?.scrollIntoView({ block: "start" });
    }
  }, [initialSection]);

  // The pressed status button can go with the old status. The keyboard then waits at the title, not on the opposite action.
  useEffect(() => {
    if (!statusPressed.current) return;
    statusPressed.current = false;
    if (!document.activeElement || document.activeElement === document.body) document.getElementById(props.heading)?.focus({ preventScroll: true });
  }, [ticket.status, props.heading]);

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

  /** A typed score or day that is not saved yet is asked about first. */
  async function changeEdit(next: typeof edit) {
    const open = edit === "urgency" ? urgencyForm : edit === "day" ? dayForm : null;
    if (await open?.current?.canLeave() !== false) setEdit(next);
  }

  function finishEdit() {
    const trigger = edit === "content" ? editButton : edit === "day" ? dayButton : urgencyButton;
    setEdit(null);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  }

  async function changeLifecycle() {
    if (busy) return;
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
    {edit === "content" ? null : ticket.description ? <DescriptionWithTags text={ticket.description} annotations={annotations} onFocus={focusPin} renderText={part => <LinkedText text={part} />} />
      // Files can say it all, so only a Ticket with neither is called empty.
      : !ticket.media.length && <p className="text-sm text-muted-foreground">{t("noDescription")}</p>}
    {!!ticket.filesMissed && <p className="flex items-center gap-1 text-xs text-muted-foreground"><Paperclip aria-hidden className="size-3.5" />{missedCopy.filesMissed(ticket.filesMissed)}</p>}
  </>;

  // Only an issue with something written down in LINE asks for it.
  const agreement = ticket.agreed && <TicketAgreement key={ticket._id} ticketId={ticket._id} reference={number} staff canChange={!archived}
    returnFocus={() => document.getElementById(props.heading)} />;

  const urgencyText = ticket.urgencyScore === undefined ? explorerCopy.bands.unscored
    : `${explorerCopy.bands[urgencyBand(ticket.urgencyScore)]} · ${ticket.urgencyScore}`;
  const urgencyControl = <Button type="button" ref={urgencyButton} size="sm" variant="ghost" className="px-1.5 text-muted-foreground" aria-label={`${t("detailUrgency")} · ${urgencyText}`}
    hint={t("detailUrgency")} aria-expanded={edit === "urgency"} disabled={edit === "content"} onClick={() => void changeEdit(edit === "urgency" ? null : "urgency")}>
    {ticket.urgencyScore === undefined ? <><Flag aria-hidden />{explorerCopy.bands.unscored}</> : <TicketUrgency score={ticket.urgencyScore} />}
  </Button>;
  const done = ticket.status === "done";
  const day = ticket.plannedFor, passed = day !== undefined && day < today;
  const dayControl = !done && <Button type="button" ref={dayButton} size="sm" variant="ghost" hint={staffCopy.readyDay} aria-expanded={edit === "day"} disabled={edit === "content"}
    className={cn("px-1.5", passed ? "text-tone-red" : "text-muted-foreground")} onClick={() => void changeEdit(edit === "day" ? null : "day")}>
    <CalendarDays aria-hidden />{day === undefined ? staffCopy.setDay : (passed ? staffCopy.wasDue : staffCopy.readyOn)(shortDay(day, language))}
  </Button>;
  const customerName = ticket.customer ? [ticket.customer.name, ticket.customer.person].filter(Boolean).join(" · ") : customers.noCustomer;
  const customerControl = <Button type="button" data-customer-of={ticket._id} size="sm" variant="ghost" wrap className={cn("min-w-0 px-1.5", !ticket.customer && "text-muted-foreground")} hint={customers.changeCustomer}
    aria-label={`${customers.customer} · ${customerName}`} aria-haspopup="dialog" onClick={() => setChoosing(true)}>
    <Users aria-hidden className="text-muted-foreground" /><span className="min-w-0 [overflow-wrap:anywhere]">{customerName}</span>
  </Button>;
  const moveOn = () => {
    if (props.statusBusy) return;
    statusPressed.current = true;
    props.onMove(ticket._id, primary.status);
  };
  const facts = archived ? <>
    <span className="me-2 inline-flex min-h-control-sm items-center gap-1.5 text-control font-medium"><Archive aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      {t("archivedOn", { date: formatDate(ticket.archivedAt ?? ticket.updatedAt) })}</span>
    <TicketStatusMark status={ticket.status} />
    <span className="inline-flex min-w-0 items-center gap-1.5 px-1.5 text-control"><Users aria-hidden className="size-4 shrink-0 text-muted-foreground" /><span className="min-w-0 [overflow-wrap:anywhere]">{customerName}</span></span>
  </> : <>
    {/* On phones the two status controls keep their own line. */}
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-1.5 max-sm:w-full">
      <StatusMenu status={ticket.status} busy={props.statusBusy} number={number} onSelect={status => props.onMove(ticket._id, status)} />
      {/* A plan that waits has its own "Approve and start", so the page never shows two ways to begin.
          While the customer has the next step or a form is open, moving on is possible but not the obvious thing to do.
          A Request that is not agreed yet has its own next step below.
          After Resolve the filled button leads to the next Ticket, and Reopen is a button of its own: a second Enter never undoes the work. */}
      {!planWaits(ticket) && <div className="flex min-w-0 flex-wrap items-center justify-end gap-1.5">
        {done && <Button variant="outline" aria-disabled={props.statusBusy || undefined} className={busyControl} aria-label={t(primary.label) + " · " + number} onClick={moveOn}>{t(primary.label)}</Button>}
        {(!done || props.onNext) && <Button key="next" variant={edit || !done && ticket.needs || ticket.status === "waiting" && !customerReplied(ticket) ? "outline" : "default"}
          aria-disabled={!done && props.statusBusy || undefined} className={busyControl} aria-label={done ? undefined : t(primary.label) + " · " + number}
          onClick={done ? props.onNext : moveOn}>{done ? t("detailNext") : t(primary.label)}<ArrowRight aria-hidden className="max-sm:hidden" /></Button>}
      </div>}
    </div>
    {customerControl}
    <KindControl key={ticket._id} ticket={ticket} />
    {urgencyControl}
    {dayControl}
    <TicketAssignmentButton ticket={ticket} open={assigning} onToggle={() => setAssigning(!assigning)} />
  </>;

  // A full-screen dialog on a phone leaves room to scroll the last action above a notice; the pages have their own.
  return <div className={cn("min-w-0 space-y-2.5 [overflow-wrap:anywhere]", !props.inline && "max-sm:pb-20")}>
    <header className="flex min-w-0 items-start gap-1">
      <h2 id={props.heading} tabIndex={-1} className="min-w-0 flex-1 text-lg font-semibold leading-6 tracking-tight">{ticket.title}</h2>
      {/* A 44 px button overlaps the space around this 24 px line instead of stretching it. */}
      {!archived && edit !== "content" && <div className="flex h-6 shrink-0 items-center">
        <IconButton size="sm" className="text-muted-foreground" ref={editButton} onClick={() => void changeEdit("content")} label={t("edit")}><Pencil /></IconButton>
      </div>}
    </header>
    <TicketOpened ticket={ticket} />
    <Suspense fallback={null}><TicketSame key={ticket._id} ticket={ticket} onOpenTicket={props.onOpenTicket} /></Suspense>
    {!archived && edit === "content" && <DetailEdit item={ticket} staff operations={operations} onClose={finishEdit} />}
    {!archived && <StaffTicketRead key={ticket._id} id={ticket._id} />}
    <StaffAsks ticket={ticket} facts={facts} lastChange={!archived && <LastChange ticket={ticket} returnFocus={() => document.getElementById(props.heading)} />}>
      {!archived && props.statusRecovery}
      {!archived && edit === "urgency" && <TicketUrgencyEdit ref={urgencyForm} item={ticket} operations={operations} onClose={finishEdit} />}
      {!archived && !done && edit === "day" && <TicketDayEdit ref={dayForm} item={ticket} operations={operations} onClose={finishEdit} />}
      <TicketAssignment ticket={ticket} open={assigning} />
      {!archived && ticket.kind === "request" && <RequestPanel key={ticket._id} ticket={ticket} onResolve={props.onResolve} />}
      {/* What was done the last time is read before anything else, so nobody has to look for it. */}
      {!!ticket.cameBack && !done && !archived && <ClosingLines ticketId={ticket._id} labels={staffCopy} last={language === "th" ? "ครั้งก่อน" : "Last time"} />}
      <div className="space-y-1.5">{description}</div>
      {agreement}
      {ticket.status === "done" && !archived && <ClosingLines ticketId={ticket._id} labels={staffCopy} />}
    </StaffAsks>
    {(ticket.steps || planning) && <Suspense fallback={<Loading rows={1} />}><TicketSteps ticket={ticket} /></Suspense>}
    {archived ? <div className="space-y-1">
      <Button disabled={busy} onClick={changeLifecycle}><RotateCcw />{busy ? staffCopy.restoring : t("restore")}</Button>
      {error && <Notice>{error}</Notice>}
    </div> : <TicketConversation ticket={ticket} onOpenPage={openPage} onOpenMedia={openThreadMedia} onOpenEvidence={openThreadEvidence} evidenceRequest={evidenceRequest}
      focusReply={replyWanted} onReplyFocused={() => setReplyWanted(false)} note={props.note} />}
    <div className="border-t pt-1.5">
      {ticket.media.length > 0 && <Disclosure summaryRef={mediaButton} icon={<Paperclip aria-hidden />} title={t("detailMedia", { count: ticket.media.length })}
        aside={!mediaOpen && <>
          {annotations.length > 0 && <span className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-normal text-muted-foreground"><StickyNote aria-hidden className="size-3.5" />{mediaUxCopy(language).noteCount(annotations.length)}</span>}
          <MediaThumbs media={ticket.media} />
        </>}
        open={mediaOpen} onOpenChange={open => {
          // The viewer may still hold an unsaved note, so it decides whether the section can close.
          if (!open && viewer.current) viewer.current.requestClose(() => setMediaOpen(false));
          else setMediaOpen(open);
        }}>
        {mediaOpen && <>
          <MediaViewer fallback={<Loading />} ref={handle => {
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
        </>}
      </Disclosure>}
      <DisclosureRow className="-mx-2" parts={[
        { id: "pages", title: t("pagesTitle"), icon: <FileCode2 aria-hidden />, content: <div className="px-2"><Suspense fallback={<Loading />}><TicketPages ticket={ticket} staff onOpenPage={props.onOpenPage} /></Suspense></div> },
        { id: "history", title: t("detailHistory"), icon: <History aria-hidden />, content: <div className="px-2">
          <TicketHistory key={ticket._id} id={ticket._id} staff agreed={ticket.agreed} origin={ticket.origin} createdAt={ticket.createdAt} />
        </div> },
        ...(archived ? [] : [{ id: "more", title: t("detailActions"), icon: <Ellipsis aria-hidden />, content: <div className="space-y-3 px-2">
          <Disclosure lazy title={t("ticketTags")}><TicketTagEditor item={ticket} /></Disclosure>
          <Button type="button" variant="outline" disabled={busy} className="text-destructive" onClick={() => setConfirming(true)}>{t("archiveAction")}</Button>
          {error && <Notice>{error}</Notice>}
        </div> }]),
      ]}>
        {!archived && !ticket.steps && !planning && ticket.status !== "done" && <Button type="button" variant="ghost" size="sm" className="text-muted-foreground"
          hint={stepCopy.addSteps} onClick={() => setPlanning(true)}><ListPlus aria-hidden />{stepCopy.steps}</Button>}
        {!archived && !ticket.same && <Suspense fallback={null}><SameButton key={ticket._id} ticket={ticket} /></Suspense>}
      </DisclosureRow>
    </div>
    {choosing && <Suspense fallback={null}><TicketCustomerDialog ticket={ticket} onClose={() => setChoosing(false)} onShowCustomer={props.onShowCustomer} /></Suspense>}
    {newest && <PageAhead key={newest.pageId} ticketId={ticket._id} pageId={newest.pageId} />}
    <AlertDialog open={confirming} onOpenChange={setConfirming} title={staffCopy.archiveTitle(number)}
      description={t("archiveConfirm")} confirmLabel={t("archiveAction")}
      onConfirm={() => {
        if (viewer.current) viewer.current.requestClose(() => { void changeLifecycle(); });
        else void changeLifecycle();
      }} />
  </div>;
}

/** Who opened the Ticket and how long ago, and whether the customer had the last word. The exact dates are in its history. */
function TicketOpened({ ticket }: { ticket: Ticket }) {
  const { language, formatDate } = useI18n();
  const copy = useStaffCopy(), customers = useCustomersCopy();
  const now = useMinute();
  return <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground"><span>
    {copy.origin[ticket.origin]}{ticket.createdVia ? ` ${copy.via[ticket.createdVia]}` : ""}{ticket.toldVia ? `, ${customers.how[ticket.toldVia]}` : ""}
    {" · "}<time dateTime={new Date(ticket.createdAt).toISOString()} title={formatDate(ticket.createdAt)}>{formatRelativeTime(ticket.createdAt, now, language)}</time></span>
    {/* The status can still say "Waiting for customer" when the answer is here. */}
    <TicketCustomerReply item={ticket} />
    <AgainMark times={ticket.cameBack} />
  </p>;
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
      className={cn(buttonVariants({ variant: "outline" }), "ps-3 pe-2.5 data-[popup-open]:border-primary/60", busyControl)}>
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
