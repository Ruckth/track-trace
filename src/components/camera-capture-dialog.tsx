import { useState } from "react";
import { CameraView, type CameraViewHandle } from "@/components/camera-view";
import { Dialog } from "@/components/ui/dialog";
import { useI18n } from "@/lib/i18n";
import { computeMediaCapacity } from "@/lib/media-ux-copy";
import type { PendingMedia } from "@/lib/types";

/** The camera over a new issue. The chat shows the same view without a window. */
export function CameraCaptureDialog({ open, onOpenChange, items, place, onFiles, onRemove, handle }: {
  open: boolean; onOpenChange: (open: boolean) => void;
  items: PendingMedia[]; place: string;
  onFiles: (files: File[]) => void; onRemove: (photo: PendingMedia) => void;
  /** Closes it as its button does, for the Back button of a phone. */
  handle: React.RefObject<CameraViewHandle | null>;
}) {
  const { t } = useI18n();
  return <Dialog bare open={open} title={t("camera")} mobileWorkspace onOpenChange={next => { if (!next) handle.current?.requestClose(); }}
    initialFocus={() => document.querySelector<HTMLElement>("[data-camera-close]")}>
    <div className="flex min-h-0 flex-1 flex-col sm:h-[min(44rem,calc(100dvh-2.5rem))] sm:flex-none">
      <Camera items={items} place={place} onFiles={onFiles} onRemove={onRemove} onClose={() => onOpenChange(false)} handle={handle} />
    </div>
  </Dialog>;
}

function Camera({ items, place, onFiles, onRemove, onClose, handle }: { items: PendingMedia[]; place: string; onFiles: (files: File[]) => void; onRemove: (photo: PendingMedia) => void; onClose: () => void; handle: React.RefObject<CameraViewHandle | null> }) {
  const [before] = useState(() => new Set(items.map(item => item.id)));
  return <CameraView ref={handle} place={place}
    photos={items.filter(item => !item.isVideo && !before.has(item.id))} free={computeMediaCapacity(items).imageRemaining}
    onFiles={onFiles} onRemove={onRemove} onUse={onClose} onClose={onClose} />;
}
