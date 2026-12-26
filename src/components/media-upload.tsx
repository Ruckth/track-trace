import { AttachmentFilename } from "@/components/attachment-filename";
import { attachmentName } from "@/lib/attachment-names";
import { canMarkupImage, type PendingMedia } from "@/lib/types";
import type { CameraViewHandle } from "@/components/camera-view";
import { LostPhoto, useCameraButton, usePhoneCamera } from "@/components/phone-camera";
import { Sortable, SortableItem, SortableItemHandle } from "@/components/reui/sortable";
import { Button, IconButton } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Notice } from "@/components/ui/notice";
import { Section } from "@/components/ui/section";
import { useI18n } from "@/lib/i18n";
import { lazyWithPreload } from "@/lib/lazy-with-preload";
import {
  computeMediaCapacity,
  mediaUxCopy,
  partitionMediaFiles,
  stepDragCueState,
  type DragCueEvent,
  type DragCueState,
} from "@/lib/media-ux-copy";
import { cn } from "@/lib/utils";
import {
  Brush,
  Camera,
  ChevronDown,
  ClipboardPaste,
  FileImage,
  GripVertical,
  MapPin,
  PlayCircle,
  Star,
  Upload,
  X,
} from "lucide-react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";

/** Its code comes with the finger on the button. */
const CameraCaptureDialog = lazyWithPreload(() => import("@/components/camera-capture-dialog").then(module => module.CameraCaptureDialog));
/** Where a photo from the phone's own camera belongs, if the page has to load again. */
const NEW_ISSUE = "new-issue";

type SelectionSummary = {
  added: number;
  skipped: number;
  reasons: string[];
  nonce: number;
};

export function MediaUploadField({
  items,
  ticketTitle,
  onRenameAttachment,
  onItemsChange,
  onFilesAdded,
  onPreviewItem,
  onEditImage,
  onRequestRemove,
  onRemove = onRequestRemove,
  onCameraChange,
  annotationCounts = {},
  disabled = false,
}: {
  items: PendingMedia[];
  ticketTitle: string;
  onRenameAttachment: (id: string, name?: string) => void;
  onItemsChange: (items: PendingMedia[]) => void;
  onFilesAdded: (files: File[]) => void;
  onEditImage?: (item: PendingMedia) => void;
  onPreviewItem?: (item: PendingMedia) => void;
  onRequestRemove: (item: PendingMedia) => void;
  /** Without a question: a photo that was only just taken. */
  onRemove?: (item: PendingMedia) => void;
  /** The way to close the camera while it is open, for the Back button of a phone. The photos stay. */
  onCameraChange?: (close: (() => void) | null) => void;
  annotationCounts?: Record<string, number>;
  disabled?: boolean;
}) {
  const { t, language } = useI18n();
  const copy = mediaUxCopy(language);
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraSeen, setCameraSeen] = useState(false);
  if (disabled && cameraOpen) setCameraOpen(false);
  if (cameraOpen && !cameraSeen) setCameraSeen(true);
  const closeCamera = useRef<CameraViewHandle>(null);
  useEffect(() => {
    if (!cameraOpen || !onCameraChange) return;
    onCameraChange(() => setCameraOpen(false));
    return () => onCameraChange(null);
  }, [cameraOpen, onCameraChange]);
  const [isDragging, setDragging] = useState(false);
  const dragStateRef = useRef<DragCueState>({ depth: 0, active: false });
  const [positioning, setPositioning] = useState<string | null>(null);
  const orderHint = useId();
  const positionId = useId();
  const reasonsId = useId();
  const noteBadgePrefix = useId();
  const positionIndex = items.findIndex((item) => item.id === positioning);
  const field = useRef<HTMLDivElement>(null);
  const returnToHandle = useRef<string | null>(null);
  const [selectionSummary, setSelectionSummary] = useState<SelectionSummary | null>(null);
  const [reasonsExpanded, setReasonsExpanded] = useState(false);
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);

  const capacity = computeMediaCapacity(items);
  const supportsClipboardRead =
    typeof navigator !== "undefined" && typeof navigator.clipboard?.read === "function";

  const applyDragEvent = useCallback((event: DragCueEvent) => {
    const next = stepDragCueState(dragStateRef.current, event);
    dragStateRef.current = next;
    setDragging(next.active);
  }, []);

  useEffect(() => {
    if (!disabled) return;
    applyDragEvent({ type: "reset" });
  }, [disabled, applyDragEvent]);

  useLayoutEffect(() => {
    if (positioning !== null || returnToHandle.current === null) return;
    field.current
      ?.querySelector<HTMLButtonElement>(`[data-order-handle="${CSS.escape(returnToHandle.current)}"]`)
      ?.focus();
    returnToHandle.current = null;
  }, [positioning]);

  function closePosition(id: string) {
    returnToHandle.current = id;
    setPositioning(null);
  }

  function placeFile(from: number, to: number) {
    const reordered = [...items];
    const [file] = reordered.splice(from, 1);
    reordered.splice(to, 0, file);
    onItemsChange(reordered);
    closePosition(file.id);
  }

  const addFiles = useCallback(
    (list: FileList | File[]) => {
      if (disabled) return;
      const incoming = Array.from(list);
      if (incoming.length === 0) return;

      const { accepted, rejected } = partitionMediaFiles(incoming, items);
      const reasons = rejected.map(({ file, code }) => `${file.name}: ${t(code)}`);

      setPasteNotice(null);
      setReasonsExpanded(false);
      setSelectionSummary((previous) => ({
        added: accepted.length,
        skipped: rejected.length,
        reasons,
        nonce: (previous?.nonce ?? 0) + 1,
      }));

      if (accepted.length > 0) {
        onFilesAdded(accepted);
      }
    },
    [items, onFilesAdded, t, disabled],
  );

  // A screenshot pasted anywhere in the form lands here, also while typing. Text that brings a picture along stays text.
  useEffect(() => {
    const form = field.current?.closest("form") ?? field.current;
    if (!form || disabled) return;
    const paste = (event: Event) => {
      const { clipboardData, target } = event as ClipboardEvent;
      const files = Array.from(clipboardData?.files ?? []).filter(
        (file) => file.type.startsWith("image/") || file.type.startsWith("video/"),
      );
      if (!files.length) return;
      if (target instanceof Element && target.closest("input, textarea") && clipboardData?.types.includes("text/plain")) return;
      event.preventDefault();
      addFiles(files);
    };
    form.addEventListener("paste", paste);
    return () => form.removeEventListener("paste", paste);
  }, [addFiles, disabled]);

  async function handleClipboardPasteAction() {
    if (disabled || !supportsClipboardRead) return;
    setPasteNotice(null);
    try {
      const clipboardItems = await navigator.clipboard.read();
      const extracted: File[] = [];
      let index = 0;
      for (const clipboardItem of clipboardItems) {
        const mediaType = clipboardItem.types.find(
          (type) => type.startsWith("image/") || type.startsWith("video/"),
        );
        if (!mediaType) continue;
        const blob = await clipboardItem.getType(mediaType);
        const ext = mediaType.split("/")[1]?.split(";")[0] || "bin";
        index += 1;
        extracted.push(new File([blob], `pasted-${Date.now()}-${index}.${ext}`, { type: mediaType }));
      }
      if (extracted.length === 0) {
        setPasteNotice(copy.pasteNoMedia);
        return;
      }
      addFiles(extracted);
    } catch {
      setPasteNotice(copy.pasteUnavailable);
    }
  }

  function removeItem(id: string) {
    const target = items.find((item) => item.id === id);
    if (target) onRequestRemove(target);
  }

  function handleDragEnter(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    if (disabled) return;
    applyDragEvent({ type: "enter" });
  }

  function handleDragOver(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    if (disabled) return;
    applyDragEvent({ type: "over" });
  }

  function handleDragLeave(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    if (disabled) {
      applyDragEvent({ type: "reset" });
      return;
    }
    const next = event.relatedTarget instanceof Node ? event.relatedTarget : null;
    const targetPosition =
      next === null ? "unknown" : event.currentTarget.contains(next) ? "inside" : "outside";
    applyDragEvent({ type: "leave", targetPosition });
  }

  function handleDragEnd() {
    applyDragEvent({ type: "reset" });
  }

  function onDrop(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    applyDragEvent({ type: "reset" });
    if (disabled) return;
    if (event.dataTransfer.files.length > 0) addFiles(event.dataTransfer.files);
  }

  const phone = usePhoneCamera(NEW_ISSUE, addFiles);
  const cameraButton = useCameraButton(CameraCaptureDialog, () => setCameraOpen(true), phone.open);

  return (
    <div
      className={cn(
        "relative space-y-2 rounded-xl transition-colors",
        isDragging && "bg-primary/5 ring-2 ring-primary/60",
      )}
      ref={field}
      data-slot="media-upload-dropzone"
      data-dragging={isDragging || undefined}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDragEnd={handleDragEnd}
      onDrop={onDrop}
    >
      {isDragging ? (
        <div
          data-drop-cue="active"
          aria-hidden="true"
          className="pointer-events-none flex items-center justify-center gap-2 rounded-xl border-2 border-dashed border-primary bg-primary/10 px-3 py-2 text-xs font-medium text-primary"
        >
          <FileImage className="size-4 shrink-0" />
          <span>{copy.dropActive}</span>
        </div>
      ) : null}

      {/* One line at every width: the smallest phones leave out the pictures. */}
      <div className="flex items-center gap-1 max-[359px]:[&>button:not(:last-child)>svg]:hidden sm:gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={disabled}
          {...cameraButton}
        >
          <Camera aria-hidden="true" />
          {t("takePhoto")}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={disabled}
          data-slot="choose-draft-files"
          onClick={() => uploadInputRef.current?.click()}
        >
          <Upload aria-hidden="true" />
          {t("chooseFiles")}
        </Button>
        {supportsClipboardRead ? (
          <Button
            type="button"
            className="shrink-0 max-sm:px-0"
            variant="ghost"
            disabled={disabled}
            hint={copy.pasteFromClipboard}
            onClick={() => void handleClipboardPasteAction()}
          >
            <ClipboardPaste aria-hidden="true" />
            <span className="max-sm:sr-only">{copy.pasteFromClipboard}</span>
          </Button>
        ) : null}
      </div>

      {/* One line: what fits while it is empty, what is left once something is in. */}
      <p className="flex flex-wrap items-center gap-x-3 text-xs leading-5 text-muted-foreground">
        {items.length === 0 ? <span>{t("uploadLimits")}<span className="max-sm:hidden"> {t("dropMedia")}</span></span> : <>
          <span data-slot="photo-capacity">
            {copy.photoSlots(capacity.imageUsed, capacity.imageLimit, capacity.imageRemaining)}
          </span>
          <span data-slot="video-capacity">
            {copy.videoSlots(capacity.videoUsed, capacity.videoLimit, capacity.videoRemaining)}
          </span>
        </>}
      </p>

      {/* The new files and the count above already show what was added; only skipped files need a notice. */}
      {selectionSummary && !selectionSummary.skipped ? (
        <p key={selectionSummary.nonce} role="status" className="sr-only">{copy.selectionSummary(selectionSummary.added, 0)}</p>
      ) : selectionSummary ? (
        <Notice
          key={selectionSummary.nonce}
          tone="error"
          action={selectionSummary.reasons.length > 0 ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="px-2 hover:bg-destructive/10"
              aria-expanded={reasonsExpanded}
              aria-controls={reasonsId}
              onClick={() => setReasonsExpanded((open) => !open)}
            >
              {reasonsExpanded
                ? copy.hideReasons
                : copy.showReasons(selectionSummary.reasons.length)}
              <ChevronDown
                aria-hidden="true"
                className={cn("transition-transform", reasonsExpanded && "rotate-180")}
              />
            </Button>
          ) : null}
        >
          <p className="font-medium">{copy.selectionSummary(selectionSummary.added, selectionSummary.skipped)}</p>
          {selectionSummary.reasons.length > 0 && reasonsExpanded ? (
            <ul id={reasonsId} className="mt-1 list-disc space-y-1 pl-5 text-xs leading-5">
              {selectionSummary.reasons.map((message, reasonIndex) => (
                <li key={`${reasonIndex}-${message}`} className="[overflow-wrap:anywhere]">
                  {message}
                </li>
              ))}
            </ul>
          ) : null}
        </Notice>
      ) : null}

      {pasteNotice ? (
        <p role="status" className="text-xs text-muted-foreground">
          {pasteNotice}
        </p>
      ) : null}

      {phone.input}
      <LostPhoto place={NEW_ISSUE} />
      {cameraSeen && <CameraCaptureDialog open={cameraOpen} onOpenChange={setCameraOpen} items={items} place={NEW_ISSUE} onFiles={addFiles} onRemove={onRemove} handle={closeCamera} fallback={null} />}
      <input
        ref={uploadInputRef}
        data-slot="ticket-draft-files"
        className="hidden"
        disabled={disabled}
        type="file"
        accept="image/*,video/*"
        multiple
        onChange={(event) => {
          if (event.target.files) addFiles(event.target.files);
          event.target.value = "";
        }}
      />

      {items.length > 0 && (
        <>
          <p id={orderHint} className="sr-only">{t("reorderHint")}</p>
          {positionIndex >= 0 && (
            <Section
              as="fieldset"
              id={positionId}
              className="flex flex-wrap items-center gap-1.5"
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  closePosition(items[positionIndex].id);
                }
              }}
            >
              <legend className="float-left mb-1 w-full text-xs font-medium [overflow-wrap:anywhere]">
                {t("filePosition", { name: attachmentName(items[positionIndex]) })}
              </legend>
              {positionIndex > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => placeFile(positionIndex, 0)}
                >
                  <Star aria-hidden="true" />
                  {copy.makeCover}
                </Button>
              )}
              {items.map((file, index) => (
                <Button
                  type="button"
                  size="icon-sm"
                  variant={index === positionIndex ? "outline" : "ghost"}
                  className={index === positionIndex ? "border-primary font-semibold" : undefined}
                  key={file.id}
                  autoFocus={index === positionIndex}
                  aria-pressed={index === positionIndex}
                  onClick={() => placeFile(positionIndex, index)}
                >
                  {index + 1}
                </Button>
              ))}
            </Section>
          )}
          <Sortable
            value={items}
            onValueChange={onItemsChange}
            getItemValue={(item) => item.id}
            strategy="vertical"
            className="divide-y border-y"
          >
            {items.map((item, index) => {
              const name = attachmentName(item);
              const noteCount = annotationCounts[item.id] ?? 0;
              const noteBadgeId = `${noteBadgePrefix}-${item.id}`;
              return (
                <SortableItem key={item.id} value={item.id} disabled={disabled} data-attachment-row
                  className="flex min-w-0 flex-wrap items-center gap-1 bg-background py-1">
                  {items.length > 1 && (
                    <SortableItemHandle
                      render={<IconButton size="sm" label={t("reorderFile", { name })} disabled={disabled} />}
                      data-order-handle={item.id}
                      aria-describedby={orderHint}
                      aria-expanded={positioning === item.id}
                      aria-controls={positionId}
                      onClick={() => setPositioning((current) => (current === item.id ? null : item.id))}
                      onKeyDownCapture={(event) => {
                        // Enter and Space activate the position chooser; pointer dragging uses the same handle.
                        if (event.key === "Enter" || event.key === " ") event.stopPropagation();
                      }}
                      className="shrink-0 text-muted-foreground"
                    >
                      <GripVertical aria-hidden="true" />
                    </SortableItemHandle>
                  )}
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onPreviewItem?.(item)}
                    aria-label={t("openMedia", { name })}
                    aria-describedby={noteCount > 0 ? noteBadgeId : undefined}
                    className="relative size-12 shrink-0 overflow-hidden rounded-md bg-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 disabled:cursor-not-allowed"
                  >
                    {item.isVideo ? (
                      <>
                        <video
                          className="size-full object-cover opacity-80"
                          src={item.previewUrl}
                          muted
                          playsInline
                          preload="metadata"
                        />
                        <PlayCircle
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-0 m-auto size-5 text-white"
                        />
                      </>
                    ) : (
                      <img className="size-full object-cover" src={item.previewUrl} alt={name} />
                    )}
                  </button>
                  {/* Below this width the actions move to a second line instead of squeezing the name. */}
                  <div className="min-w-0 flex-[1_1_7rem]">
                    <AttachmentFilename
                      item={item}
                      ticketTitle={ticketTitle}
                      position={index + 1}
                      onRename={onRenameAttachment}
                      disabled={disabled}
                    />
                    {(index === 0 || noteCount > 0) && (
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1.5 text-xs text-muted-foreground">
                        {index === 0 && <Chip>{t("cover")}</Chip>}
                        {noteCount > 0 && (
                          <span id={noteBadgeId} className="flex items-center gap-1">
                            <MapPin className="size-3.5" aria-hidden="true" />
                            {copy.noteCount(noteCount)}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="ms-auto flex shrink-0 items-center">
                    {onEditImage && canMarkupImage(item.file) && (
                      <Button type="button" size="sm" variant="ghost" className="max-sm:px-0" aria-label={t("editImageNamed", { name })}
                        disabled={disabled} onClick={() => onEditImage(item)}>
                        <Brush aria-hidden="true" /><span className="max-sm:hidden">{t("editDraftImage")}</span>
                      </Button>
                    )}
                    <IconButton size="sm" className="text-muted-foreground hover:text-destructive" label={t("removeFile", { name })}
                      disabled={disabled} onClick={() => removeItem(item.id)}>
                      <X aria-hidden="true" />
                    </IconButton>
                  </div>
                </SortableItem>
              );
            })}
          </Sortable>
        </>
      )}
    </div>
  );
}
