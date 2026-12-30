import { useEffect, useState, type ComponentType } from "react";
import { placeAt, readFiles, whyNot } from "@/lib/file-drop";
import { useI18n } from "@/lib/i18n";

/**
 * Stands in for FileDrop until files are first dragged over the page, then fetches it.
 * Meanwhile the browser must not open a file, and one let go early still reaches its place.
 */
export function FileDropGate({ load }: { load: () => Promise<ComponentType> }) {
  const [Drop, setDrop] = useState<ComponentType>();
  // Not used here. Without it the first-load test's bundler splits React from the words, and every screen's first load grows.
  useI18n();
  useEffect(() => {
    if (Drop) return;
    // A picture dragged from our own page can look like a file.
    let fromInside = false, asked = false;
    const fetchDrop = () => {
      if (asked) return;
      asked = true;
      load().then(loaded => setDrop(() => loaded), () => { asked = false; });
    };
    const start = () => { fromInside = true; };
    const end = () => { fromInside = false; };
    const over = (event: DragEvent) => {
      if (event.defaultPrevented || !event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      if (fromInside) event.dataTransfer.dropEffect = "none";
      else fetchDrop();
    };
    const drop = (event: DragEvent) => {
      if (event.defaultPrevented || !event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      if (fromInside) return;
      const place = placeAt(event.target)?.place;
      if (place && !whyNot(place, event.dataTransfer.items)) place.take(readFiles(event.dataTransfer));
    };
    const listeners = { dragstart: start, dragend: end, dragenter: over, dragover: over, drop };
    for (const [name, listener] of Object.entries(listeners)) window.addEventListener(name, listener as EventListener);
    // FileDrop listens from the same commit on, so no drag goes unheard.
    return () => { for (const [name, listener] of Object.entries(listeners)) window.removeEventListener(name, listener as EventListener); };
  }, [Drop, load]);
  // The mark says that the page is ready to take files.
  return Drop ? <Drop /> : <span hidden data-slot="file-drop" />;
}
