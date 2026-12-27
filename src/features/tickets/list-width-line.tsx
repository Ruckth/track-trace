import { useEffect, useRef, type KeyboardEvent } from "react";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { LIST_WIDTH } from "./list-width";
import { useRowKeys } from "./use-row-keys";

const LEAST = 280, STEP = 24, CLICK = 3;
function save(width: number | undefined) {
  try {
    if (width) window.localStorage.setItem(LIST_WIDTH, String(width));
    else window.localStorage.removeItem(LIST_WIDTH);
  } catch { /* It keeps for as long as this page is open. */ }
}

/**
 * The line between the list and the chat on a computer. Dragging it, or the arrow keys, gives the list another width;
 * a click or Enter changes between the usual width and a wide list. The width is `--list` on the frame around them,
 * so nothing is drawn again while it moves, and the frame keeps half of the window for the chat.
 * The keys that go from row to row come with it: a phone has a use for neither.
 */
export function ListWidthLine({ controls }: { controls: string }) {
  const { t } = useI18n();
  const line = useRef<HTMLDivElement>(null);
  const drag = useRef<{ from: number; width: number; moved: boolean } | null>(null);
  const frame = () => line.current!.parentElement!;
  const most = () => Math.round(frame().clientWidth / 2);
  const now = () => Math.round(document.getElementById(controls)?.getBoundingClientRect().width ?? LEAST);
  const tell = () => {
    line.current!.setAttribute("aria-valuemax", String(most()));
    line.current!.setAttribute("aria-valuenow", String(now()));
  };
  const show = (width: number | undefined) => {
    if (width) frame().style.setProperty("--list", `${width}px`);
    else frame().style.removeProperty("--list");
    tell();
  };
  const move = (width: number | undefined) => {
    const next = width && Math.round(Math.max(LEAST, Math.min(most(), width)));
    show(next);
    return next;
  };
  const change = () => save(move(frame().style.getPropertyValue("--list") ? undefined : frame().clientWidth * .46));
  useRowKeys();
  useEffect(() => {
    const element = line.current!, around = element.parentElement!;
    const observer = new ResizeObserver(() => {
      element.setAttribute("aria-valuemax", String(Math.round(around.clientWidth / 2)));
      element.setAttribute("aria-valuenow", String(Math.round(document.getElementById(controls)?.getBoundingClientRect().width ?? LEAST)));
    });
    observer.observe(around);
    return () => observer.disconnect();
  }, [controls]);
  function press(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const width = { ArrowLeft: now() - STEP, ArrowRight: now() + STEP, Home: LEAST, End: most() }[event.key];
    if (width !== undefined) save(move(width));
    else if (event.key === "Enter" || event.key === " ") change();
    else return;
    event.preventDefault();
  }
  // A line that can be moved must always say where it is. The real width follows as soon as the page is measured.
  // The part a mouse can hit lies on the side of the chat, clear of the list's scroll bar.
  return <div ref={line} role="separator" tabIndex={0} aria-orientation="vertical" aria-label={t("listWidth")} aria-controls={controls} aria-valuemin={LEAST} aria-valuenow={LEAST}
    className={cn("relative z-30 w-px cursor-col-resize touch-none select-none bg-border outline-none after:absolute after:inset-y-0 after:start-0 after:w-6 max-lg:hidden finger:pointer-events-none print:hidden",
      "before:absolute before:inset-y-0 before:-start-px before:w-[3px] before:rounded before:bg-primary before:opacity-0 hover:before:opacity-100 focus-visible:before:opacity-100 data-[moving]:before:opacity-100")}
    onKeyDown={press}
    onPointerDown={event => {
      if (event.button) return;
      event.preventDefault();
      event.currentTarget.focus({ preventScroll: true });
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { from: event.clientX, width: now(), moved: false };
    }}
    onPointerMove={event => {
      const start = drag.current;
      if (!start || (!start.moved && Math.abs(event.clientX - start.from) <= CLICK)) return;
      start.moved = true;
      event.currentTarget.dataset.moving = "";
      move(start.width + event.clientX - start.from);
    }}
    onLostPointerCapture={event => {
      const start = drag.current;
      drag.current = null;
      delete event.currentTarget.dataset.moving;
      if (start?.moved) save(now());
    }}
    onPointerUp={() => { if (drag.current && !drag.current.moved) change(); }} />;
}
