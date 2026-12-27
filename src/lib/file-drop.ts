/** Rules for files dragged over the page. One listener on the window serves every part that takes files. */

/** A part of the page that takes files. */
export type DropPlace = {
  take: (dropped: DroppedFiles) => void;
  /** What the sign over it says while files are over the page. */
  label: string;
  /** How many more it takes. */
  room: () => { photos: number; videos: number };
  /** For files dropped on something that opens it, such as its row in a list. */
  name?: string;
  /** Small parts get a small sign, and a row only while the files are over it. */
  look?: "row" | "bar";
};
export type DroppedFiles = { files: File[]; /** Names of folders, which cannot be added. */ folders: string[] };

/** While files are over the page, dragover repeats at least every 550 ms. A longer silence means they have left: Firefox can miss the last dragleave. */
export const QUIET_MS = 700;

const places = new Map<Element, DropPlace>();
/** Files for a part that is not open yet. One that never opens must not get them much later. */
const waiting = new Map<string, DroppedFiles & { at: number }>();
const WAIT_MS = 60_000;
export function addPlace(element: Element, place: DropPlace) {
  places.set(element, place);
  const early = place.name === undefined ? undefined : waiting.get(place.name);
  if (early) {
    waiting.delete(place.name!);
    if (Date.now() - early.at < WAIT_MS) place.take({ files: early.files, folders: early.folders });
  }
  return () => { if (places.get(element) === place) places.delete(element); };
}
/** Gives files to the part with this name, now or as soon as it opens. */
export function handOver(name: string, dropped: DroppedFiles) {
  const open = [...places.values()].find(place => place.name === name);
  if (open) open.take(dropped);
  else keepFor(name, dropped);
}
/** The part with this name takes them as soon as it opens. */
export function keepFor(name: string, dropped: DroppedFiles) {
  const before = waiting.get(name);
  const at = Date.now(), recent = before && at - before.at < WAIT_MS;
  waiting.set(name, { at, ...(recent ? { files: [...before.files, ...dropped.files], folders: [...before.folders, ...dropped.folders] } : dropped) });
}
export function placeAt(target: EventTarget | null) {
  for (let element = target instanceof Element ? target : null; element; element = element.parentElement) {
    const place = places.get(element);
    if (place) return { element, place };
  }
  return undefined;
}

/**
 * On the screen, and no dialog lies over it. The dialog library leaves a part with a live region in it readable,
 * so `aria-hidden` alone does not tell. Its own mark does, but an open menu sets that, too.
 */
export function isInFront(element: Element) {
  if (!element.getClientRects().length || element.closest("[inert], [aria-hidden=true]")) return false;
  return !element.closest("[data-base-ui-inert]")
    || [...document.querySelectorAll("[role=dialog][data-open], [role=alertdialog][data-open]")].every(dialog => dialog.contains(element));
}

/** Those that can take files now. */
export const openPlaces = () => [...places].filter(([element]) => isInFront(element));

/** Someone who handled the event already wants no second hand on it. */
export const carriesFiles = (event: Pick<DragEvent, "defaultPrevented" | "dataTransfer">) =>
  !event.defaultPrevented && Boolean(event.dataTransfer?.types.includes("Files"));

/** True when nothing in the drag can be a photo or video. The browser tells no type for some photos, such as HEIC: those are looked at after the drop. */
export function nothingFits(items: ArrayLike<Pick<DataTransferItem, "kind" | "type">>) {
  const files = Array.from(items).filter(item => item.kind === "file");
  return files.length > 0 && files.every(({ type }) => type !== "" && !/^(image|video)\//.test(type));
}

/** Neither a photo nor a video, or no room for more of them. */
export type DropProblem = "type" | "photos" | "videos";

/** Why nothing of this drag can be added here. */
export function whyNot(place: Pick<DropPlace, "room">, items: ArrayLike<Pick<DataTransferItem, "kind" | "type">>): DropProblem | undefined {
  if (nothingFits(items)) return "type";
  const kinds = Array.from(items).filter(item => item.kind === "file" && /^$|^(image|video)\//.test(item.type)).map(({ type }) => type.startsWith("video/") ? "videos" : "photos");
  const room = place.room();
  return kinds.some(kind => room[kind] > 0) ? undefined : kinds[0];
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
