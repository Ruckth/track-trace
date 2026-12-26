/** Rules for files dragged over the page. One listener on the window serves every part that takes files. */

/** A part of the page that takes files. */
export type DropPlace = { take: (dropped: DroppedFiles) => void };
export type DroppedFiles = { files: File[]; /** Names of folders, which cannot be added. */ folders: string[] };

/** While files are over the page, dragover repeats at least every 550 ms. A longer silence means they have left: Firefox can miss the last dragleave. */
export const QUIET_MS = 700;

const places = new Map<Element, DropPlace>();
export function addPlace(element: Element, place: DropPlace) {
  places.set(element, place);
  return () => { if (places.get(element) === place) places.delete(element); };
}
export function placeAt(target: EventTarget | null): DropPlace | undefined {
  for (let element = target instanceof Element ? target : null; element; element = element.parentElement) {
    const place = places.get(element);
    if (place) return place;
  }
  return undefined;
}

/** Someone who handled the event already wants no second hand on it. */
export const carriesFiles = (event: Pick<DragEvent, "defaultPrevented" | "dataTransfer">) =>
  !event.defaultPrevented && Boolean(event.dataTransfer?.types.includes("Files"));

/** True when nothing in the drag can be a photo or video. The browser tells no type for some photos, such as HEIC: those are looked at after the drop. */
export function nothingFits(items: ArrayLike<Pick<DataTransferItem, "kind" | "type">>) {
  const files = Array.from(items).filter(item => item.kind === "file");
  return files.length > 0 && files.every(({ type }) => type !== "" && !/^(image|video)\//.test(type));
}

/** Folders are known only here, and only until the drop event ends. */
export function readFiles(data: Pick<DataTransfer, "files" | "items">): DroppedFiles {
  const files: File[] = [], folders: string[] = [];
  const items = Array.from(data.items).filter(item => item.kind === "file");
  if (!items.length) return { files: Array.from(data.files), folders };
  for (const item of items) {
    const entry = item.webkitGetAsEntry?.();
    const file = item.getAsFile();
    if (entry?.isDirectory) folders.push(entry.name);
    else if (file) files.push(file);
  }
  return { files, folders };
}
