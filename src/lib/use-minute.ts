import { useSyncExternalStore } from "react";

const MINUTE = 60_000;
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;
let now = Date.now();

function tick() {
  now = Date.now();
  listeners.forEach(listener => listener());
}

function subscribe(listener: () => void) {
  if (!listeners.size) {
    timer = setInterval(tick, MINUTE);
    // The clock stands still while nothing on the page shows a time.
    if (Date.now() - now >= MINUTE) now = Date.now();
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) clearInterval(timer);
  };
}

/** The time, renewed every minute, so "3 minutes ago" stays true on an open page. One timer serves the whole page. */
export function useMinute() {
  return useSyncExternalStore(subscribe, () => now);
}
