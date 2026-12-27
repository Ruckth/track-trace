import type { PendingMedia } from "@/lib/types";
import type { CameraViewHandle } from "@/components/camera-view";
import { LostPhoto, useCameraButton, usePhoneCamera } from "@/components/phone-camera";
import { PhotoTray } from "@/components/photo-tray";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { useI18n } from "@/lib/i18n";
import { lazyWithPreload } from "@/lib/lazy-with-preload";
import {
  computeMediaCapacity,
  mediaUxCopy,
  partitionMediaFiles,
  roomBeside,
} from "@/lib/media-ux-copy";
import { addPlace } from "@/lib/file-drop";
import { usePaste } from "@/lib/use-paste";
import { cn } from "@/lib/utils";
import {
  Camera,
  ChevronDown,
  ClipboardPaste,
  Upload,
} from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";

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
  onItemsChange,
  onFilesAdded,
  onPreviewItem,
  onRemove,
  onCameraChange,
  annotationCounts = {},
  dropLabel,
  disabled = false,
}: {
  items: PendingMedia[];
  onItemsChange: (items: PendingMedia[]) => void;
  onFilesAdded: (files: File[]) => void;
  onPreviewItem: (item: PendingMedia) => void;
  onRemove: (item: PendingMedia) => void;
  /** The way to close the camera while it is open, for the Back button of a phone. The photos stay. */
  onCameraChange?: (close: (() => void) | null) => void;
  annotationCounts?: Record<string, number>;
  /** What the sign over the form says while files are over the page. */
  dropLabel: string;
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
  const reasonsId = useId();
  const field = useRef<HTMLDivElement>(null);
  const [selectionSummary, setSelectionSummary] = useState<SelectionSummary | null>(null);
  const [reasonsExpanded, setReasonsExpanded] = useState(false);
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);

  const capacity = computeMediaCapacity(items);
  const supportsClipboardRead =
    typeof navigator !== "undefined" && typeof navigator.clipboard?.read === "function";

  const addFiles = useCallback(
    (list: FileList | File[], folders: string[] = []) => {
      if (disabled) return;
      const incoming = Array.from(list);
      if (incoming.length + folders.length === 0) return;

      const { accepted, rejected } = partitionMediaFiles(incoming, items);
      const reasons = [...rejected.map(({ file, code }) => `${file.name}: ${t(code)}`), ...folders.map(name => `${name}: ${copy.folder}`)];

      setPasteNotice(null);
      setReasonsExpanded(false);
      setSelectionSummary((previous) => ({
        added: accepted.length,
        skipped: rejected.length + folders.length,
        reasons,
        nonce: (previous?.nonce ?? 0) + 1,
      }));

      if (accepted.length > 0) {
        onFilesAdded(accepted);
      }
    },
    [items, onFilesAdded, t, copy, disabled],
  );

  const form = () => field.current?.closest("form") ?? field.current;
  // A screenshot pasted while nothing is selected lands here too.
  usePaste({ form, enabled: !disabled, onFiles: addFiles });

  // The whole form takes dropped files, not only this part.
  const latest = useRef({ addFiles, items });
  useEffect(() => { latest.current = { addFiles, items }; });
  useEffect(() => {
    const place = field.current?.closest("form") ?? field.current;
    if (!place || disabled) return;
    return addPlace(place, { name: "new", label: dropLabel, room: () => roomBeside(latest.current.items), take: ({ files, folders }) => latest.current.addFiles(files, folders) });
  }, [disabled, dropLabel]);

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

  const phone = usePhoneCamera(NEW_ISSUE, addFiles);
  const cameraButton = useCameraButton(CameraCaptureDialog, () => setCameraOpen(true), phone.open);

  return (
    <div className="relative space-y-2" ref={field} data-slot="media-upload-dropzone">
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

      {items.length > 0 && <PhotoTray wrap firstCounts items={items} notes={annotationCounts} disabled={disabled} onOpen={onPreviewItem} onRemove={onRemove} onReorder={onItemsChange} />}
    </div>
  );
}
