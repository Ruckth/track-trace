import { useSyncExternalStore } from "react";

function subscribe(listener: () => void) {
  document.addEventListener("visibilitychange", listener);
  return () => document.removeEventListener("visibilitychange", listener);
}

/** False in a tab behind another one, or on a phone that shows something else. */
export const usePageVisible = () => useSyncExternalStore(subscribe, () => document.visibilityState === "visible", () => true);
