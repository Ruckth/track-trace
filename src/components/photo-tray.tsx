import { MapPin, X } from "lucide-react";
import { useRef, useState } from "react";
import { PendingPicture } from "@/components/pending-picture";
import { Sortable, SortableItem, SortableItemHandle } from "@/components/reui/sortable";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { attachmentName } from "@/lib/attachment-names";
import { useI18n } from "@/lib/i18n";
import { mediaUxCopy } from "@/lib/media-ux-copy";
import type { PendingMedia } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Photos and videos that are not sent yet, in their order. Drag one, or press Alt with an arrow key, to move it. */
export function PhotoTray({ items, notes = {}, wrap = false, firstCounts = false, disabled = false, onOpen, onRemove, onReorder }: {
  items: PendingMedia[];
  /** How many notes are on a file, by its id. */
  notes?: Record<string, number>;
  /** More lines instead of one that scrolls sideways. */
  wrap?: boolean;
  /** The first photo stands for the issue in the list, so it says that it is the first. */
  firstCounts?: boolean;
  disabled?: boolean;
  onOpen: (item: PendingMedia) => void; onRemove: (item: PendingMedia) => void; onReorder: (items: PendingMedia[]) => void;
}) {
  const { t, language } = useI18n();
  const copy = mediaUxCopy(language);
  const list = useRef<HTMLUListElement>(null);
  const [said, setSaid] = useState("");

  function move(from: number, to: number) {
    if (to < 0 || to >= items.length) return;
    const next = [...items], [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    onReorder(next);
    setSaid(copy.placeOf(to + 1, items.length));
    // The picture keeps the focus where it goes.
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-photo="${CSS.escape(item.id)}"]`)?.focus());
  }
  /** Its notes go with it, so that is a question first. */
  const [asked, setAsked] = useState<PendingMedia>();
  function remove(item: PendingMedia) {
    const index = items.indexOf(item);
    const inTray = list.current?.contains(document.activeElement);
    onRemove(item);
    // The next one takes its place under a keyboard, too. A finger that writes stays in the words.
    if (inTray) requestAnimationFrame(() => {
      const left = list.current?.querySelectorAll<HTMLElement>("[data-photo]");
      left?.item(Math.min(index, left.length - 1))?.focus();
    });
  }

  return <>
    <Sortable value={items} onValueChange={onReorder} getItemValue={item => item.id} strategy="horizontal" render={<ul ref={list} />} data-slot="photo-tray"
      className={cn("flex gap-3.5 pb-1 pe-3 ps-0.5 pt-3", wrap ? "flex-wrap" : "overflow-x-auto overscroll-x-contain")}>
      {items.map((item, index) => {
        const name = attachmentName(item), count = notes[item.id] ?? 0;
        return <SortableItem key={item.id} value={item.id} disabled={disabled || items.length < 2} data-attachment-row render={<li />} className={cn("relative shrink-0", !disabled && items.length < 2 && "!opacity-100")}>
          <SortableItemHandle cursor={false} render={<button type="button" disabled={disabled} />} data-photo={item.id}
            aria-label={t("openMedia", { name })} aria-roledescription={undefined} aria-describedby={undefined} aria-disabled={disabled || undefined}
            aria-keyshortcuts={items.length > 1 ? "Alt+ArrowLeft Alt+ArrowRight" : undefined} title={items.length > 1 ? copy.orderHint : undefined}
            onClick={() => onOpen(item)}
            onKeyDownCapture={(event: React.KeyboardEvent) => {
              const step = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
              if (event.altKey && step) {
                event.preventDefault();
                move(index, index + step);
              }
              // Enter and Space open the photo. The drag library would pick it up.
              if (event.key === "Enter" || event.key === " ") event.stopPropagation();
            }}
            className={cn("block touch-manipulation select-none rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 [-webkit-touch-callout:none]", items.length > 1 && "computer:cursor-grab")}>
            <PendingPicture item={item} className="size-[4.5rem]" />
          </SortableItemHandle>
          {firstCounts && index === 0 && items.length > 1 && <span className="pointer-events-none absolute start-[3px] top-[3px] inline-flex min-h-5 items-center rounded-full bg-background px-1.5 text-xs font-semibold">{copy.first}</span>}
          {count > 0 && <span className="pointer-events-none absolute bottom-[3px] end-[3px] inline-flex min-h-5 items-center gap-1 rounded-full bg-background px-1.5 text-xs font-semibold tabular-nums">
            <MapPin aria-hidden className="size-3" /><span aria-hidden>{count}</span><span className="sr-only">{copy.noteCount(count)}</span>
          </span>}
          {/* Drawn small on the corner, so the photo stays in sight. The button around it is for the finger. */}
          <Button type="button" variant="ghost" size="icon-sm" disabled={disabled} aria-label={t("removeFile", { name })} className="group/remove absolute end-1 top-1 -translate-y-1/2 translate-x-1/2 hover:bg-transparent active:bg-transparent"
            onMouseDown={event => event.preventDefault()} onClick={() => count > 0 ? setAsked(item) : remove(item)}>
            <span aria-hidden className="grid size-[1.375rem] place-items-center rounded-full bg-background group-hover/remove:bg-muted"><X className="!size-3.5" /></span>
          </Button>
        </SortableItem>;
      })}
    </Sortable>
    <p role="status" className="sr-only">{said}</p>
    <AlertDialog open={asked !== undefined} onOpenChange={open => { if (!open) setAsked(undefined); }} title={t("removeMediaPins")}
      description={t("removeMediaDescription", { name: asked ? attachmentName(asked) : t("media"), count: asked ? notes[asked.id] ?? 0 : 0 })}
      confirmLabel={t("removeMedia")} onConfirm={() => { if (asked) remove(asked); setAsked(undefined); }} />
  </>;
}
