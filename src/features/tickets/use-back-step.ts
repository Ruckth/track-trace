import { useRouter, useRouterState } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useRef } from "react";

declare module "@tanstack/react-router" {
  interface HistoryState {
    /** What fills the issue: the camera, or a photo that is not sent yet. */
    workspaceLayer?: "camera" | "draftPhoto";
  }
}

/**
 * What fills the screen is one step in the browser's history, so the phone's Back closes it and not the issue,
 * also when a link opened the issue and there is no list behind it.
 */
export function useBackStep(layer: "camera" | "draftPhoto", open: boolean, onBack: () => void) {
  const router = useRouter();
  const here = useRouterState({ select: state => state.location.state.workspaceLayer === layer });
  const stood = useRef(false);
  const goBack = useEffectEvent(onBack);
  useEffect(() => {
    if (here) {
      stood.current = true;
      if (!open) router.history.back();
    } else if (!open) stood.current = false;
    else if (stood.current) goBack();
    else void router.navigate({ to: ".", search: true, state: previous => ({ ...previous, workspaceLayer: layer }), resetScroll: false });
  }, [open, here, layer, router]);
}
