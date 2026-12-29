import { useCallback, useEffect, useRef, useState } from "react";
import { supportsCamera } from "@/lib/camera";
import { useI18n } from "@/lib/i18n";
import { mediaUxCopy } from "@/lib/media-ux-copy";

const KEY = "track-ease.phone-camera";
/** A later loss is an old one, and nobody waits for that photo any more. */
const LOST_FOR_MS = 10 * 60_000;
type Kept = { place: string; load: number; at: number };

function keep(place: string) {
  try { sessionStorage.setItem(KEY, JSON.stringify({ place, load: performance.timeOrigin, at: Date.now() } satisfies Kept)); } catch { /* Then the page says nothing after a loss. */ }
}
function forget() {
  try { sessionStorage.removeItem(KEY); } catch { /* Nothing was kept. */ }
}
function wasLost(place: string) {
  try {
    const kept = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as Kept | null;
    return kept !== null && kept.place === place && kept.load !== performance.timeOrigin && Date.now() - kept.at < LOST_FOR_MS;
  } catch { return false; }
}

/**
 * The phone's own camera, for one photo at a time. `open` must run in the tap itself.
 * Android may close this page while its camera app is open, so `place` is remembered until the photo comes.
 */
export function usePhoneCamera(place: string, onFiles: (files: File[]) => void) {
  const input = useRef<HTMLInputElement>(null);
  const attach = useCallback((element: HTMLInputElement) => {
    input.current = element;
    element.addEventListener("cancel", forget);
    return () => { input.current = null; element.removeEventListener("cancel", forget); };
  }, []);
  return {
    open: () => { keep(place); input.current?.click(); },
    // Apart from the button for files: without `capture`, Chrome on Android 14 and 15 offers no camera.
    input: <input ref={attach} data-slot="phone-camera" type="file" accept="image/*" capture="environment" hidden onChange={event => {
      forget();
      onFiles(Array.from(event.target.files ?? []));
      event.target.value = "";
    }} />,
  };
}

/**
 * A camera button: our camera when the browser has one. Its code comes with the finger on the button; when that did not
 * arrive, the next tap opens the phone's own camera.
 */
export function useCameraButton(code: { preload: () => Promise<void>; isReady: () => boolean }, onOpen: () => void, openPhone: () => void) {
  const waiting = useRef(false);
  return {
    onPointerDown: () => { void code.preload(); },
    onClick: () => {
      if (!supportsCamera(window.navigator.mediaDevices) || (waiting.current && !code.isReady())) {
        waiting.current = false;
        openPhone();
        return;
      }
      waiting.current = true;
      void code.preload().then(() => {
        if (!waiting.current || !code.isReady()) return;
        waiting.current = false;
        onOpen();
      });
    },
  };
}

/** Says once, after a reload, that the photo did not arrive. */
export function LostPhoto({ place }: { place: string }) {
  const { language } = useI18n();
  const [lost] = useState(() => wasLost(place));
  useEffect(() => { if (lost) forget(); }, [lost]);
  return lost ? <p role="status" className="px-1 text-xs text-muted-foreground">{mediaUxCopy(language).phoneClosedPage}</p> : null;
}
