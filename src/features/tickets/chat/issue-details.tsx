import { Archive, FileCode2, History, Images, Pencil, Search, StickyNote } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { AnnotationList } from "@/components/annotation-notes";
import { MediaThumbs } from "@/components/media-thumbs";
import type { MediaViewerHandle } from "@/components/media-viewer";
import { TicketTagList } from "@/components/ticket-tags";
import { Button, IconButton } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { Loading } from "@/components/ui/loading";
import { useI18n } from "@/lib/i18n";
import { lazyWithPreload } from "@/lib/lazy-with-preload";
import { mediaUxCopy } from "@/lib/media-ux-copy";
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

const MediaViewer = lazyWithPreload(() => import("@/components/media-viewer").then(module => module.MediaViewer));
export const preloadPhotos = MediaViewer.preload;

/** The file, and the note on it, that was tapped in the chat. */
export type PhotoTarget = { index: number; note?: Annotation; nonce: number };

/** Everything about an issue that is not said in its chat: the number, the topic, photos with their notes, pages and history. */
export function IssueDetails({ ticket, target, onClose, onFind, onOpenPage, onQuote, onViewerChange, onArchive, returnFocus }: {
  ticket: Ticket;
  /** Opened for the photos. */
  target?: PhotoTarget;
  onClose: () => void; onFind?: () => void; onOpenPage?: (pageId: Id<"ticketPages">) => void;
  onQuote?: (evidence: MessageEvidenceInput) => void;
  onViewerChange: (handle: MediaViewerHandle | null) => void;
  onArchive?: () => Promise<void>;
  returnFocus: () => HTMLElement | null;
}) {
  const { t, language, formatDate } = useI18n();
  const copy = useChatCopy();
  const operations = useTicketOperations();
  const viewer = useRef<MediaViewerHandle | null>(null);
  const photos = useRef<HTMLElement>(null), editButton = useRef<HTMLButtonElement>(null);
  const [photosOpen, setPhotosOpen] = useState(target !== undefined);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const archived = ticket.lifecycle === "archived";
  const annotations = (ticket.annotations ?? []).filter(isActiveAnnotation);
  const deleted = (ticket.annotations ?? []).filter(note => !isActiveAnnotation(note));
  const pending = useRef(target?.note);

  useEffect(() => {
    if (!target) return;
    photos.current?.focus({ preventScroll: true });
    photos.current?.scrollIntoView({ block: "start" });
  }, [target]);

  function focusPin(note: Annotation) {
    photos.current?.scrollIntoView({ block: "start" });
    viewer.current?.focusAnnotation(note);
  }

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
        {ticket.media.length > 0 && <Disclosure summaryRef={photos} icon={<Images aria-hidden />} title={t("detailMedia", { count: ticket.media.length })}
          aside={!photosOpen && <>
            {annotations.length > 0 && <span className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-normal text-muted-foreground"><StickyNote aria-hidden className="size-3.5" />{mediaUxCopy(language).noteCount(annotations.length)}</span>}
            <MediaThumbs media={ticket.media} />
          </>}
          open={photosOpen} onOpenChange={open => {
            // The viewer may still hold an unsaved note, so it decides whether the section can close.
            if (!open && viewer.current) viewer.current.requestClose(() => setPhotosOpen(false));
            else setPhotosOpen(open);
          }}>
          {photosOpen && <>
            <MediaViewer fallback={<Loading />} ref={handle => {
              viewer.current = handle;
              onViewerChange(handle);
              if (handle && pending.current) { handle.focusAnnotation(pending.current); pending.current = undefined; }
            }} media={ticket.media} initialIndex={target?.index ?? 0} annotations={annotations} readOnly={archived}
              onQuoteMedia={onQuote && (index => { const file = ticket.media[index]; if (file) onQuote({ kind: "media", mediaKey: file.key }); })}
              onQuoteAnnotation={onQuote && (note => onQuote({ kind: "annotation", annotationId: note.id }))}
              onCreateAnnotation={async input => { await operations.addAnnotation(ticket, input); }}
              onUpdateAnnotation={async input => { await operations.updateAnnotation(ticket, input); }}
              onDeleteAnnotation={id => operations.removeAnnotation(ticket, id)} />
            <AnnotationList annotations={annotations} deletedAnnotations={deleted} readOnly={archived} onFocus={focusPin}
              onQuote={onQuote && (note => onQuote({ kind: "annotation", annotationId: note.id }))}
              onUpdate={async (annotationId, text) => { await operations.updateAnnotation(ticket, { annotationId, text }); }}
              onDelete={id => operations.removeAnnotation(ticket, id)} onRestore={id => operations.restoreAnnotation(ticket, id)} />
          </>}
        </Disclosure>}
        <Disclosure lazy icon={<FileCode2 aria-hidden />} title={t("pagesTitle")}><TicketPages ticket={ticket} staff={false} onOpenPage={onOpenPage} /></Disclosure>
        <Disclosure lazy icon={<History aria-hidden />} title={t("detailHistory")}>
          <TicketHistory id={ticket._id} staff={false} agreed={ticket.agreed} origin={ticket.origin} createdAt={ticket.createdAt} />
        </Disclosure>
      </div>
      {onArchive && <Button type="button" variant="ghost" className="-ms-2 text-muted-foreground" busy={busy} disabled={editing} onClick={() => {
        setBusy(true);
        void onArchive().finally(() => setBusy(false));
      }}><Archive aria-hidden />{t("archiveAction")}</Button>}
    </div>
  </ChatLayer>;
}
