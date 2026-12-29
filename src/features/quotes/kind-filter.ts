/** Problems, Requests or both in the staff list. The server filters; this only remembers the choice while the workspace is open. */
import { useSyncExternalStore } from "react";
import type { TicketKind } from "../../../shared/request";

let chosen: TicketKind | undefined;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

export function setKindFilter(kind: TicketKind | undefined) {
  chosen = kind;
  listeners.forEach(listener => listener());
}
export const useKindFilter = () => useSyncExternalStore(subscribe, () => chosen);
