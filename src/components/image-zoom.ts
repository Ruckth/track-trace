import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

type Point = { x: number; y: number };

export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Zoom stops in CSS px per source px; 100% shows real pixels, 400% makes one pixel easy to hit. */
const ZOOM_STOPS = [0.1, 0.25, 0.5, 1, 2, 4];
const MAX_DETAIL = 4;
const MAX_LAYOUT_EDGE = 60_000; // CSS px guard for extremely long images
type ZoomView = "fit" | "width" | number;

/**
 * Fit / fit-width / stepped zoom for a scrollable viewport showing a W×H source.
 * Zoom changes keep the viewport centre on the same source point. A small source grows to `largestFit` times its size to fill the space.
 */
export function useImageZoom(W: number, H: number, largestFit = 2) {
  const viewport = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<ZoomView>("fit");
  const [box, setBox] = useState({ width: 0, maxHeight: 220 });
  const anchor = useRef<{ point: Point; client?: Point } | null>(null);

  useLayoutEffect(() => {
    const el = viewport.current;
    const st = stage.current;
    if (!el || !st) return;
    const below = Array.from(st.children).filter((child) => child instanceof HTMLElement && child !== el) as HTMLElement[];
    const measure = () => {
      // Reserve space for the content below the photo and its frame border.
      const gap = parseFloat(getComputedStyle(st).rowGap) || 0;
      const reserved = below.reduce((sum, child) => sum + child.offsetHeight + gap, 0);
      const width = Math.max(1, st.clientWidth - 2);
      const maxHeight = Math.max(48, st.clientHeight - 2 - reserved);
      setBox((b) => b.width === width && b.maxHeight === maxHeight ? b : { width, maxHeight });
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const child of [st, ...below]) observer.observe(child);
    return () => observer.disconnect();
  }, []);

  useEffect(() => { setView("fit"); }, [W, H]);

  const fitScale = Math.min(box.width / W, box.maxHeight / H, largestFit);
  const widthScale = Math.max(fitScale, Math.min(box.width / W, largestFit));
  const maxScale = Math.max(widthScale, Math.min(MAX_DETAIL, MAX_LAYOUT_EDGE / Math.max(W, H)));
  const scale = clamp(view === "fit" ? fitScale : view === "width" ? widthScale : view, fitScale, maxScale) || 1;
  const display = { width: Math.max(1, Math.round(W * scale)), height: Math.max(1, Math.round(H * scale)) };

  const keepPoint = useCallback((el: HTMLDivElement, point: Point, atScale: number, client?: Point) => {
    const rect = el.getBoundingClientRect();
    const offset = client
      ? { x: client.x - rect.left - el.clientLeft, y: client.y - rect.top - el.clientTop }
      : { x: el.clientWidth / 2, y: el.clientHeight / 2 };
    // A photo smaller than the viewport stands in its middle.
    const leading = Math.max(0, (el.clientWidth - Math.round(W * atScale)) / 2), above = Math.max(0, (el.clientHeight - Math.round(H * atScale)) / 2);
    el.scrollLeft = point.x * atScale + leading - offset.x;
    el.scrollTop = point.y * atScale + above - offset.y;
  }, [W, H]);

  useLayoutEffect(() => {
    const el = viewport.current, a = anchor.current;
    anchor.current = null;
    if (el && a) keepPoint(el, a.point, scale, a.client);
  }, [keepPoint, scale, view]);

  function zoomTo(next: ZoomView) {
    if (next === view) return;
    const el = viewport.current;
    if (el) {
      const leading = Math.max(0, (el.clientWidth - display.width) / 2), above = Math.max(0, (el.clientHeight - display.height) / 2);
      const offset = { x: el.clientWidth / 2, y: el.clientHeight / 2 };
      anchor.current = { point: { x: (el.scrollLeft + offset.x - leading) / scale, y: (el.scrollTop + offset.y - above) / scale } };
    }
    setView(next);
  }

  function pinchTo(next: number, point: Point, client: Point) {
    const el = viewport.current;
    if (!el) return;
    const nextScale = clamp(next, fitScale, maxScale);
    if (nextScale === scale) {
      anchor.current = null;
      keepPoint(el, point, scale, client);
    } else {
      anchor.current = { point, client };
    }
    setView(nextScale <= fitScale ? "fit" : nextScale);
  }
  const eps = 1e-6;
  return {
    viewport, stage, view, scale, display, maxHeight: box.maxHeight, pinchTo,
    /** Near enough to read small print: the first stop with real pixels that is clearly larger than the fitted size. */
    closeUp: Math.min(maxScale, ZOOM_STOPS.find((z) => z >= Math.max(1, fitScale * 1.6)) ?? maxScale),
    percent: Math.round(scale * 100),
    canZoomIn: scale < maxScale - eps,
    canZoomOut: scale > fitScale + eps,
    zoomIn: () => zoomTo(Math.min(maxScale, ZOOM_STOPS.find((z) => z > scale * 1.01) ?? maxScale)),
    zoomOut: () => {
      const next = [...ZOOM_STOPS].reverse().find((z) => z < scale * 0.99);
      zoomTo(next === undefined || next <= fitScale + eps ? "fit" : next);
    },
    zoomTo,
    fit: () => zoomTo("fit"),
    fitWidth: () => zoomTo("width"),
  };
}
export type ImageZoom = ReturnType<typeof useImageZoom>;
