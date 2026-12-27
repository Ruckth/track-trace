import { X } from "lucide-react";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { IconButton } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useChatCopy } from "./chat-copy";

/**
 * Something that lies over the chat and leaves the list beside it usable. The caller makes what is below it `inert`.
 * Closing returns the focus to what opened it.
 */
export function ChatLayer({ title, detail, closeLabel, onClose, returnFocus, children }: {
  title: ReactNode;
  /** Small words after the title, not part of its name. */
  detail?: string;
  closeLabel?: string;
  onClose: () => void; returnFocus?: () => HTMLElement | null; children: ReactNode;
}) {
  const copy = useChatCopy();
  const id = useId();
  const layer = useRef<HTMLDivElement>(null), close = useRef<HTMLButtonElement>(null);
  const fallback = useRef(returnFocus);
  useEffect(() => { fallback.current = returnFocus; });
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    // Something inside may have asked for the focus already.
    if (!layer.current?.contains(opener)) close.current?.focus({ preventScroll: true });
    return () => {
      // The list beside it stays usable, so the focus may have moved on.
      if (document.activeElement && document.activeElement !== document.body) return;
      const back = opener?.isConnected && opener !== document.body && opener.getClientRects().length ? opener : fallback.current?.();
      back?.focus({ preventScroll: true });
    };
  }, []);
  return <div ref={layer} role="dialog" aria-labelledby={id} data-slot="chat-layer" className="absolute inset-0 z-20 flex min-w-0 flex-col bg-background"
    onKeyDown={event => {
      if (event.key !== "Escape" || event.defaultPrevented || (event.target as Element).closest("[role=dialog], [role=alertdialog]") !== event.currentTarget) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    }}>
    <div className="flex min-h-[max(3rem,calc(var(--control)+.5rem))] shrink-0 items-center gap-1 border-b px-1 pt-[env(safe-area-inset-top)] sm:px-2">
      <IconButton ref={close} label={closeLabel ?? copy.close} onClick={onClose}><X aria-hidden /></IconButton>
      <h3 id={id} className={cn("truncate text-sm font-semibold", detail ? "shrink-0" : "min-w-0 flex-1")}>{title}</h3>
      {detail && <p className="min-w-0 truncate ps-1 text-xs text-muted-foreground">{detail}</p>}
    </div>
    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-2 sm:px-4 lg:ps-6">{children}</div>
  </div>;
}
