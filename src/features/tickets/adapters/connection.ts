import { useSyncExternalStore } from "react";
import { useConvexConnectionState } from "convex/react";

function subscribe(listener: () => void) {
  window.addEventListener("online", listener);
  window.addEventListener("offline", listener);
  return () => {
    window.removeEventListener("online", listener);
    window.removeEventListener("offline", listener);
  };
}

/** The device says so at once; the live connection also knows when only the server is out of reach. */
export function useOffline() {
  const online = useSyncExternalStore(subscribe, () => navigator.onLine, () => true);
  return !useConvexConnectionState().isWebSocketConnected || !online;
}
