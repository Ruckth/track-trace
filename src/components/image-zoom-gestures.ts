import { useEffect, useEffectEvent } from "react";
import type { ImageZoom } from "./image-zoom";

type Point = { x: number; y: number };

/** Two taps this close in time and place are one double tap. */
const TAP_MS = 320, TAP_PX = 30;
/** How far a mouse moves before a press is a drag. */
const DRAG_PX = 5;
/** Presses here do something of their own. */
const OWN_PRESS = "button, [data-pin-surface]";

/** How large the photo is drawn, and which of its points lies under a place on the screen. */
function measure(viewport: Element, W: number, H: number, client: Point) {
  const rect = viewport.firstElementChild!.getBoundingClientRect();
  return { scale: rect.width / W, point: { x: (client.x - rect.left) / rect.width * W, y: (client.y - rect.top) / rect.height * H } };
}

/**
 * Two fingers, a double tap, a mouse that drags, and a trackpad that pinches. They work on the first element
 * in the viewport, a W×H source. One finger scrolls by itself, so it glides as everywhere else.
 */
export function useZoomGestures(zoom: ImageZoom, W: number, H: number, ready: boolean) {
  const { viewport } = zoom;
  const at = useEffectEvent((element: Element, client: Point) => measure(element, W, H, client));
  const pinchTo = useEffectEvent((scale: number, point: Point, client: Point) => zoom.pinchTo(scale, point, client));
  const enlarged = useEffectEvent(() => zoom.canZoomOut);
  const toggle = useEffectEvent((element: Element, client: Point) => {
    if (zoom.canZoomOut) zoom.fit();
    else zoom.pinchTo(zoom.closeUp, measure(element, W, H, client).point, client);
  });

  useEffect(() => {
    const element = viewport.current;
    if (!ready || !element) return;
    const stop = new AbortController(), { signal } = stop;

    let pinch: { distance: number; scale: number; point: Point } | undefined;
    const fingers = ({ touches: [first, second] }: TouchEvent) => ({
      middle: { x: (first.clientX + second.clientX) / 2, y: (first.clientY + second.clientY) / 2 },
      distance: Math.max(1, Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY)),
    });
    element.addEventListener("touchstart", event => {
      if (event.touches.length !== 2) { pinch = undefined; return; }
      const { middle, distance } = fingers(event);
      pinch = { distance, ...at(element, middle) };
    }, { signal, passive: true });
    element.addEventListener("touchmove", event => {
      if (!pinch || event.touches.length !== 2) return;
      event.preventDefault();
      const { middle, distance } = fingers(event);
      pinchTo(pinch.scale * distance / pinch.distance, pinch.point, middle);
    }, { signal, passive: false });
    const lift = (event: TouchEvent) => { if (event.touches.length < 2) pinch = undefined; };
    element.addEventListener("touchend", lift, { signal });
    element.addEventListener("touchcancel", lift, { signal });

    let tap: { at: number } & Point | undefined;
    element.addEventListener("click", event => {
      const target = event.target as Element;
      if (target === element || target.closest(OWN_PRESS)) { tap = undefined; return; }
      const next = { at: event.timeStamp, x: event.clientX, y: event.clientY };
      const again = tap && next.at - tap.at < TAP_MS && Math.hypot(next.x - tap.x, next.y - tap.y) < TAP_PX;
      tap = again ? undefined : next;
      if (again) toggle(element, next);
    }, { signal });

    let drag: { id: number; left: number; top: number; moving: boolean } & Point | undefined;
    element.addEventListener("pointerdown", event => {
      if (event.pointerType !== "mouse" || event.button !== 0 || !enlarged() || (event.target as Element).closest("button")) return;
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, left: element.scrollLeft, top: element.scrollTop, moving: false };
    }, { signal });
    element.addEventListener("pointermove", event => {
      if (!drag || event.pointerId !== drag.id) return;
      const x = event.clientX - drag.x, y = event.clientY - drag.y;
      if (!drag.moving) {
        if (Math.hypot(x, y) < DRAG_PX) return;
        drag.moving = true;
        // From here on the press is no click on the photo.
        element.setPointerCapture(drag.id);
        element.dataset.dragging = "";
      }
      element.scrollTo(drag.left - x, drag.top - y);
    }, { signal });
    const drop = () => {
      drag = undefined;
      delete element.dataset.dragging;
    };
    element.addEventListener("pointerup", drop, { signal });
    element.addEventListener("pointercancel", drop, { signal });

    element.addEventListener("wheel", event => {
      // A pinch on a trackpad arrives as a wheel with Ctrl.
      if (!event.ctrlKey) return;
      event.preventDefault();
      const client = { x: event.clientX, y: event.clientY }, { scale, point } = at(element, client);
      pinchTo(scale * Math.exp(-event.deltaY / 100), point, client);
    }, { signal, passive: false });

    return () => stop.abort();
  }, [ready, viewport]);
}
