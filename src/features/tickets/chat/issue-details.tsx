import { Archive, ChevronRight, FileCode2, History, Images, Pencil, Search, StickyNote } from "lucide-react";
import { useRef, useState } from "react";
import { AnnotationList } from "@/components/annotation-notes";
import { MediaThumbs } from "@/components/media-thumbs";
import { TicketTagList } from "@/components/ticket-tags";
import { Button, IconButton } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { useI18n } from "@/lib/i18n";
import { type Annotation, isActiveAnnotation, type Ticket } from "@/lib/types";
import type { Id } from "@convex/_generated/dataModel";
import type { MessageEvidenceInput } from "../../../../shared/ticket-evidence";
import { formatTicketNumber } from "../../../../shared/ticket-numbers";
import { DetailEdit } from "../ticket-detail-edit";
import { TicketHistory } from "../ticket-history";
import { TicketPages } from "../ticket-pages";
import { TicketReferenceCopy } from "../ticket-reference-copy";
import { useTicketOperations } from "../use-ticket-operations";
import { useChatCopy } from "./chat-copy";
import { ChatLayer } from "./chat-layer";

/** Everything about an issue that is not said in its chat: the number, the topic, all photos, the notes on them, pages and history. */
export function IssueDetails({ ticket, onClose, onFind, onOpenPhotos, onOpenPage, onQuote, onArchive, returnFocus }: {
  ticket: Ticket;
  onClose: () => void; onFind?: () => void;
  /** Opens the photo window, at a note when one is given. */
  onOpenPhotos: (note?: Annotation) => void;
  onOpenPage?: (pageId: Id<"ticketPages">) => void;
  onQuote?: (evidence: MessageEvidenceInput) => void;
  onArchive?: () => Promise<void>;
  returnFocus: () => HTMLElement | null;
}) {
  const { t, formatDate } = useI18n();
  const copy = useChatCopy();
  const operations = useTicketOperations();
  const editButton = useRef<HTMLButtonElement>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const archived = ticket.lifecycle === "archived";
  const annotations = (ticket.annotations ?? []).filter(isActiveAnnotation);
  const deleted = (ticket.annotations ?? []).filter(note => !isActiveAnnotation(note));

  return <ChatLayer title={copy.details} onClose={onClose} returnFocus={returnFocus}>
    <div className="mx-auto max-w-2xl space-y-2.5">
      <div className="flex flex-wrap items-center gap-x-2">
        <TicketReferenceCopy reference={formatTicketNumber(ticket.ticketNumber, ticket.projectKey)} />
        {onFind && <Button type="button" variant="ghost" className="px-2" onClick={onFind}><Search aria-hidden />{copy.find}</Button>}
        {archived && <span className="text-sm font-medium">{t("archivedOn", { date: formatDate(ticket.archivedAt ?? ticket.updatedAt) })}</span>}
      </div>
      {editing ? <DetailEdit item={ticket} staff={false} operations={operations} onClose={() => {
        setEditing(false);
        requestAnimationFrame(() => editButton.current?.focus({ preventScroll: true }));
      }} /> : <div className="flex min-w-0 items-start gap-1">
        <p className="min-w-0 flex-1 text-lg font-semibold leading-6 tracking-tight">{ticket.title}</p>
        {!archived && <div className="flex h-6 shrink-0 items-center">
          <IconButton size="sm" className="text-muted-foreground" ref={editButton} onClick={() => setEditing(true)} label={t("editTicket")}><Pencil /></IconButton>
        </div>}
      </div>}
      <TicketTagList tags={ticket.tags} />
      <div className="divide-y border-y">
        {ticket.media.length > 0 && <button type="button" onClick={() => onOpenPhotos()}
          className="flex min-h-control w-full items-center gap-2 rounded-lg py-1 text-start text-control font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-muted-foreground">
          <Images aria-hidden />
          <span className="min-w-0 flex-1">{t("detailMedia", { count: ticket.media.length })}</span>
          <MediaThumbs media={ticket.media} />
          <ChevronRight aria-hidden />
        </button>}
        {(annotations.length > 0 || deleted.length > 0) && <Disclosure icon={<StickyNote aria-hidden />} title={t("commentsOnMedia")} aside={annotations.length > 0 && <span className="text-xs font-normal text-muted-foreground">{annotations.length}</span>}>
          <AnnotationList untitled annotations={annotations} deletedAnnotations={deleted} media={ticket.media} readOnly={archived} onFocus={onOpenPhotos}
            onQuote={onQuote && (note => onQuote({ kind: "annotation", annotationId: note.id }))}
            onUpdate={async (annotationId, text) => { await operations.updateAnnotation(ticket, { annotationId, text }); }}
            onDelete={id => operations.removeAnnotation(ticket, id)} onRestore={id => operations.restoreAnnotation(ticket, id)} />
        </Disclosure>}
        <Disclosure lazy icon={<FileCode2 aria-hidden />} title={t("pagesTitle")}><TicketPages ticket={ticket} staff={false} onOpenPage={onOpenPage} /></Disclosure>
        <Disclosure lazy icon={<History aria-hidden />} title={t("detailHistory")}>
          <TicketHistory id={ticket._id} staff={false} agreed={ticket.agreed} origin={ticket.origin} sentBy={ticket.sentBy} createdAt={ticket.createdAt} />
        </Disclosure>
      </div>
      {onArchive && <Button type="button" variant="ghost" className="-ms-2 text-muted-foreground" busy={busy} disabled={editing} onClick={() => {
        setBusy(true);
        void onArchive().finally(() => setBusy(false));
      }}><Archive aria-hidden />{t("archiveAction")}</Button>}
    </div>
  </ChatLayer>;
}
