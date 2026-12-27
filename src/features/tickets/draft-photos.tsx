import { useBlocker } from "@tanstack/react-router";
import { Brush } from "lucide-react";
import { lazy, Suspense, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { AttachmentFilename } from "@/components/attachment-filename";
import { MediaViewer, type MediaViewerHandle } from "@/components/media-viewer";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Loading } from "@/components/ui/loading";
import { attachmentName } from "@/lib/attachment-names";
import { useI18n } from "@/lib/i18n";
import { mediaUxCopy } from "@/lib/media-ux-copy";
import { pendingAnnotationsForViewer, pendingMediaForViewer } from "@/lib/pending-annotations";
import { canMarkupImage, type PendingMedia } from "@/lib/types";
import type { DisposableTicketDraft } from "./draft";
import { useBackStep } from "./use-back-step";

const ImageMarkupEditor = lazy(() => import("@/components/image-markup-editor").then(module => ({ default: module.ImageMarkupEditor })));

/** The photos of a draft, large, before they are sent: notes, marks on the picture, and which one comes first. */
export function DraftPhotos({ owner, openId, onClose, disabled = false, full = false, ticketTitle, returnFocus }: {
  owner: DisposableTicketDraft;
  /** The file that was tapped. Nothing is open without one. */
  openId: string | null;
  onClose: () => void;
  disabled?: boolean;
  /** The whole window, as photos in the chat open. */
  full?: boolean;
  /** Lets the person name files, with the topic as a suggestion. */
  ticketTitle?: string;
  returnFocus?: () => HTMLElement | null;
}) {
  const { t, language } = useI18n();
  const copy = mediaUxCopy(language);
  const { items, annotations } = useSyncExternalStore(owner.subscribe, owner.getSnapshot);
  const media = useMemo(() => pendingMediaForViewer(items), [items]);
  const notes = useMemo(() => pendingAnnotationsForViewer(items, annotations), [items, annotations]);
  const viewer = useRef<MediaViewerHandle>(null);
  const [index, setIndex] = useState(0);
  const [editing, setEditing] = useState<PendingMedia | null>(null);
  /** Known as soon as a mark shows: Back can follow a mark before the next render. */
  const dirty = useRef(false);
  const [discarding, setDiscarding] = useState(false);
  const start = items.findIndex(item => item.id === openId), open = start >= 0;
  const [seen, setSeen] = useState<string | null>(null);
  if (open && seen !== openId) { setSeen(openId); setIndex(start); }
  if (!open && seen !== null) setSeen(null);
  const shown = items[index] ?? items[start];

  function closeEditor() {
    setEditing(null);
    dirty.current = false;
  }
  function leaveEditor() {
    if (dirty.current) setDiscarding(true);
    else closeEditor();
  }
  function leaveViewer() {
    if (viewer.current) viewer.current.requestClose(onClose);
    else onClose();
  }
  // A form for a new one has a step of its own already.
  const ownStep = ticketTitle === undefined;
  // Back goes one step: out of the drawing, or out of the photo. Each asks about what is not saved.
  useBlocker({
    disabled: !open,
    enableBeforeUnload: false,
    shouldBlockFn: ({ action }) => {
      if (action === "PUSH" || action === "REPLACE") return false;
      if (editing) { leaveEditor(); return true; }
      if (!ownStep) { leaveViewer(); return true; }
      // The step in the history closes the photo. Held here and gone back once more, it would be two steps.
      let clean = !viewer.current, asked = false;
      viewer.current?.requestClose(() => { if (asked) onClose(); else clean = true; });
      asked = true;
      return !clean;
    },
  });
  useBackStep("draftPhoto", open && ownStep, onClose);

  const madeHere = !shown?.name && /^image-[a-f\d-]{36}\.(?:png|jpg)$/i.test(shown?.file.name ?? "");
  const title = !shown ? t("annotateMedia") : madeHere ? t(shown.isVideo ? "attachmentVideo" : "attachmentPhoto", { number: index + 1 }) : attachmentName(shown);

  return <Dialog open={open} onOpenChange={next => { if (!next) leaveViewer(); }} title={title} mobileWorkspace returnFocus={returnFocus}
    actions={ticketTitle !== undefined && shown && !disabled && <AttachmentFilename key={shown.id} item={shown} ticketTitle={ticketTitle} position={index + 1} onRename={owner.renameAttachment} disabled={disabled} />}
    {...full ? { placement: "fullscreen" as const, fill: true, initialFocus: () => document.querySelector<HTMLElement>("[data-photo-stage]") } : { description: t("annotateDescription"), mobileFullScreen: true }}>
    {open && <div {...full ? { "data-room": "", className: "flex min-h-0 flex-1 flex-col" } : { className: "contents" }}>
      <MediaViewer ref={viewer} key={openId} media={media} annotations={notes} initialIndex={start} disabled={disabled} full={full} workspace allowDeleteRecovery={false} onMediaChange={setIndex}
        renderImageAction={at => {
          const item = items[at];
          return item && !disabled && <>
            {canMarkupImage(item.file) && <Button type="button" variant="outline" onClick={() => setEditing(item)}><Brush aria-hidden />{t("editDraftImage")}</Button>}
          </>;
        }}
        renderStripAction={at => {
          const item = items[at];
          return item && !disabled && at > 0 && <Button type="button" variant="outline" onClick={() => {
            flushSync(() => owner.reorder([item, ...items.filter(other => other !== item)]));
            viewer.current?.focusMedia(0);
          }}>{copy.makeFirst}</Button>;
        }}
        // The viewer says itself that a note is saved. A draft that is being sent keeps the words open with an error.
        onCreateAnnotation={async input => { if (!await owner.addAnnotation(input)) throw new Error("DRAFT_LOCKED"); }}
        onUpdateAnnotation={owner.updateAnnotation} onDeleteAnnotation={async id => { await owner.deleteAnnotation(id); }} />
    </div>}
    <Dialog open={open && editing !== null} onOpenChange={next => { if (!next) leaveEditor(); }} title={t("editDraftImage")} placement="fullscreen" mobileWorkspace workspace>
      {open && editing && <Suspense fallback={<Loading />}>
        <ImageMarkupEditor key={editing.previewUrl} item={editing} pins={notes.filter(note => items[note.mediaIndex]?.id === editing.id)}
          onCancel={leaveEditor} onDirtyChange={changed => { dirty.current = changed; }}
          onApply={(file, crop) => {
            const applied = owner.applyImageEdit(editing, file, crop);
            if (applied) closeEditor();
            return applied;
          }} />
      </Suspense>}
      <AlertDialog open={discarding} onOpenChange={setDiscarding}
        title={t("discardImageTitle")} description={t("discardImageDescription")} confirmLabel={t("discardChanges")} cancelLabel={t("keepEditing")} onConfirm={closeEditor} />
    </Dialog>
  </Dialog>;
}
