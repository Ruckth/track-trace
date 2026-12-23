import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { useI18n } from "@/lib/i18n";
import { mediaUxCopy } from "@/lib/media-ux-copy";
import type { MediaItem } from "@/lib/types";
import { cn } from "@/lib/utils";
import { RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import { type CSSProperties, useEffect, useRef, useState } from "react";

const ZOOM_STEPS = [0.5, 0.75, 1, 1.5, 2, 3] as const;

export function ImageInspectDialog({
  open,
  onOpenChange,
  item,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  item: MediaItem;
}) {
  const { language } = useI18n();
  const copy = mediaUxCopy(language);
  const viewportRef = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<"fit" | "zoom">("fit");
  const [scale, setScale] = useState(1);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);

  useEffect(() => {
    if (!open) return;
    setMode("fit");
    setScale(1);
  }, [open, item.key]);

  function resetView() {
    setMode("fit");
    setScale(1);
    if (viewportRef.current) {
      viewportRef.current.scrollTo({ top: 0, left: 0 });
    }
  }

  function setActualSize() {
    setMode("zoom");
    setScale(1);
  }

  function stepZoom(direction: 1 | -1) {
    if (mode === "fit") {
      setMode("zoom");
      setScale(direction > 0 ? 1 : 0.75);
      return;
    }
    const index = ZOOM_STEPS.findIndex((value) => value >= scale - 0.001);
    const currentIndex = index < 0 ? ZOOM_STEPS.length - 1 : index;
    const nextIndex = Math.min(ZOOM_STEPS.length - 1, Math.max(0, currentIndex + direction));
    setScale(ZOOM_STEPS[nextIndex]);
  }

  const zoomedStyle: CSSProperties | undefined =
    mode === "zoom" && naturalSize
      ? {
          width: `${Math.round(naturalSize.width * scale)}px`,
          height: `${Math.round(naturalSize.height * scale)}px`,
        }
      : mode === "zoom"
        ? { width: `${Math.round(scale * 100)}%` }
        : undefined;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={copy.inspectDialogTitle(item.name)}
      placement="fullscreen"
      mobileWorkspace
    >
      <div className="flex min-h-0 flex-1 flex-col gap-3">
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            aria-label={copy.zoomOut}
            disabled={mode === "zoom" && scale <= ZOOM_STEPS[0]}
            onClick={() => stepZoom(-1)}
          >
            <ZoomOut aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant={mode === "zoom" && scale === 1 ? "default" : "outline"}
            aria-pressed={mode === "zoom" && scale === 1}
            onClick={setActualSize}
          >
            {copy.zoomActual}
          </Button>
          <Button
            type="button"
            variant="outline"
            aria-label={copy.zoomIn}
            disabled={mode === "zoom" && scale >= ZOOM_STEPS[ZOOM_STEPS.length - 1]}
            onClick={() => stepZoom(1)}
          >
            <ZoomIn aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={mode === "fit"}
            onClick={resetView}
          >
            <RotateCcw aria-hidden="true" />
            {copy.zoomReset}
          </Button>
          <span role="status" className="ml-auto text-xs font-medium text-muted-foreground">
            {copy.zoomLevel(Math.round(scale * 100), mode)}
          </span>
        </div>

        <div
          ref={viewportRef}
          className={cn(
            "min-h-[60dvh] flex-1 overflow-auto rounded-lg border bg-black p-2",
            mode === "fit" && "flex items-center justify-center",
          )}
        >
          <img
            src={item.url}
            alt={item.name}
            draggable={false}
            onLoad={(event) => {
              const image = event.currentTarget;
              if (image.naturalWidth > 0 && image.naturalHeight > 0) {
                setNaturalSize({ width: image.naturalWidth, height: image.naturalHeight });
              }
            }}
            style={zoomedStyle}
            className={cn(
              mode === "fit" ? "max-h-full max-w-full object-contain" : "block max-w-none shrink-0",
            )}
          />
        </div>
      </div>
    </Dialog>
  );
}
