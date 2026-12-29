import { Archive, Images, Info, MessageCircleQuestion, Search } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { DescriptionWithTags } from "@/components/annotation-notes";
import { TicketStatusMark } from "@/components/ticket-status-mark";
import { Button, IconButton } from "@/components/ui/button";
import { Loading } from "@/components/ui/loading";
import type { MediaViewerHandle } from "@/components/media-viewer";
import { useNewestPage } from "@/features/pages/adapters/pages";
import { PageAhead } from "@/features/pages/page-ahead";
import { useReading } from "@/features/questions/adapters/customer-asks";
import { useI18n } from "@/lib/i18n";
import { lazyWithPreload } from "@/lib/lazy-with-preload";
import { fetchPhoto } from "@/lib/small-picture";
import { type Annotation, isActiveAnnotation, type Ticket } from "@/lib/types";
import { useMinute } from "@/lib/use-minute";
import { cn } from "@/lib/utils";
import { bangkokDay, dayName } from "../../../../shared/planned-day";
import type { MessageEvidenceInput } from "../../../../shared/ticket-evidence";
import { formatTicketNumber } from "../../../../shared/ticket-numbers";
import { customerTicketState } from "../../../../shared/ticket-state";
import type { CustomerIssueProps } from "../customer-issue-panel";
import { customerStateKey, customerStateKeys, customerStateMark } from "../customer-ticket-row";
import { useTicketReplyDraft } from "../reply-draft";
import { TicketAgreement } from "../ticket-agreement";
import type { DetailSection } from "../use-workspace-navigation";
import { useChatCopy } from "./chat-copy";
import { CustomerChat, preloadFind } from "./customer-chat";
import type { AvailableMessageEvidence } from "./message-evidence";
import { LinkedText, MessageText } from "./message-text";
import type { PhotoTarget } from "./photo-dialog";

const IssueDetails = lazyWithPreload(() => import("./issue-details").then(module => module.IssueDetails));
const PhotoDialog = lazyWithPreload(() => import("./photo-dialog").then(module => module.PhotoDialog));

/** What the bar of an open issue says beside Back: the topic, how far it is, and the two ways to more. */
export function IssueBar({ ticket, heading, onFind, onOpenSection }: { ticket: Ticket; heading: string; onFind?: () => void; onOpenSection: (section: DetailSection) => void }) {
  const copy = useChatCopy();
  return <>
    <div className="min-w-0 flex-1 py-1">
      <h2 id={heading} tabIndex={-1} className="truncate text-sm font-semibold leading-5 outline-none">{ticket.title}</h2>
      <IssueState ticket={ticket} />
    </div>
    {/* A phone has room for two, so there it is in the details. */}
    {onFind && <IconButton label={copy.find} className="finger:hidden" data-issue-find onClick={onFind}><Search aria-hidden /></IconButton>}
    {ticket.media.length > 0 && <IconButton label={copy.photos} onClick={() => onOpenSection("media")}><Images aria-hidden /></IconButton>}
    <IconButton label={copy.details} data-issue-details onClick={() => onOpenSection("details")}><Info aria-hidden /></IconButton>
  </>;
}

/** Sent, being worked on, fixed: the bar shows how far it is, the words beside it say what to do, and by when it is ready. */
function IssueState({ ticket }: { ticket: Ticket }) {
  const { t, language } = useI18n();
  const today = bangkokDay(useMinute());
  const state = customerTicketState(ticket);
  const reached = ticket.status === "done" ? 3 : ticket.status === "new" ? 1 : 2;
  const day = ticket.status === "done" || ticket.lifecycle !== "active" ? undefined : ticket.plannedFor;
  return <p className="flex min-w-0 items-center gap-2 text-xs leading-4">
    <span aria-hidden data-slot="state-bar" className={cn("flex shrink-0 gap-0.5", reached === 3 ? "text-tone-emerald" : "text-primary")}>
      {[1, 2, 3].map(step => <span key={step} className={cn("h-1.5 w-3.5 rounded-full forced-colors:[forced-color-adjust:none]",
        step <= reached ? "bg-current forced-colors:bg-[Highlight]" : "bg-muted-foreground/25 forced-colors:bg-[GrayText]")} />)}
    </span>
    {state === "your_turn" ? <span className="inline-flex shrink-0 items-center gap-1 font-semibold text-primary"><MessageCircleQuestion aria-hidden className="size-3.5" />{t(customerStateKeys[state])}</span>
      : <TicketStatusMark className="shrink-0 text-xs" status={customerStateMark(state, ticket.status)} label={t(customerStateKey(state, ticket.declined))} />}
    {day !== undefined && <span className="min-w-0 truncate text-muted-foreground">{t(day < today ? "wasPlannedFor" : "plannedFor", { day: dayName(day, language) })}</span>}
  </p>;
}

/** An issue as its customer reads it: the chat, and over it the details or a photo. */
export function CustomerIssue({ ticket, covered, heading, section, finding, onFind, onOpenSection, onCloseSection, onOpenAsk, onOpenNext, onOpenPage, focusReply, onReplyFocused, behind = false, onViewerChange, onArchive }: Omit<CustomerIssueProps, "ticket" | "ticketId" | "onClose" | "inResults" | "overlay"> & {
  ticket: Ticket; covered: boolean; heading: string;
  finding?: { slot: Element; onClose: () => void }; onFind?: () => void;
  onViewerChange: (handle: MediaViewerHandle | null) => void;
  onArchive: () => Promise<void>;
}) {
  const { t, formatDate } = useI18n();
  const archived = ticket.lifecycle === "archived";
  const chat = !archived && ticket.hasCustomerOwner;
  const [atEnd, setAtEnd] = useState(false);
  const reading = useReading(ticket, !covered && !behind && (atEnd || !chat));
  const annotations = (ticket.annotations ?? []).filter(isActiveAnnotation);
  // An archived issue opens no pages.
  const openPage = archived ? undefined : onOpenPage;
  const newest = useNewestPage(ticket._id, openPage !== undefined);
  const draft = useTicketReplyDraft(ticket._id, ticket.projectId);
  const quoteUnlocked = useSyncExternalStore(draft.subscribe, draft.canQuote);
  const [target, setTarget] = useState<PhotoTarget>({ index: 0, nonce: 0 });
  // An issue without photos has no photo to open.
  const photosOpen = section === "media" && ticket.media.length > 0;
  /** The target it was last open for. Opened again without a new one, for example by the button in the bar, it starts at the first photo. */
  const [used, setUsed] = useState({ open: false, nonce: -1 });
  if (photosOpen !== used.open) {
    const next = photosOpen && used.nonce === target.nonce ? { index: 0, nonce: target.nonce + 1 } : target;
    if (next !== target) setTarget(next);
    setUsed({ open: photosOpen, nonce: photosOpen ? next.nonce : used.nonce });
  }
  /** The words are about a photo now: details close, and the cursor goes to the reply box. */
  const [quoted, setQuoted] = useState(false);
  const firstFile = ticket.media.at(0);
  const firstType = firstFile?.type, firstUrl = firstFile?.url;
  // One tap from here to the details and the photos, so their code is ready, and the first photo too.
  useEffect(() => {
    let open = true;
    void IssueDetails.preload();
    void preloadFind();
    if (firstType === undefined || firstUrl === undefined) return;
    void PhotoDialog.preload().then(() => { if (open) fetchPhoto({ type: firstType, url: firstUrl }); });
    return () => { open = false; };
  }, [firstType, firstUrl]);
  const frame = useRef<HTMLDivElement>(null);

  function openPhotos(next: Omit<PhotoTarget, "nonce">) {
    setTarget(previous => ({ ...next, nonce: previous.nonce + 1 }));
    onOpenSection("media");
  }
  function openMedia(key: string) {
    const index = ticket.media.findIndex(file => file.key === key);
    if (index >= 0) openPhotos({ index });
  }
  const notesOn = (key: string) => annotations.filter(note => ticket.media[note.mediaIndex]?.key === key).length;
  const openNote = (note: Annotation) => openPhotos({ index: note.mediaIndex, note });
  function openEvidence(evidence: AvailableMessageEvidence) {
    const note = evidence.kind === "annotation" ? annotations.find(item => item.id === evidence.annotationId) : undefined;
    if (note) openNote(note);
    else openMedia(evidence.mediaKey);
  }
  function quote(evidence: MessageEvidenceInput) {
    draft.update({ evidence });
    setQuoted(true);
    onCloseSection();
  }

  const first = ticket.description || (ticket.agreed || ticket.media.length ? "" : ticket.title);
  const opening = (first || ticket.agreed) && <>
    {first && <MessageText text={first} render={text => <DescriptionWithTags text={text} annotations={annotations} onFocus={openNote} renderText={part => <LinkedText text={part} />} />} />}
    {ticket.agreed && <TicketAgreement key={ticket._id} ticketId={ticket._id} reference={formatTicketNumber(ticket.ticketNumber, ticket.projectKey)} staff={false} canChange={!archived}
      returnFocus={() => document.getElementById(heading)} />}
  </>;
  const mayQuote = chat && ticket.status !== "done" && quoteUnlocked;
  const detailsButton = () => frame.current?.parentElement?.querySelector<HTMLElement>("[data-issue-details]") ?? null;
  return <>
    <div ref={frame} inert={covered} className="flex min-h-0 flex-1 flex-col">
      {chat ? <CustomerChat ticket={ticket} covered={covered} behind={behind} reading={reading} onSeen={setAtEnd} finding={finding} opening={opening} notesOn={notesOn} onOpenMedia={openMedia} onOpenPage={openPage} onOpenEvidence={openEvidence} onOpenAsk={onOpenAsk} onOpenNext={onOpenNext}
        onSeeChange={newest?.template === "result" ? () => openPage?.(newest.pageId) : undefined}
        focusReply={focusReply || quoted} onReplyFocused={() => { setQuoted(false); onReplyFocused?.(); }} />
        : <div className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3 sm:px-4 lg:ps-6">
          {archived && <p className="flex items-center gap-2 text-sm font-medium"><Archive aria-hidden className="size-4 text-muted-foreground" />{t("archivedOn", { date: formatDate(ticket.archivedAt ?? ticket.updatedAt) })}</p>}
          {opening}
          {!ticket.description && !ticket.media.length && <p className="text-sm text-muted-foreground">{t("noDescription")}</p>}
          <Button type="button" variant="outline" onClick={() => onOpenSection(ticket.media.length ? "media" : "details")}>{t(ticket.media.length ? "detailMedia" : "detailHistory", { count: ticket.media.length })}</Button>
        </div>}
    </div>
    {used.nonce >= 0 && <PhotoDialog ticket={ticket} open={photosOpen} target={target} onClose={onCloseSection} onQuote={mayQuote ? quote : undefined} onViewerChange={onViewerChange} returnFocus={detailsButton}
      fallback={photosOpen && <div className="absolute inset-0 z-20 bg-background p-3"><Loading rows={2} /></div>} />}
    {covered && !photosOpen && <IssueDetails ticket={ticket} onClose={onCloseSection} onOpenPhotos={note => note ? openNote(note) : openPhotos({ index: 0 })} onOpenPage={onOpenPage} onFind={onFind && (() => { onFind(); onCloseSection(); })}
      onQuote={mayQuote ? quote : undefined} onArchive={archived ? undefined : onArchive} returnFocus={detailsButton}
      fallback={<div className="absolute inset-0 z-20 bg-background p-3"><Loading rows={2} /></div>} />}
    {newest && <PageAhead key={newest.pageId} ticketId={ticket._id} pageId={newest.pageId} />}
  </>;
}
