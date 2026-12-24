/** Where a part keeps its places on a screen. The reader, the command and the sheet all go this way, so a new part needs one line here. */
import type { Look, PartType } from "./types";

/** The way to every place: a key, `*` for each entry of a list, or several keys in the order a reader sees them. */
const LOOKS: Partial<Record<PartType, readonly (string | readonly string[])[]>> = {
  heat: ["items", "*", ["before", "after"]],
  help: ["items", "*", "look"],
  pairs: ["cases", "*", "facts", "*", ["here", "there"]],
};

export type LookPlace<T, Item> = { /** After the place of the part: `.items[0].before`. */ at: string; side: string; look: T; /** What the place belongs to. */ item: Item };

/** Works on the file as it was written and on the page after checking. Steps have moves of their own. */
export function looksOf<T = Look, Item = unknown>(part: { type?: string }): LookPlace<T, Item>[] {
  let found: { at: string; side: string; value: unknown; item: unknown }[] = [{ at: "", side: "", value: part, item: undefined }];
  for (const way of LOOKS[part.type as PartType] ?? ["nothing"]) found = found.flatMap(({ at, side, value, item }) => {
    if (way === "*") return Array.isArray(value) ? value.map((entry: unknown, index) => ({ at: `${at}[${index}]`, side, value: entry, item: entry })) : [];
    if (!value || typeof value !== "object") return [];
    return [way].flat().map(key => ({ at: `${at}.${key}`, side: key, value: (value as Record<string, unknown>)[key], item }));
  });
  return found.flatMap(({ at, side, value, item }) => value && typeof value === "object" && !("none" in value) ? [{ at, side, look: value as T, item: item as Item }] : []);
}
