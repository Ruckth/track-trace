import { useRef, type PointerEvent } from "react";

/** The phone's own "back" begins at the edge of the screen. */
const EDGE = 24;
/** How far a slide goes before it counts. */
export const SLIDE = 64;

/** Sliding a message to the right answers it, as in other chats. The Reply button does the same for everyone else. */
export function useSlide(onSlide: (() => void) | undefined) {
  const start = useRef<{ id: number; x: number; y: number; sliding: boolean; by: number }>(undefined);
  const end = (event: PointerEvent<HTMLElement>, done: boolean) => {
    const from = start.current;
    start.current = undefined;
    if (!from || from.id !== event.pointerId) return;
    event.currentTarget.style.removeProperty("transform");
    if (done && from.sliding && from.by >= SLIDE) onSlide?.();
  };
  if (!onSlide) return {};
  return {
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.pointerType !== "touch" || !event.isPrimary || event.clientX < EDGE || !window.getSelection()?.isCollapsed) return;
      start.current = { id: event.pointerId, x: event.clientX, y: event.clientY, sliding: false, by: 0 };
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const from = start.current;
      if (!from || from.id !== event.pointerId) return;
      const x = event.clientX - from.x, y = Math.abs(event.clientY - from.y);
      if (!from.sliding) {
        // Down or left first is something else.
        if (y > 10 || x < -10) { start.current = undefined; return; }
        if (x < 10) return;
        from.sliding = true;
      }
      from.by = x;
      // It follows the finger and slows down once it is far enough.
      event.currentTarget.style.transform = `translateX(${Math.max(0, Math.min(x, SLIDE) + Math.max(0, x - SLIDE) / 6)}px)`;
    },
    onPointerUp: (event: PointerEvent<HTMLElement>) => end(event, true),
    onPointerCancel: (event: PointerEvent<HTMLElement>) => end(event, false),
  };
}
