import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { CameraView, type CameraViewHandle } from "@/components/camera-view";
import { useI18n } from "@/lib/i18n";
import { computeMediaCapacity, partitionMediaFiles } from "@/lib/media-ux-copy";
import type { PendingMedia, Ticket } from "@/lib/types";
import { cn } from "@/lib/utils";
import { FilesNote, type FilesTaken } from "./files-note";

/** Everything of the issue but the camera takes no taps and no focus while the camera fills it. */
function coverRest(camera: HTMLElement) {
  // The first link of the page goes to the issue, which is covered.
  const covered = [...document.querySelectorAll<HTMLElement>("main > a[href^='#']")];
  for (const link of covered) link.inert = true;
  for (let part = camera; !part.matches("[data-chat]") && part.parentElement; part = part.parentElement)
    for (const other of part.parentElement.children)
      if (other !== part && other instanceof HTMLElement && !other.inert) { other.inert = true; covered.push(other); }
  return () => { for (const part of covered) part.inert = false; };
}

/**
 * The camera in the chat: over the whole issue, or a small one above the messages so they can be read. Its photos are
 * in the reply at once, so Back, a lock or another issue loses none of them.
 */
export function ChatCamera({ ticket, onTheWay, items, request, resting, textarea, small, onSmall, onAdd, onRemove, onClose }: {
  ticket: Ticket;
  /** Sent, but not on the issue yet. */
  onTheWay: PendingMedia[];
  /** The files of the reply. */
  items: PendingMedia[];
  /** What the team asked for. */
  request?: string;
  /** The keyboard of the phone is open, or something lies over the chat. */
  resting: boolean;
  textarea: RefObject<HTMLTextAreaElement | null>;
  small: boolean; onSmall: (small: boolean) => void;
  onAdd: (files: File[]) => void; onRemove: (photo: PendingMedia) => void;
  /** Whether there are photos to send now. */
  onClose: (toSend: boolean) => void;
}) {
  const { t } = useI18n();
  const box = useRef<HTMLDivElement>(null), view = useRef<CameraViewHandle>(null);
  const [before] = useState(() => new Set(items.map(item => item.id)));
  const [taken, setTaken] = useState<FilesTaken & { nonce: number }>();
  const all = [...ticket.media.map(file => ({ isVideo: file.type.startsWith("video/") })), ...onTheWay, ...items];

  useLayoutEffect(() => { if (!small) return coverRest(box.current!); }, [small]);
  // Close has the focus in the full view, and in the small one when the button that made it small is gone. The keyboard of a phone must not open or close by it.
  useEffect(() => { if (!small || document.activeElement === document.body) box.current?.querySelector<HTMLElement>("[data-camera-close]")?.focus({ preventScroll: true }); }, [small]);

  function add(files: File[]) {
    const { accepted, rejected } = partitionMediaFiles(files, all);
    setTaken(previous => rejected.length ? { added: accepted.length, rejected, folders: [], nonce: (previous?.nonce ?? 0) + 1 } : undefined);
    if (accepted.length) onAdd(accepted);
  }

  return <div ref={box} data-slot="camera" role={small ? "group" : "dialog"} aria-modal={small ? undefined : true} aria-label={t("camera")}
    onKeyDown={event => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      view.current?.requestClose();
    }}
    className={cn("flex flex-col bg-background", small ? cn("shrink-0 border-b", !resting && "min-h-[190px] max-h-[300px] basis-[42%]") : "absolute inset-0 z-20")}>
    <CameraView ref={view} photos={items.filter(item => !item.isVideo && !before.has(item.id))} free={computeMediaCapacity(all).imageRemaining} request={request}
      small={small} resting={small && resting} place={ticket._id}
      onFiles={add} onRemove={onRemove} onUse={() => onClose(true)} onClose={() => onClose(false)} onSmall={onSmall} onResume={() => textarea.current?.blur()} />
    {taken && <div className="shrink-0 px-2 pb-2"><FilesNote key={taken.nonce} taken={taken} /></div>}
  </div>;
}
