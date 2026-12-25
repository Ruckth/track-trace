import { useCallback, useLayoutEffect, useRef } from "react";

/**
 * A function that never changes and always runs the newest `action`. Give it to long lists: their
 * rows then keep what they drew while the screen around them changes. For events only, never while drawing.
 */
export function useStableAction<Args extends unknown[], Result>(action: (...args: Args) => Result) {
  const newest = useRef(action);
  useLayoutEffect(() => { newest.current = action; });
  return useCallback((...args: Args) => newest.current(...args), []);
}
