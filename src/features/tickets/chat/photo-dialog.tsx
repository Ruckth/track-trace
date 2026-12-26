import { useBlocker } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { MediaViewer, type MediaViewerHandle } from "@/components/media-viewer";
import { Dialog } from "@/components/ui/dialog";
import { type Annotation, isActiveAnnotation, isVideoMedia, type Ticket } from "@/lib/types";
import type { MessageEvidenceInput } from "../../../../shared/ticket-evidence";
import { useTicketOperations } from "../use-ticket-operations";
import { useChatCopy } from "./chat-copy";

/** The file, and the note on it, that was tapped in the chat. */
export type PhotoTarget = { index: number; note?: Annotation; nonce: number };

const stage = () => document.querySelector<HTMLElement>("[data-photo-stage]");

/** The photos and videos of an issue over its chat. The chat below does not move, and the focus returns to the picture that was tapped. */
export function PhotoDialog({ ticket, open, target, onClose, onQuote, onViewerChange, returnFocus }: {
  ticket: Ticket; open: boolean; target: PhotoTarget;
  onClose: () => void;
  onQuote?: (evidence: MessageEvidenceInput) => void;
  onViewerChange: (handle: MediaViewerHandle | null) => void;
  returnFocus: () => HTMLElement | null;
}) {
  const copy = useChatCopy();
  const operations = useTicketOperations();
  const [index, setIndex] = useState(target.index);
  const viewer = useRef<MediaViewerHandle | null>(null);
  const pending = useRef(target.note);
  const shown = ticket.media[index] ?? ticket.media[0];
  useEffect(() => { pending.current = target.note; }, [target]);

  // The phone's Back goes one step: it closes the photo. A note that is not saved yet is asked about first.
  const leaving = useRef(false);
  useEffect(() => { if (open) leaving.current = false; }, [open]);
  useBlocker({
    disabled: !open,
    enableBeforeUnload: false,
    shouldBlockFn: ({ action }) => {
      if (action === "PUSH" || action === "REPLACE" || leaving.current || !viewer.current) return false;
      let answered = false, asked = false;
      viewer.current.requestClose(() => {
        leaving.current = true;
        if (asked) onClose();
        else answered = true;
      });
      asked = true;
      return !answered;
    },
  });

  return <Dialog open={open} onOpenChange={next => { if (!next) onClose(); }} placement="fullscreen" fill mobileWorkspace
    title={copy.file(isVideoMedia(shown), index + 1, ticket.media.length)} initialFocus={stage} returnFocus={returnFocus}>
    <div data-room className="flex min-h-0 flex-1 flex-col">
      <MediaViewer full key={target.nonce} ref={handle => {
        viewer.current = handle;
        onViewerChange(handle);
        if (handle && pending.current) { handle.focusAnnotation(pending.current); pending.current = undefined; }
      }} media={ticket.media} initialIndex={target.index} onMediaChange={setIndex}
        annotations={(ticket.annotations ?? []).filter(isActiveAnnotation)} readOnly={ticket.lifecycle === "archived"}
        onQuoteMedia={onQuote && (at => { const file = ticket.media[at]; if (file) onQuote({ kind: "media", mediaKey: file.key }); })}
        onQuoteAnnotation={onQuote && (note => onQuote({ kind: "annotation", annotationId: note.id }))}
        onCreateAnnotation={async input => { await operations.addAnnotation(ticket, input); }}
        onUpdateAnnotation={async input => { await operations.updateAnnotation(ticket, input); }}
        onDeleteAnnotation={id => operations.removeAnnotation(ticket, id)} />
    </div>
  </Dialog>;
}
