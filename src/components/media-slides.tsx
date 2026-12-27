import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { mediaUxCopy } from "@/lib/media-ux-copy";
import { smallPictureUrl } from "@/lib/small-picture";
import { formatClock, type Annotation, type MediaItem } from "@/lib/types";
import { cn } from "@/lib/utils";
import { AlertCircle, RotateCcw } from "lucide-react";
import {
  type CSSProperties,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Ref,
} from "react";

import { DraftPin, PinMarker } from "./annotation-overlays";
import { useImageZoom } from "./image-zoom";
import { useZoomGestures } from "./image-zoom-gestures";
import type { DraftTarget, FocusRequest, NoteOpenOrigin } from "./media-viewer";
import { NoteTimeline } from "./note-timeline";

type PinPosition = Pick<Annotation, "id" | "x" | "y" | "time">;

/** What the buttons and keys around a photo do with it. */
export type PhotoZoom = {
  zoomed: () => boolean;
  in: () => void; out: () => void; fit: () => void;
  /** Close enough to read, or the whole photo again. */
  toggle: () => void;
  /** Moves by parts of what is on the screen. */
  pan: (x: number, y: number) => void;
};

type SlideProps = {
  item: MediaItem;
  index: number;
  active?: boolean;
  savedTime?: number;
  onTimeChange?: (key: string, time: number) => void;
  onLoadErrorChange?: (key: string, failed: boolean) => void;
  /** The photo is on screen, so the line is free for the next one. */
  onShown?: () => void;
  zoomRef?: Ref<PhotoZoom>;
  onZoomed?: (zoomed: boolean) => void;
  annotations: Annotation[];
  annotateMode: boolean;
  movingPin?: PinPosition;
  tentativePin?: { x: number; y: number } | null;
  workspace: boolean;
  pinsPassive: boolean;
  draft: DraftTarget | null;
  focus: FocusRequest;
  openId: string | null;
  onOpenChange: (id: string | null, origin?: NoteOpenOrigin) => void;
  onSurfaceClick: (target: DraftTarget) => void;
};

function relativePoint(event: React.MouseEvent, element: Element) {
  const rect = element.getBoundingClientRect();
  const clamp = (value: number) => Math.min(1, Math.max(0, value));
  return {
    x: clamp((event.clientX - rect.left) / rect.width),
    y: clamp((event.clientY - rect.top) / rect.height),
  };
}

type Point = { x: number; y: number };

/** Keyboard and pointer placements both commit normalized media coordinates. */
function usePinPosition<T extends HTMLElement>(placing: boolean, movingPin?: PinPosition) {
  const { t } = useI18n();
  const surface = useRef<T>(null);
  const [keyboardUsed, setKeyboardUsed] = useState(false);
  const [keyboardFocused, setKeyboardFocused] = useState(false);
  const [point, setPoint] = useState<Point>({ x: 0.5, y: 0.5 });

  useEffect(() => {
    if (!placing) {
      setKeyboardFocused(false);
      return;
    }
    setKeyboardUsed(false);
    setPoint({ x: movingPin?.x ?? 0.5, y: movingPin?.y ?? 0.5 });
    surface.current?.focus({ preventScroll: true });
  }, [placing, movingPin?.id, movingPin?.x, movingPin?.y]);

  function onFocus(event: React.FocusEvent<T>) {
    try {
      setKeyboardFocused(event.currentTarget.matches(":focus-visible"));
    } catch {
      setKeyboardFocused(false);
    }
  }

  function onBlur() {
    setKeyboardFocused(false);
  }

  function onKeyDown(event: React.KeyboardEvent, commit: (point: Point) => void) {
    const offsets: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    const offset = offsets[event.key];
    if (offset) {
      event.preventDefault();
      setKeyboardUsed(true);
      const step = event.shiftKey ? 10 : 1;
      const adjust = (value: number, direction: number) =>
        Math.max(0, Math.min(100, Math.round(value * 100) + direction * step)) / 100;
      setPoint((previous) => ({
        x: adjust(previous.x, offset[0]),
        y: adjust(previous.y, offset[1]),
      }));
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      commit(point);
    }
  }

  const position = t("pinPosition", { x: Math.round(point.x * 100), y: Math.round(point.y * 100) });
  return { surface, point, position, onKeyDown, onFocus, onBlur, keyboardUsed, keyboardFocused };
}

function PlacementHint({ position }: { position: string }) {
  const { t } = useI18n();
  return (
    <p className="w-full shrink-0 px-3 py-2 text-sm text-white [@media(pointer:coarse)]:sr-only">
      {t("pinKeyboardHint")} <span role="status">{position}</span>
    </p>
  );
}

/** Tracks one file that may fail to load. A retry mounts the element again. */
function useMediaLoad(item: MediaItem, onLoadErrorChange: SlideProps["onLoadErrorChange"]) {
  const [failed, setFailed] = useState(false);
  const [retryKey, setRetryKey] = useState(0);

  useEffect(() => {
    setFailed(false);
    setRetryKey(0);
    onLoadErrorChange?.(item.key, false);
  }, [item.key, item.url, onLoadErrorChange]);

  const report = (broken: boolean) => {
    setFailed(broken);
    onLoadErrorChange?.(item.key, broken);
  };
  return {
    failed,
    retryKey,
    onLoaded: () => report(false),
    onFailed: () => report(true),
    retry: () => {
      setRetryKey((count) => count + 1);
      report(false);
    },
  };
}

/** Every pin over one file: saved notes, the note being written and the spot being chosen. */
function SlidePins({
  annotations,
  placement,
  movingPin,
  tentativePin,
  pinsPassive,
  draft,
  focus,
  openId,
  onOpenChange,
}: Pick<SlideProps, "annotations" | "movingPin" | "tentativePin" | "pinsPassive" | "draft" | "focus" | "openId" | "onOpenChange"> & {
  /** Set only while a spot is being chosen. */
  placement: Pick<ReturnType<typeof usePinPosition>, "point" | "keyboardUsed" | "keyboardFocused"> | null;
}) {
  const showChosenSpot = placement && (placement.keyboardUsed || placement.keyboardFocused || movingPin || draft);
  return (
    <>
      {showChosenSpot && !tentativePin ? <DraftPin {...placement.point} /> : null}
      {tentativePin ? <DraftPin x={tentativePin.x} y={tentativePin.y} /> : null}
      {annotations.map((annotation) =>
        annotation.x === undefined || annotation.y === undefined ? null : (
          <PinMarker
            key={annotation.id}
            annotation={annotation}
            highlighted={focus?.id === annotation.id || openId === annotation.id}
            passive={pinsPassive}
            onClick={() => onOpenChange(openId === annotation.id ? null : annotation.id)}
          />
        ),
      )}
      {draft && draft.x !== undefined && draft.y !== undefined ? <DraftPin x={draft.x} y={draft.y} /> : null}
    </>
  );
}

function MediaLoadFallback({ name, onRetry }: { name: string; onRetry: () => void }) {
  const { language } = useI18n();
  const copy = mediaUxCopy(language);
  return (
    <div
      role="alert"
      className="flex max-w-sm flex-col items-center justify-center gap-3 px-6 py-8 text-center text-white"
    >
      <AlertCircle className="size-7 text-media-mark" aria-hidden="true" />
      <div className="space-y-1">
        <p className="text-sm font-medium [overflow-wrap:anywhere]">{name}</p>
        <p className="text-xs text-white/80">{copy.mediaLoadFailed}</p>
      </div>
      <Button
        type="button"
        variant="outline"
        className="border-white/50 text-white hover:bg-white/10"
        onClick={onRetry}
      >
        <RotateCcw aria-hidden="true" />
        {copy.retryFile}
      </Button>
    </div>
  );
}

/** The small copy the lists already have, in the photo's place until the photo itself arrives. */
function PhotoAhead({ url }: { url: string }) {
  const small = smallPictureUrl(url);
  const [failed, setFailed] = useState(false);
  if (small === url || failed) return null;
  return <img aria-hidden alt="" src={small} onError={() => setFailed(true)} className="pointer-events-none absolute inset-2 h-[calc(100%-1rem)] w-[calc(100%-1rem)] select-none object-contain blur-[2px]" />;
}

export function ImageSlide({
  item,
  index,
  onLoadErrorChange,
  onShown,
  zoomRef,
  onZoomed,
  annotations,
  annotateMode,
  movingPin,
  tentativePin,
  workspace,
  pinsPassive,
  draft,
  focus,
  openId,
  onOpenChange,
  onSurfaceClick,
}: SlideProps) {
  const { t } = useI18n();
  const { failed, retryKey, retry, onLoaded, onFailed } = useMediaLoad(item, onLoadErrorChange);
  const [shownUrl, setShownUrl] = useState<string>();
  const effectiveAnnotate = annotateMode && !failed;
  const placement = usePinPosition<HTMLImageElement>(effectiveAnnotate, movingPin);
  const photoArea = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const known = !failed && size.width > 0 && size.height > 0;
  // A small photo keeps its own size until somebody zooms.
  const zoom = useImageZoom(size.width || 1, size.height || 1, 1);
  const zoomed = known && zoom.canZoomOut;
  useZoomGestures(zoom, size.width, size.height, known);
  useImperativeHandle(zoomRef, () => ({
    zoomed: () => zoomed,
    in: known ? zoom.zoomIn : () => undefined, out: zoom.zoomOut, fit: zoom.fit,
    toggle: zoomed ? zoom.fit : known ? () => zoom.zoomTo(zoom.closeUp) : () => undefined,
    pan: (x, y) => {
      const view = zoom.viewport.current;
      view?.scrollBy({ left: x * view.clientWidth, top: y * view.clientHeight });
    },
  }));
  useEffect(() => onZoomed?.(zoomed), [onZoomed, zoomed]);

  useLayoutEffect(() => {
    const area = photoArea.current;
    if (!workspace || !area) return;
    // Measured here because a CSS size container (100cqh) can make Chromium drop the photo while a pin is moved.
    const observer = new ResizeObserver(([entry]) =>
      area.style.setProperty("--photo-height", `${entry.contentRect.height}px`),
    );
    observer.observe(area);
    return () => observer.disconnect();
  }, [workspace]);

  return (
    <>
      {effectiveAnnotate && <PlacementHint position={placement.position} />}
      <div
        ref={photoArea}
        className={cn(
          "relative flex h-[42vh] items-center justify-center p-2 sm:h-[48vh]",
          workspace && "room:min-h-0 room:flex-1",
        )}
      >
        {!failed && shownUrl !== item.url && <PhotoAhead key={item.url} url={item.url} />}
        <div ref={zoom.stage} className="absolute inset-2 flex items-center justify-center">
          {failed ? (
            <MediaLoadFallback name={item.name} onRetry={retry} />
          ) : (
            <div
              ref={zoom.viewport}
              data-zoomed={zoomed || undefined}
              // The browser's own pinch and double tap would enlarge the whole page.
              className={cn(zoomed
                ? "absolute -inset-2 flex touch-pan-x touch-pan-y overflow-auto overscroll-contain cursor-grab data-[dragging]:cursor-grabbing"
                : "inline-flex max-h-full max-w-full touch-pan-y")}
            >
              <div className={cn("relative", zoomed ? "m-auto shrink-0" : "inline-flex max-h-full max-w-full")} style={zoomed ? zoom.display : undefined}>
                <img
                  key={retryKey}
                  src={item.url}
                  alt={item.name}
                  draggable={false}
                  ref={placement.surface}
                  data-pin-surface={effectiveAnnotate ? true : undefined}
                  role={effectiveAnnotate ? "button" : undefined}
                  aria-label={effectiveAnnotate ? t("markPoint") : undefined}
                  tabIndex={effectiveAnnotate ? 0 : undefined}
                  onFocus={effectiveAnnotate ? placement.onFocus : undefined}
                  onBlur={effectiveAnnotate ? placement.onBlur : undefined}
                  onLoad={(event) => {
                    setSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight });
                    setShownUrl(item.url);
                    onLoaded();
                    onShown?.();
                  }}
                  onError={onFailed}
                  onKeyDown={(event) => {
                    if (effectiveAnnotate) {
                      placement.onKeyDown(event, (point) =>
                        onSurfaceClick({ mediaIndex: index, kind: "point", ...point }),
                      );
                    }
                  }}
                  className={cn(
                    zoomed ? "size-full max-w-none" : [
                      "max-h-[calc(42vh-1rem)] max-w-full object-contain sm:max-h-[calc(48vh-1rem)]",
                      workspace && "room:max-h-[var(--photo-height)]",
                    ],
                    // Without it, black words on a clear background are gone.
                    shownUrl === item.url && "bg-white",
                    effectiveAnnotate && "cursor-crosshair",
                  )}
                  onClick={(event) => {
                    if (!effectiveAnnotate) {
                      onOpenChange(null);
                      return;
                    }
                    const { x, y } = relativePoint(event, event.currentTarget);
                    onSurfaceClick({ mediaIndex: index, kind: "point", x, y });
                  }}
                />
                <SlidePins
                  annotations={annotations}
                  placement={effectiveAnnotate ? placement : null}
                  movingPin={movingPin}
                  tentativePin={tentativePin}
                  pinsPassive={pinsPassive}
                  draft={draft}
                  focus={focus}
                  openId={openId}
                  onOpenChange={onOpenChange}
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
}

export function VideoSlide({
  item,
  index,
  active = true,
  savedTime,
  onTimeChange,
  onLoadErrorChange,
  annotations,
  annotateMode,
  movingPin,
  tentativePin,
  workspace,
  pinsPassive,
  draft,
  focus,
  openId,
  onOpenChange,
  onSurfaceClick,
}: SlideProps) {
  const { t } = useI18n();
  const videoRef = useRef<HTMLVideoElement>(null);
  const poster = smallPictureUrl(item.url);
  const { failed, retryKey, retry, onLoaded, onFailed } = useMediaLoad(item, onLoadErrorChange);
  const effectiveAnnotate = annotateMode && !failed;
  const placement = usePinPosition<HTMLButtonElement>(effectiveAnnotate, movingPin);
  const [duration, setDuration] = useState(0);
  const videoArea = useRef<HTMLDivElement>(null);
  const [videoRatio, setVideoRatio] = useState(16 / 9);
  const [videoWidth, setVideoWidth] = useState(0);
  const [currentTime, setCurrentTime] = useState(savedTime ?? 0);
  const restoredSavedTimeRef = useRef(false);
  const soughtFocusRef = useRef<FocusRequest>(null);
  const onTimeChangeRef = useRef(onTimeChange);
  onTimeChangeRef.current = onTimeChange;
  const itemKeyRef = useRef(item.key);
  itemKeyRef.current = item.key;

  useEffect(() => {
    restoredSavedTimeRef.current = false;
  }, [item.key, item.url]);

  useEffect(() => {
    const video = videoRef.current;
    if (!active && video) {
      video.pause();
      onTimeChangeRef.current?.(itemKeyRef.current, video.currentTime);
    }
  }, [active]);

  useEffect(() => {
    const video = videoRef.current;
    return () => {
      if (video) {
        video.pause();
        onTimeChangeRef.current?.(itemKeyRef.current, video.currentTime);
      }
    };
  }, [item.key, retryKey]);

  useLayoutEffect(() => {
    const area = videoArea.current;
    if (!workspace || !area) return;
    // Keep the playback and pin surface aligned as the timeline takes space.
    const measure = () => setVideoWidth(Math.min(area.clientWidth, area.clientHeight * videoRatio));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    return () => observer.disconnect();
  }, [workspace, videoRatio]);

  const timeMarks = useMemo(
    () =>
      annotations
        .filter((annotation) => annotation.time !== undefined)
        .sort((a, b) => (a.time ?? 0) - (b.time ?? 0)),
    [annotations],
  );

  useEffect(() => {
    // One request seeks once: later changes to the notes must not pull playback back.
    if (!focus || soughtFocusRef.current === focus) return;
    const target = annotations.find((annotation) => annotation.id === focus.id);
    if (!target || target.time === undefined) return;
    const video = videoRef.current;
    if (!video) return;
    const seekTo = target.time;
    const applySeek = () => {
      const clamped = duration > 0 ? Math.min(seekTo, duration) : seekTo;
      video.currentTime = clamped;
      video.pause();
      setCurrentTime(clamped);
      onTimeChangeRef.current?.(itemKeyRef.current, clamped);
      restoredSavedTimeRef.current = true;
      soughtFocusRef.current = focus;
    };
    if (video.readyState >= 1) {
      applySeek();
      return;
    }
    video.addEventListener("loadedmetadata", applySeek, { once: true });
    return () => video.removeEventListener("loadedmetadata", applySeek);
  }, [focus, annotations, duration]);

  const syncDuration = useCallback(
    (video: HTMLVideoElement) => {
      const nextDuration = Number.isFinite(video.duration) ? video.duration : 0;
      setDuration(nextDuration);
      if (video.videoWidth && video.videoHeight) setVideoRatio(video.videoWidth / video.videoHeight);
      if (
        !restoredSavedTimeRef.current &&
        !focus &&
        savedTime !== undefined &&
        savedTime > 0 &&
        nextDuration > 0
      ) {
        restoredSavedTimeRef.current = true;
        const clamped = Math.min(savedTime, nextDuration);
        video.currentTime = clamped;
        video.pause();
        setCurrentTime(clamped);
      }
    },
    [focus, savedTime],
  );

  useEffect(() => {
    if (!effectiveAnnotate || !videoRef.current) return;
    const video = videoRef.current;
    video.pause();
    syncDuration(video);
  }, [effectiveAnnotate, syncDuration]);

  // Moving a note starts at its time. This stays apart from the effect above, which
  // also runs when a highlight ends and would undo the time picked since.
  useEffect(() => {
    const video = videoRef.current;
    if (!effectiveAnnotate || !video || movingPin?.time === undefined || duration <= 0) return;
    video.currentTime = Math.min(movingPin.time, duration);
    setCurrentTime(video.currentTime);
  }, [effectiveAnnotate, movingPin?.time, duration]);

  function place(point: Point) {
    const video = videoRef.current;
    if (!video) return;
    video.pause();
    onSurfaceClick({ mediaIndex: index, kind: "time", ...point, time: video.currentTime });
  }

  function jumpTo(annotation: Annotation, origin?: NoteOpenOrigin) {
    if (annotation.time === undefined) return;
    const video = videoRef.current;
    if (video) {
      video.currentTime = annotation.time;
      video.pause();
    }
    setCurrentTime(annotation.time);
    onTimeChangeRef.current?.(item.key, annotation.time);
    onOpenChange(annotation.id, origin);
  }

  const isPinVisible = (annotation: Annotation) =>
    annotation.time === undefined ||
    Math.abs(currentTime - annotation.time) < 0.8 ||
    focus?.id === annotation.id ||
    openId === annotation.id;

  return (
    <>
      {effectiveAnnotate && (
        <>
          <PlacementHint position={placement.position} />
          {duration > 0 && (
            <label className="flex shrink-0 items-center gap-2 px-3 pb-2 text-sm text-white">
              {t("pinAtTime", { time: formatClock(currentTime) })}
              <input
                type="range"
                className="min-h-control min-w-0 flex-1"
                min={0}
                max={duration}
                step={0.1}
                value={currentTime}
                aria-valuetext={formatClock(currentTime)}
                onChange={(event) => {
                  const next = Number(event.target.value);
                  setCurrentTime(next);
                  if (videoRef.current) videoRef.current.currentTime = next;
                  onTimeChangeRef.current?.(item.key, next);
                }}
              />
            </label>
          )}
        </>
      )}
      <div
        className={cn(
          "flex min-h-[42vh] flex-col items-center justify-center gap-2 p-2 sm:min-h-[48vh]",
          workspace && "room:min-h-0 room:flex-1 room:overflow-y-auto",
        )}
      >
        {failed ? (
          <MediaLoadFallback name={item.name} onRetry={retry} />
        ) : (
          <>
            <div
              ref={videoArea}
              className={cn(
                "contents",
                workspace && "room:grid room:min-h-0 room:w-full room:flex-1 room:place-items-center",
              )}
            >
              <div
                className={cn(
                  "relative inline-flex max-h-full min-h-0 max-w-full",
                  workspace && "room:aspect-[var(--video-ratio)] room:w-[var(--video-width)]",
                )}
                style={
                  workspace
                    ? ({ "--video-ratio": videoRatio, "--video-width": `${videoWidth}px` } as CSSProperties)
                    : undefined
                }
              >
                <video
                  key={retryKey}
                  ref={videoRef}
                  src={item.url}
                  poster={poster === item.url ? undefined : poster}
                  aria-label={item.name}
                  controls={!pinsPassive}
                  playsInline
                  preload="metadata"
                  className={cn(
                    "max-h-[34vh] max-w-full sm:max-h-[40vh]",
                    workspace && "room:size-full room:max-h-none room:object-contain",
                  )}
                  onLoadedMetadata={(event) => {
                    onLoaded();
                    syncDuration(event.currentTarget);
                  }}
                  onDurationChange={(event) => syncDuration(event.currentTarget)}
                  onTimeUpdate={(event) => {
                    const next = event.currentTarget.currentTime;
                    setCurrentTime(next);
                    onTimeChangeRef.current?.(item.key, next);
                  }}
                  onError={onFailed}
                  onClick={() => {
                    if (!effectiveAnnotate) onOpenChange(null);
                  }}
                />
                {effectiveAnnotate ? (
                  <button
                    type="button"
                    data-pin-surface
                    ref={placement.surface}
                    onFocus={placement.onFocus}
                    onBlur={placement.onBlur}
                    onKeyDown={(event) => placement.onKeyDown(event, place)}
                    aria-label={t("markPoint")}
                    className="absolute inset-0 z-10 cursor-crosshair"
                    onClick={(event) => {
                      place(event.detail === 0 ? placement.point : relativePoint(event, event.currentTarget));
                    }}
                  />
                ) : null}
                <SlidePins
                  annotations={annotations.filter(isPinVisible)}
                  placement={effectiveAnnotate ? placement : null}
                  movingPin={movingPin}
                  tentativePin={tentativePin}
                  pinsPassive={pinsPassive}
                  draft={draft}
                  focus={focus}
                  openId={openId}
                  onOpenChange={onOpenChange}
                />
              </div>
            </div>
            {timeMarks.length > 0 ? (
              <NoteTimeline
                marks={timeMarks}
                duration={duration}
                currentTime={currentTime}
                passive={pinsPassive}
                onJump={jumpTo}
              />
            ) : null}
          </>
        )}
      </div>
    </>
  );
}
