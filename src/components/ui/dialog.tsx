import * as React from "react";
import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { keepInnerFocus } from "@/components/ui/dialog-focus";
import { useI18n } from "@/lib/i18n";

type DialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  /** Small controls for the whole dialog, beside its close button. */
  actions?: React.ReactNode;
  keepMounted?: boolean;
  dismissible?: boolean;
  initialFocus?: () => HTMLElement | null;
  /**
   * Scrolled-to and focused content stops below the sticky header, focus ring included. Leave it off
   * for a dialog with a sticky footer (the composer): the padding moves focus scrolling under it.
   */
  clearHeader?: boolean;
  /** Where focus goes on close when the opener has gone, for example after one dialog opened another. */
  returnFocus?: () => HTMLElement | null;
  mobileFullScreen?: boolean;
  mobileWorkspace?: boolean;
  /** With placement "fullscreen": a full-height column on every screen size; children own their scrolling. */
  workspace?: boolean;
  /** With placement "fullscreen": room for two columns side by side. */
  wide?: boolean;
  /** With placement "fullscreen": the content takes everything below the header, edge to edge, and scrolls itself. */
  fill?: boolean;
  placement?: "center" | "side" | "fullscreen";
  /** With placement "center": a narrow dialog for a short form. */
  size?: "sm";
  children: React.ReactNode;
};

/**
 * Closing returns focus to the opener when it is still mounted and visible
 * (for example a menu trigger); otherwise to the page's stable fallback.
 */
function useReturnFocus(open: boolean, fallback?: () => HTMLElement | null) {
  const opener = React.useRef<HTMLElement | null>(null);
  const wasOpen = React.useRef(false);
  // Read before Base UI moves focus into the popup on this open transition.
  if (open && !wasOpen.current && typeof document !== "undefined" && document.activeElement instanceof HTMLElement) opener.current = document.activeElement;
  wasOpen.current = open;
  return React.useCallback(() => {
    const element = opener.current;
    // A closing popup can finish after the user has entered another dialog.
    const activeDialog = document.activeElement?.closest('[role="dialog"][data-open], [role="alertdialog"][data-open]');
    if (activeDialog && !activeDialog.contains(element)) return false;
    // The page has already moved on, for example to the Ticket that this dialog just sent.
    const active = document.activeElement;
    if (active && active !== document.body && active !== element && !active.closest('[role="dialog"], [role="alertdialog"]')) return false;
    if (element?.isConnected && element.getClientRects().length) return element;
    const target = fallback?.();
    // Base UI restores focus with preventScroll, so bring a fallback into view first.
    if (target) { target.scrollIntoView({ block: "nearest" }); return target; }
    return document.querySelector<HTMLElement>("[data-dialog-return-focus]") ?? true;
  }, [fallback]);
}

/** The header's height, plus room for a focus ring, becomes the scrolling popup's top scroll padding. */
function useStickyEdge(enabled: boolean) {
  const [edge, setEdge] = React.useState<HTMLDivElement | null>(null);
  React.useEffect(() => {
    const scroller = edge?.parentElement;
    if (!enabled || !edge || !scroller || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => scroller.style.setProperty("scroll-padding-top", `${edge.offsetHeight + 8}px`));
    observer.observe(edge);
    return () => observer.disconnect();
  }, [edge, enabled]);
  return setEdge;
}

export function Dialog({ open, onOpenChange, title, description, actions, dismissible = true, keepMounted = false, mobileFullScreen = false, mobileWorkspace = false, workspace = false, wide = false, fill = false, placement = "center", size, initialFocus, returnFocus, clearHeader = false, children }: DialogProps) {
  const { t } = useI18n();
  const finalFocus = useReturnFocus(open, returnFocus);
  const stickyEdge = useStickyEdge(clearHeader);
  const side = placement === "side";
  const closeButton = React.useRef<HTMLButtonElement>(null);
  const [popup, setPopup] = React.useState<HTMLDivElement | null>(null);
  const popupRef = React.useCallback((node: HTMLDivElement | null) => {
    keepInnerFocus(node);
    if (mobileWorkspace) setPopup(node);
  }, [mobileWorkspace]);
  React.useEffect(() => {
    const element = popup;
    const viewport = window.visualViewport;
    if (!open || !mobileWorkspace || !element || !viewport) return;
    const fitViewport = () => {
      // Let browser magnification work normally. A keyboard changes height at the same scale.
      if (Math.abs(viewport.scale - 1) > 0.01) return;
      element.style.setProperty("--dialog-height", `${viewport.height}px`);
      element.style.setProperty("--dialog-top", `${viewport.offsetTop}px`);
    };
    fitViewport();
    viewport.addEventListener("resize", fitViewport);
    viewport.addEventListener("scroll", fitViewport);
    return () => {
      viewport.removeEventListener("resize", fitViewport);
      viewport.removeEventListener("scroll", fitViewport);
    };
  }, [open, mobileWorkspace, popup]);
  return (
    <BaseDialog.Root open={open} onOpenChange={(next, event) => { if (next || dismissible) onOpenChange(next); else event.cancel(); }}>
      <BaseDialog.Portal keepMounted={keepMounted}>
        <BaseDialog.Backdrop data-slot="scrim" className="fixed inset-0 z-50 min-h-dvh bg-black/40 transition-opacity data-ending-style:opacity-0 data-starting-style:opacity-0" />
        <BaseDialog.Popup ref={popupRef} initialFocus={initialFocus ?? (actions ? closeButton : undefined)} finalFocus={finalFocus} className={cn(
          "floating fixed z-50 overflow-auto outline-none",
          (side || placement === "fullscreen")
            ? "inset-0 max-h-dvh rounded-none border-0"
            : mobileFullScreen
            ? "inset-x-2 bottom-[max(.5rem,env(safe-area-inset-bottom))] max-h-[calc(100dvh-max(.75rem,env(safe-area-inset-top))-max(.5rem,env(safe-area-inset-bottom)))] rounded-2xl"
            : "inset-x-2 bottom-[max(.5rem,env(safe-area-inset-bottom))] max-h-[calc(100dvh-max(.5rem,env(safe-area-inset-top))-max(.5rem,env(safe-area-inset-bottom)))] rounded-2xl",
          side
            ? "md:left-auto md:w-[min(42rem,75%)] md:border-s"
            : placement === "center" && "sm:bottom-auto sm:left-1/2 sm:right-auto sm:top-1/2 sm:w-[calc(100%-2rem)] sm:max-w-3xl sm:-translate-x-1/2 sm:-translate-y-1/2 sm:max-h-[calc(100dvh-2rem)]",
          size === "sm" && "sm:max-w-md",
          mobileWorkspace && "max-sm:inset-x-0 max-sm:bottom-auto max-sm:top-[var(--dialog-top,0px)] max-sm:flex max-sm:h-[var(--dialog-height,100dvh)] max-sm:max-h-none max-sm:flex-col max-sm:overflow-hidden max-sm:rounded-none",
          workspace && placement === "fullscreen" && "sm:flex sm:flex-col sm:overflow-hidden",
          fill && "flex h-dvh flex-col overflow-hidden",
          "motion-safe:transition-[transform,opacity] data-ending-style:opacity-0 data-starting-style:opacity-0",
        )}>
          <div ref={stickyEdge} className={cn("sticky bg-background top-0 z-20 flex shrink-0 items-center justify-between gap-3 border-b py-1.5 pe-2 ps-4", mobileWorkspace && "max-sm:pb-1 max-sm:ps-3 max-sm:pt-[calc(.25rem+env(safe-area-inset-top))]")}>
            <div className="min-w-0">
              <BaseDialog.Title className={cn("break-words text-base font-semibold leading-6 tracking-tight", mobileWorkspace && "max-sm:truncate")}>{title}</BaseDialog.Title>
              {description ? <BaseDialog.Description className={cn("pb-0.5 text-xs text-muted-foreground", mobileWorkspace && "max-sm:sr-only")}>{description}</BaseDialog.Description> : null}
            </div>
            {actions && <div className="ms-auto flex shrink-0 items-center">{actions}</div>}
            {/* No hint: this button takes focus when many dialogs open, and the hint would cover their content. */}
            <BaseDialog.Close ref={closeButton} disabled={!dismissible} aria-label={t("closeDialog")} render={<Button type="button" variant="ghost" size="icon" className="shrink-0 text-muted-foreground" />}>
              <X aria-hidden />
            </BaseDialog.Close>
          </div>
          <div className={fill ? "flex min-h-0 flex-1 flex-col" : cn("dialog-body p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]", placement === "fullscreen" && "mx-auto max-w-4xl", wide && "max-w-6xl", workspace && placement === "fullscreen" && "sm:flex sm:min-h-0 sm:w-full sm:flex-1 sm:flex-col", mobileWorkspace && "w-full max-sm:flex max-sm:min-h-0 max-sm:flex-1 max-sm:flex-col max-sm:overflow-y-auto max-sm:px-3 max-sm:pt-2 max-sm:pb-[calc(.5rem+env(safe-area-inset-bottom))]")}>{children}</div>
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  );
}

/** The last row of a dialog form: the main action at the end, an optional Cancel before it. */
export function DialogFooter({ onCancel, busy, className, children }: { onCancel?: () => void; busy?: boolean; className?: string; children: React.ReactNode }) {
  const { t } = useI18n();
  return <div className={cn("flex flex-wrap items-center justify-end gap-2 pt-1", className)}>
    {onCancel && <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>{t("cancel")}</Button>}
    {children}
  </div>;
}
