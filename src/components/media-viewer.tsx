import { AlertDialog } from "@/components/ui/alert-dialog";
import { Button, IconButton } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
  type CarouselApi,
} from "@/components/ui/carousel";
import { Textarea } from "@/components/ui/textarea";
import { localizeError, useI18n } from "@/lib/i18n";
import { mediaUxCopy } from "@/lib/media-ux-copy";
import { fetchPhoto } from "@/lib/small-picture";
import { useMediaQuery } from "@/lib/use-media-query";
import {
  isVideoMedia,
  type Annotation,
  type MediaItem,
  type AnnotationDraftInput,
  type AnnotationUpdateInput,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import type { EmblaCarouselType } from "embla-carousel";
import { MapPin, MessageCircle, MessageSquareText, ZoomIn, ZoomOut } from "lucide-react";
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { AnnotationDraftForm } from "./annotation-draft-form";
import { PinDetails } from "./annotation-overlays";
import { ImageSlide, VideoSlide, type PhotoZoom } from "./media-slides";
import { MediaViewerThumbnails } from "./media-viewer-thumbnails";

export type MediaViewerHandle = {
  focusMedia: (index: number) => void;
  focusAnnotation: (annotation: Annotation) => void;
  requestClose: (onClose: () => void) => void;
};

export type DraftTarget = Omit<AnnotationDraftInput, "text">;

export type FocusRequest = { id: string; nonce: number } | null;

export type NoteOpenOrigin = { source: "group"; clusterId: string };

/** By how much of the screen a key moves a zoomed photo. */
const PAN_KEYS: Record<string, [number, number] | undefined> = {
  ArrowLeft: [-0.25, 0], ArrowRight: [0.25, 0], ArrowUp: [0, -0.25], ArrowDown: [0, 0.25],
};

function findGroupTrigger(container: HTMLElement, noteId: string, clusterId?: string): HTMLElement | null {
  const byMember = Array.from(container.querySelectorAll<HTMLElement>("[data-pin-group]")).find((element) =>
    element.dataset.pinGroupIds?.split(" ").includes(noteId),
  );
  if (byMember) return byMember;
  if (clusterId) {
    return container.querySelector<HTMLElement>(`[data-pin-group="${CSS.escape(clusterId)}"]`);
  }
  return null;
}

export const MediaViewer = forwardRef<
  MediaViewerHandle,
  {
    media: MediaItem[];
    annotations: Annotation[];
    initialIndex?: number;
    disabled?: boolean;
    readOnly?: boolean;
    workspace?: boolean;
    /** The viewer is the whole window, inside `data-room`: photo first, everything else below it. */
    full?: boolean;
    allowDeleteRecovery?: boolean;
    onMediaChange?: (index: number) => void;
    renderImageAction?: (index: number) => ReactNode;
    /** Beside the small pictures, for what changes their order. */
    renderStripAction?: (index: number) => ReactNode;
    onQuoteMedia?: (index: number) => void;
    onQuoteAnnotation?: (annotation: Annotation) => void;
    onCreateAnnotation: (input: AnnotationDraftInput) => Promise<void>;
    onUpdateAnnotation: (input: AnnotationUpdateInput) => Promise<void>;
    onDeleteAnnotation: (annotationId: string) => Promise<void>;
  }
>(function MediaViewer(
  {
    media,
    annotations,
    initialIndex = 0,
    disabled = false,
    readOnly = false,
    full = false,
    workspace = full,
    allowDeleteRecovery = full || !workspace,
    onMediaChange,
    renderImageAction,
    renderStripAction,
    onQuoteMedia,
    onQuoteAnnotation,
    onCreateAnnotation,
    onUpdateAnnotation,
    onDeleteAnnotation,
  },
  ref,
) {
  const { t, language } = useI18n();
  const copy = mediaUxCopy(language);
  const touch = useMediaQuery("(pointer: coarse)");
  const [mainApi, setMainApi] = useState<CarouselApi>();
  const [thumbApi, setThumbApi] = useState<CarouselApi>();
  const [selectedIndex, setSelectedIndex] = useState(initialIndex);
  const initialTarget = useRef(initialIndex);
  const addButton = useRef<HTMLButtonElement>(null);
  const fieldset = useRef<HTMLFieldSetElement>(null);
  const [annotateMode, setAnnotateMode] = useState(false);
  const [draft, setDraft] = useState<DraftTarget | null>(null);
  const [draftText, setDraftText] = useState("");
  const [draftError, setDraftError] = useState("");
  const [saving, setSaving] = useState(false);
  // Confirms a saved note beside the viewer's controls; a toast could cover them or the form's Submit on phones.
  const [savedNoteIndex, setSavedNoteIndex] = useState<number | null>(null);
  useEffect(() => {
    if (savedNoteIndex === null) return;
    const timer = window.setTimeout(() => setSavedNoteIndex(null), 3000);
    return () => window.clearTimeout(timer);
  }, [savedNoteIndex]);
  const [repositioning, setRepositioning] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [editText, setEditText] = useState<string | null>(null);
  const [panelBusy, setPanelBusy] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [discard, setDiscard] = useState<{ action: () => void } | null>(null);
  const noteInput = useRef<HTMLTextAreaElement>(null);
  const noteListButton = useRef<HTMLButtonElement>(null);
  const [movingId, setMovingId] = useState<string | null>(null);
  const [tentativeMove, setTentativeMove] = useState<DraftTarget | null>(null);
  const [actionError, setActionError] = useState("");
  const [focus, setFocus] = useState<FocusRequest>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const zoom = useRef<PhotoZoom>(null);
  const [zoomed, setZoomed] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const [failedMedia, setFailedMedia] = useState<Record<string, boolean>>({});
  const [navAnnouncement, setNavAnnouncement] = useState("");
  const videoTimesRef = useRef<Record<string, number>>({});
  const moveInFlightRef = useRef(false);
  const draftSaveInFlightRef = useRef(false);
  const hasMountedRef = useRef(false);
  const prevSelectedIndexRef = useRef(initialIndex);
  const mediaLocked = annotateMode || Boolean(movingId) || editText !== null || panelBusy;
  const mediaLockedRef = useRef(mediaLocked);
  const movingMediaIndexRef = useRef<number | null>(null);
  const focusNonceRef = useRef(0);
  const focusTimerRef = useRef<number | null>(null);
  const noteReturnOriginRef = useRef<{ noteId: string; clusterId: string } | null>(null);

  const movingAnnotation = movingId ? annotations.find((item) => item.id === movingId) : undefined;
  mediaLockedRef.current = mediaLocked;
  movingMediaIndexRef.current = movingAnnotation ? movingAnnotation.mediaIndex : null;

  const activeItem = media[selectedIndex];
  const activeIsVideo = activeItem ? isVideoMedia(activeItem) : false;
  const activeMediaFailed = activeItem ? Boolean(failedMedia[activeItem.key]) : false;
  const currentNotes = annotations.filter((note) => note.mediaIndex === selectedIndex);
  const selectedNote = currentNotes.find((note) => note.id === openId);
  const confirmingDeletion = Boolean(selectedNote && selectedNote.id === confirmDeleteId);
  const placing =
    !disabled &&
    !readOnly &&
    !saving &&
    (Boolean(movingId) || (annotateMode && (!draft || repositioning)));
  const noteUnavailableWhileEditing = editText !== null && (!selectedNote || readOnly);
  const dirty = Boolean(draftText.trim()) || (editText !== null && editText !== selectedNote?.text);

  const requestNoteChange = useCallback(
    (action: () => void) => {
      if (saving || panelBusy) return;
      if (dirty) setDiscard({ action });
      else action();
    },
    [dirty, saving, panelBusy],
  );

  // Kept stable, so typing a note does not draw the thumbnails again.
  const showMedia = useCallback((index: number) => mainApi?.scrollTo(index), [mainApi]);

  const onSelect = useCallback(() => {
    if (!mainApi) return;
    const index = mainApi.selectedScrollSnap();
    const lockedMoveIndex = movingMediaIndexRef.current;
    if (lockedMoveIndex !== null && index !== lockedMoveIndex) {
      mainApi.scrollTo(lockedMoveIndex, true);
      return;
    }
    setSelectedIndex(index);
    initialTarget.current = index;
    thumbApi?.scrollTo(index);
  }, [mainApi, thumbApi]);

  useEffect(() => {
    if (!mainApi) return;
    mainApi.on("select", onSelect);
    mainApi.on("reInit", onSelect);
    return () => {
      mainApi.off("select", onSelect);
      mainApi.off("reInit", onSelect);
    };
  }, [mainApi, onSelect]);

  useEffect(() => {
    if (!mainApi || media.length === 0) return;
    const targetIndex = Math.min(Math.max(0, initialTarget.current), media.length - 1);
    mainApi.scrollTo(targetIndex, true);
    thumbApi?.scrollTo(targetIndex, true);
    setSelectedIndex(targetIndex);
  }, [initialIndex, mainApi, media.length, thumbApi]);

  useEffect(() => {
    onMediaChange?.(selectedIndex);
  }, [onMediaChange, selectedIndex]);

  useEffect(() => {
    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      prevSelectedIndexRef.current = selectedIndex;
      return;
    }
    if (prevSelectedIndexRef.current === selectedIndex) return;
    prevSelectedIndexRef.current = selectedIndex;
    const item = media[selectedIndex];
    if (!item) return;
    setNavAnnouncement(
      copy.activeMediaAnnouncement(
        isVideoMedia(item) ? "video" : "photo",
        selectedIndex + 1,
        media.length,
        item.name,
      ),
    );
  }, [copy, media, selectedIndex]);

  useEffect(() => {
    return () => {
      if (focusTimerRef.current !== null) window.clearTimeout(focusTimerRef.current);
    };
  }, []);

  const highlightNote = useCallback((annotation: Annotation) => {
    // Its place may be outside what a zoomed photo shows.
    zoom.current?.fit();
    setOpenId(annotation.id);
    focusNonceRef.current += 1;
    setFocus({ id: annotation.id, nonce: focusNonceRef.current });
    if (focusTimerRef.current !== null) window.clearTimeout(focusTimerRef.current);
    focusTimerRef.current = window.setTimeout(() => setFocus(null), 3000);
  }, []);

  const clearNotes = useCallback(() => {
    noteReturnOriginRef.current = null;
    setAnnotateMode(false);
    setMovingId(null);
    setTentativeMove(null);
    setDraft(null);
    setDraftText("");
    setDraftError("");
    setRepositioning(false);
    setEditText(null);
    setConfirmDeleteId(null);
    setOpenId(null);
    setListOpen(false);
    setFocus(null);
    setActionError("");
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      requestClose: (onClose) =>
        requestNoteChange(() => {
          clearNotes();
          onClose();
        }),
      focusMedia: (index) =>
        requestNoteChange(() => {
          clearNotes();
          initialTarget.current = index;
          mainApi?.scrollTo(index, true);
        }),
      focusAnnotation: (annotation) =>
        requestNoteChange(() => {
          clearNotes();
          initialTarget.current = annotation.mediaIndex;
          mainApi?.scrollTo(annotation.mediaIndex, true);
          setSelectedIndex(annotation.mediaIndex);
          highlightNote(annotation);
          requestAnimationFrame(() => {
            fieldset.current?.scrollIntoView?.({ block: "nearest" });
          });
        }),
    }),
    [clearNotes, highlightNote, mainApi, requestNoteChange],
  );

  useEffect(() => {
    if (!focus) return;
    const container = fieldset.current;
    if (!container) return;
    container.scrollIntoView?.({ block: "nearest" });
    const pin = container.querySelector<HTMLElement>(`[data-pin-id="${CSS.escape(focus.id)}"]`);
    const details = container.querySelector<HTMLElement>("[data-note-details]");
    if (pin) {
      pin.focus({ preventScroll: true });
    } else if (details) {
      details.focus({ preventScroll: true });
    }
    details?.scrollIntoView?.({ block: "nearest" });
  }, [focus, selectedIndex]);

  const watchDrag = useCallback(
    (_api: EmblaCarouselType, event: MouseEvent | TouchEvent) => {
      if (media.length <= 1) return false;
      if (mediaLockedRef.current) return false;
      // A finger moves a zoomed photo.
      if (zoom.current?.zoomed()) return false;
      const target = event.target as Element | null;
      if (target?.closest("video")) return false;
      return true;
    },
    [media.length],
  );

  const carouselOpts = useMemo(() => ({ watchDrag }), [watchDrag]);

  const handleVideoTimeChange = useCallback((key: string, time: number) => {
    videoTimesRef.current[key] = time;
  }, []);

  const handleMediaLoadErrorChange = useCallback((key: string, failed: boolean) => {
    setFailedMedia((previous) =>
      previous[key] === failed ? previous : { ...previous, [key]: failed },
    );
  }, []);

  function finishPlacement() {
    setDraft(null);
    setDraftText("");
    setDraftError("");
    setMovingId(null);
    setTentativeMove(null);
    setRepositioning(false);
    setAnnotateMode(false);
    setActionError("");
    requestAnimationFrame(() => addButton.current?.focus({ preventScroll: true }));
  }

  function closeNote() {
    const closingId = openId;
    const groupOrigin =
      closingId && noteReturnOriginRef.current?.noteId === closingId
        ? noteReturnOriginRef.current
        : null;
    noteReturnOriginRef.current = null;
    setConfirmDeleteId(null);
    setOpenId(null);
    setEditText(null);
    requestAnimationFrame(() => {
      const container = fieldset.current;
      if (!container) return;
      let target: HTMLElement | null = null;
      if (closingId && groupOrigin) {
        target =
          findGroupTrigger(container, closingId, groupOrigin.clusterId) ??
          container.querySelector<HTMLElement>(`[data-pin-id="${CSS.escape(closingId)}"]`);
      } else if (closingId) {
        target =
          container.querySelector<HTMLElement>(`[data-pin-id="${CSS.escape(closingId)}"]`) ??
          findGroupTrigger(container, closingId);
      }
      (target || noteListButton.current || addButton.current)?.focus({ preventScroll: true });
    });
  }

  function endRepositioning() {
    setRepositioning(false);
    requestAnimationFrame(() => noteInput.current?.focus({ preventScroll: true }));
  }

  function selectNote(id: string | null, highlight = false, origin?: NoteOpenOrigin) {
    if (mediaLocked && editText === null) return;
    requestNoteChange(() => {
      setEditText(null);
      if (!id) {
        closeNote();
        return;
      }
      if (origin?.source === "group") {
        noteReturnOriginRef.current = { noteId: id, clusterId: origin.clusterId };
      } else {
        noteReturnOriginRef.current = null;
      }
      const note = currentNotes.find((item) => item.id === id);
      if (highlight && note) {
        highlightNote(note);
      } else {
        setOpenId(id);
        if (origin?.source === "group") {
          requestAnimationFrame(() => {
            fieldset.current?.querySelector<HTMLElement>("[data-note-details]")?.focus({ preventScroll: true });
          });
        }
      }
    });
  }

  function beginDraft(target: DraftTarget) {
    setOpenId(null);
    setDraft(target);
    setDraftError("");
    if (repositioning) endRepositioning();
  }

  function startMoving(annotationId: string) {
    if (disabled || readOnly) return;
    const annotation = annotations.find((item) => item.id === annotationId);
    if (!annotation) return;
    mainApi?.scrollTo(annotation.mediaIndex, true);
    setSelectedIndex(annotation.mediaIndex);
    setMovingId(annotationId);
    setTentativeMove(null);
    setAnnotateMode(false);
    setDraft(null);
    setDraftError("");
    setOpenId(null);
    setActionError("");
  }

  async function handleSurfaceClick(target: DraftTarget) {
    if (!placing) return;
    if (!movingId) {
      beginDraft(target);
      return;
    }
    if (moveInFlightRef.current) return;

    const currentMoving = annotations.find((annotation) => annotation.id === movingId);
    if (!currentMoving) {
      setMovingId(null);
      setTentativeMove(null);
      setActionError(t("mediaUnavailable"));
      return;
    }
    if (target.mediaIndex !== currentMoving.mediaIndex) {
      mainApi?.scrollTo(currentMoving.mediaIndex, true);
      setSelectedIndex(currentMoving.mediaIndex);
      setActionError(t("unableMoveComment"));
      return;
    }

    moveInFlightRef.current = true;
    setTentativeMove(target);
    setActionError("");
    setSaving(true);
    try {
      await onUpdateAnnotation({
        annotationId: movingId,
        x: target.x,
        y: target.y,
        ...(target.time === undefined ? {} : { time: target.time }),
      });
      setMovingId(null);
      setTentativeMove(null);
      highlightNote({
        ...currentMoving,
        x: target.x,
        y: target.y,
        time: target.time ?? currentMoving.time,
      });
    } catch (error) {
      setActionError(localizeError(error, t));
    } finally {
      moveInFlightRef.current = false;
      setSaving(false);
    }
  }

  async function saveDraft() {
    if (
      disabled ||
      readOnly ||
      !draft ||
      repositioning ||
      !draftText.trim() ||
      saving ||
      draftSaveInFlightRef.current
    ) {
      return;
    }
    draftSaveInFlightRef.current = true;
    setSaving(true);
    setDraftError("");
    setActionError("");
    try {
      await onCreateAnnotation({ ...draft, text: draftText.trim() });
      // Leaving the input mounted or refocusing it would reopen the software keyboard.
      const finished = !workspace || !window.matchMedia("(max-width: 639px)").matches;
      // Rendered at once: Add note must be back on screen before it can take focus.
      flushSync(() => {
        setSavedNoteIndex(draft.mediaIndex);
        setDraft(null);
        setDraftText("");
        setDraftError("");
        if (finished) setAnnotateMode(false);
      });
      if (finished) addButton.current?.focus({ preventScroll: true });
    } catch (error) {
      setDraftError(localizeError(error, t));
    } finally {
      draftSaveInFlightRef.current = false;
      setSaving(false);
    }
  }

  if (media.length === 0) {
    return (
      <div className="grid aspect-video place-items-center text-sm text-muted-foreground">
        {t("noMedia")}
      </div>
    );
  }

  const editingDraft = Boolean(draft && !repositioning);
  const placementStatus = activeIsVideo ? (touch ? copy.videoModeTouch : copy.videoModeStatus) : touch ? copy.imageModeTouch : copy.imageModeStatus;
  const modeStatusText = movingId ? (touch ? copy.moveModeTouch : copy.moveModeStatus) : editingDraft ? copy.draftModeStatus : placementStatus;
  const noteSaved = savedNoteIndex === selectedIndex && !draft && !movingId;

  const zoomKey = (event: KeyboardEvent<HTMLFieldSetElement>) => {
    const photo = zoom.current, target = event.target as Element;
    if (!photo || event.metaKey || event.ctrlKey || event.altKey || !event.currentTarget.contains(target) || target.closest("input, textarea, select")) return;
    const way = photo.zoomed() && !placing ? PAN_KEYS[event.key] : undefined;
    const act = way ? () => photo.pan(...way) : { "+": photo.in, "=": photo.in, "-": photo.out, "0": photo.fit }[event.key];
    if (!act) return;
    event.preventDefault();
    act();
  };

  const status = movingId || annotateMode ? (
    <span role="status">{noteSaved ? `${t("pinAdded")} · ` : ""}{modeStatusText}</span>
  ) : noteSaved ? (
    <span role="status" className="font-medium text-foreground">{t("pinAdded")}</span>
  ) : null;
  /* The main action, so it never wraps to a line below the others. */
  const addNote = !readOnly && !mediaLocked && (
    <Button
      type="button"
      ref={addButton}
      variant="outline"
      onClick={() => {
        setAnnotateMode(true);
        setSavedNoteIndex(null);
        setOpenId(null);
        setListOpen(false);
        setActionError("");
        setDraftError("");
      }}
    >
      <MapPin aria-hidden="true" />
      {t("addPin")}
    </Button>
  );
  const zoomButton = activeItem && !activeIsVideo && !activeMediaFailed && !editingDraft && (
    <IconButton variant="outline" className={full ? "ms-auto" : undefined} label={zoomed ? copy.zoomOut : copy.zoomIn} onClick={() => zoom.current?.toggle()}>
      {zoomed ? <ZoomOut aria-hidden="true" /> : <ZoomIn aria-hidden="true" />}
    </IconButton>
  );
  const quoteFile = !readOnly && !mediaLocked && onQuoteMedia && activeItem && (
    <Button
      type="button"
      variant={full ? "default" : "outline"}
      hint={activeItem.name}
      onClick={() => onQuoteMedia(selectedIndex)}
    >
      <MessageCircle aria-hidden="true" />
      {t(activeIsVideo ? "threadQuoteVideo" : "threadQuotePhoto")}
    </Button>
  );
  const toolbar = (
    <div className={cn("flex shrink-0 flex-wrap items-center gap-1.5", !full && "justify-end")}>
      {full ? status && <p className="basis-full text-sm leading-5 text-muted-foreground">{status}</p> : (
        <p className={cn("mr-auto text-sm leading-5 text-muted-foreground", status && "flex-1 basis-40")}>
          {status ?? (
            <span className={workspace ? "max-sm:sr-only" : undefined}>
              {selectedIndex + 1} / {media.length}
            </span>
          )}
        </p>
      )}
      {full && quoteFile}
      {addNote}
      {!full && zoomButton}
      {!mediaLocked && !readOnly && renderImageAction?.(selectedIndex)}
      {repositioning && (
        <Button
          type="button"
          variant="ghost"
          className="shrink-0"
          onClick={endRepositioning}
        >
          {t("cancelMove")}
        </Button>
      )}
      {!readOnly && (movingId || annotateMode) && !draft && (
        <Button
          type="button"
          variant="ghost"
          className="shrink-0"
          onClick={() => requestNoteChange(finishPlacement)}
          disabled={saving}
        >
          {t(movingId ? "cancelMove" : "placementDone")}
        </Button>
      )}
      {!full && quoteFile}
      {full && zoomButton}
      {workspace && !full && !annotateMode && !movingId && !noteUnavailableWhileEditing && currentNotes.length > 0 && (
        <IconButton
          ref={noteListButton}
          variant="outline"
          aria-expanded={listOpen}
          label={t("noteListCount", { count: currentNotes.length })}
          onClick={() => setListOpen((open) => !open)}
        >
          <MessageSquareText aria-hidden="true" />
        </IconButton>
      )}
    </div>
  );

  const photos = (
    <Carousel
      ref={stage}
      setApi={setMainApi}
      opts={carouselOpts}
      keyboardNavigation={!mediaLocked}
      inertOffscreenSlides
      // Arrow keys work as soon as the window is open.
      {...(full && activeItem ? { tabIndex: -1, "data-photo-stage": "", "aria-label": copy.activeMediaAnnouncement(activeIsVideo ? "video" : "photo", selectedIndex + 1, media.length, activeItem.name) } : {})}
      className={cn(
        "overflow-hidden bg-black",
        full ? "outline-none" : "rounded-lg border",
        workspace && "room:min-h-14 room:flex-1 room:[&>div:first-child]:h-full",
      )}
    >
      <CarouselContent className={cn("-ml-0", workspace && "room:h-full")}>
        {media.map((item, index) => {
          const Slide = isVideoMedia(item) ? VideoSlide : ImageSlide;
          const isSelected = index === selectedIndex;
          const activeMovingPin =
            repositioning && draft
              ? { id: "draft", x: draft.x, y: draft.y, time: draft.time }
              : tentativeMove && tentativeMove.mediaIndex === index && movingId
                ? { id: movingId, x: tentativeMove.x, y: tentativeMove.y, time: tentativeMove.time }
                : movingAnnotation;
          return (
            <CarouselItem
              key={item.key}
              slideIndex={index}
              inert={!isSelected || undefined}
              aria-hidden={!isSelected || undefined}
              className={cn("pl-0", workspace && "room:flex room:h-full room:min-h-0 room:flex-col")}
            >
              {isSelected && (
                <Slide
                  item={item}
                  index={index}
                  active={isSelected}
                  savedTime={videoTimesRef.current[item.key]}
                  onTimeChange={handleVideoTimeChange}
                  onLoadErrorChange={handleMediaLoadErrorChange}
                  onShown={() => fetchPhoto(media[index + 1])}
                  zoomRef={zoom}
                  onZoomed={setZoomed}
                  annotations={annotations.filter((note) => note.mediaIndex === index)}
                  annotateMode={placing}
                  movingPin={activeMovingPin}
                  tentativePin={
                    tentativeMove &&
                    tentativeMove.mediaIndex === index &&
                    tentativeMove.x !== undefined &&
                    tentativeMove.y !== undefined
                      ? { x: tentativeMove.x, y: tentativeMove.y }
                      : null
                  }
                  draft={draft?.mediaIndex === index && !repositioning ? draft : null}
                  workspace={workspace}
                  pinsPassive={annotateMode || Boolean(movingId)}
                  focus={focus}
                  openId={openId}
                  onOpenChange={(id, origin) => selectNote(id, false, origin)}
                  onSurfaceClick={handleSurfaceClick}
                />
              )}
            </CarouselItem>
          );
        })}
      </CarouselContent>
      {media.length > 1 && !mediaLocked ? (
        <>
          <CarouselPrevious className="left-2 border-none bg-black/50 text-white hover:bg-black/70" />
          <CarouselNext className="right-2 border-none bg-black/50 text-white hover:bg-black/70" />
        </>
      ) : null}
    </Carousel>
  );

  const below = (
    <>
      {media.length > 1 && <div className={cn("flex shrink-0 items-center gap-2", mediaLocked && "hidden")}>
        <MediaViewerThumbnails
          media={media}
          selectedIndex={selectedIndex}
          locked={mediaLocked}
          workspace={workspace}
          full={full}
          setApi={setThumbApi}
          onSelect={showMedia}
        />
        {!readOnly && renderStripAction?.(selectedIndex)}
      </div>}

      {noteUnavailableWhileEditing && (
        <div
          className={cn(
            "shrink-0 space-y-2 border-t pt-2",
            workspace && "room:max-h-[calc(100%-4rem)] room:overflow-y-auto",
          )}
        >
          <Notice tone="warning">{t(readOnly ? "readOnlyNoteDraft" : "removedNoteDraft")}</Notice>
          <Textarea
            rows={2}
            readOnly
            value={editText}
            aria-label={t("unsavedNoteText")} className="min-h-16"
          />
          <Button type="button" variant="outline" onClick={() => requestNoteChange(closeNote)}>
            {t("closeNote")}
          </Button>
        </div>
      )}
      {full && !noteUnavailableWhileEditing && !annotateMode && !movingId && !selectedNote && currentNotes.length > 0 && (
        <ul className="max-h-28 overflow-y-auto">
          {currentNotes.map((note) => (
            <li key={note.id}>
              <button
                type="button"
                onClick={() => selectNote(note.id, true)}
                className="flex min-h-control w-full items-center gap-2 rounded-lg py-1 text-start text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                <span className="grid size-6 shrink-0 place-items-center rounded-full bg-primary text-xs font-bold text-primary-foreground">{note.label}</span>
                <span className="line-clamp-2 min-w-0 flex-1">{note.text}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {!noteUnavailableWhileEditing && !annotateMode && !movingId && (selectedNote || (listOpen && currentNotes.length > 0)) && (
        <div className={cn("shrink-0", workspace && "room:max-h-[52%] room:overflow-y-auto")}>
          {workspace && listOpen && (
            <ul className="flex max-h-24 flex-wrap gap-1 overflow-y-auto pb-1">
              {currentNotes.map((note) => (
                <li key={note.id}>
                  <Button
                    type="button"
                    variant={openId === note.id ? "default" : "outline"}
                    aria-pressed={openId === note.id}
                    onClick={() => selectNote(note.id, true)}
                  >
                    {t("noteLabel", { number: note.label })}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          {selectedNote && (
            <PinDetails
              key={selectedNote.id}
              annotation={selectedNote}
              readOnly={readOnly}
              allowDeleteRecovery={allowDeleteRecovery}
              editText={editText}
              setEditText={setEditText}
              onCancelEdit={() => requestNoteChange(() => setEditText(null))}
              onClose={() => requestNoteChange(closeNote)}
              onUpdate={onUpdateAnnotation}
              onMove={startMoving}
              onDelete={onDeleteAnnotation}
              onDeleted={closeNote}
              onBusyChange={setPanelBusy}
              confirmDelete={confirmingDeletion}
              onConfirmDeleteChange={(open) => setConfirmDeleteId(open ? selectedNote.id : null)}
              onQuote={onQuoteAnnotation}
            />
          )}
        </div>
      )}

      {draft && !repositioning && (
        <AnnotationDraftForm
          target={draft}
          text={draftText}
          error={draftError}
          saving={saving}
          workspace={workspace}
          inputRef={noteInput}
          onTextChange={(text) => {
            setDraftText(text);
            if (draftError) setDraftError("");
          }}
          onReposition={() => setRepositioning(true)}
          onCancel={() => requestNoteChange(finishPlacement)}
          onSave={() => void saveDraft()}
        />
      )}
    </>
  );
  const problem = actionError ? <Notice className="shrink-0">{actionError}</Notice> : null;

  return (
    <fieldset
      ref={fieldset}
      disabled={disabled}
      className={cn(
        "min-w-0",
        !full && "space-y-2",
        workspace && "room:flex room:min-h-0 room:flex-1 room:flex-col room:space-y-0",
        workspace && !full && "room:gap-2",
      )}
      onKeyDownCapture={zoomKey}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || discard || confirmingDeletion || !(mediaLocked || selectedNote)) {
          return;
        }
        // Confirmation dialogs render in portals. Their Escape belongs to that dialog.
        if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
        event.preventDefault();
        event.stopPropagation();
        if (repositioning) endRepositioning();
        else requestNoteChange(mediaLocked && editText === null ? finishPlacement : closeNote);
      }}
    >
      <span className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {navAnnouncement}
      </span>

      {full ? (
        <>
          {photos}
          <div className="max-h-[60%] shrink-0 space-y-2 overflow-y-auto border-t px-3 pb-[calc(.5rem+env(safe-area-inset-bottom))] pt-2 sm:px-4">
            {problem}
            {below}
            {!editingDraft && toolbar}
          </div>
        </>
      ) : (
        <>
          {toolbar}
          {problem}
          {photos}
          {below}
        </>
      )}

      <AlertDialog
        open={discard !== null}
        onOpenChange={(open) => {
          if (!open) setDiscard(null);
        }}
        title={t("discardNoteTitle")}
        description={t("discardNoteDescription")}
        confirmLabel={t("discardChanges")}
        cancelLabel={t("keepEditing")}
        onConfirm={() => discard?.action()}
      />
    </fieldset>
  );
});
