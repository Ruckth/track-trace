import { useEffect } from "react";
import { carriesFiles, nothingFits, placeAt, readFiles } from "@/lib/file-drop";

/** Catches every file dropped on the page: the part under it takes it, and beside one the browser does not open it. */
export function FileDrop() {
  useEffect(() => {
    // A picture dragged from our own page can look like a file.
    let fromInside = false;
    const start = () => { fromInside = true; };
    const end = () => { fromInside = false; };
    const over = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      const data = event.dataTransfer!;
      data.dropEffect = !fromInside && placeAt(event.target) && !nothingFits(data.items) ? "copy" : "none";
    };
    const drop = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      if (!fromInside) placeAt(event.target)?.take(readFiles(event.dataTransfer!));
    };
    const listeners = { dragstart: start, dragend: end, dragenter: over, dragover: over, drop };
    for (const [name, listener] of Object.entries(listeners)) window.addEventListener(name, listener as EventListener);
    return () => { for (const [name, listener] of Object.entries(listeners)) window.removeEventListener(name, listener as EventListener); };
  }, []);
  // Says that the page is ready to take files.
  return <span hidden data-slot="file-drop" />;
}
