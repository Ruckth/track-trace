import { useRouter, useRouterState } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useRef } from "react";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** The camera fills the issue. */
    workspaceCamera?: true;
  }
}

/**
 * The full camera is one step in the browser's history, so the phone's Back closes it and not the issue,
 * also when a link opened the issue and there is no list behind it.
 */
export function useCameraStep(full: boolean, onBack: () => void) {
  const router = useRouter();
  const here = useRouterState({ select: state => state.location.state.workspaceCamera === true });
  const stood = useRef(false);
  const goBack = useEffectEvent(onBack);
  useEffect(() => {
    if (here) {
      stood.current = true;
      if (!full) router.history.back();
    } else if (!full) stood.current = false;
    else if (stood.current) goBack();
    else void router.navigate({ to: ".", search: true, state: previous => ({ ...previous, workspaceCamera: true as const }), resetScroll: false });
  }, [full, here, router]);
}
