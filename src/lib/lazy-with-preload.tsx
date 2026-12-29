import { useEffect, useState, type ComponentType, type ReactNode } from "react";

/**
 * A component whose code can be fetched ahead of time. Once `preload` has
 * finished, the next mount renders at once; until then it shows `fallback`.
 *
 * It keeps its own state instead of using Suspense, because React holds back
 * what a Suspense fallback was covering for up to 300 ms. Code that was fetched
 * ahead usually arrives within that time.
 */
export function lazyWithPreload<Props extends object>(load: () => Promise<ComponentType<Props>>) {
  let ready: ComponentType<Props> | undefined;
  const fetchOnce = async () => ready ??= await load();
  function Preloadable({ fallback, ...props }: Props & { fallback: ReactNode }) {
    "use no memo"; // `ready` changes outside React; each mount keeps the component it first got.
    const [Component, setComponent] = useState(() => ready);
    const [failure, setFailure] = useState<{ error: unknown }>();
    useEffect(() => {
      if (Component) return;
      let mounted = true;
      fetchOnce().then(loaded => { if (mounted) setComponent(() => loaded); }, (error: unknown) => { if (mounted) setFailure({ error }); });
      return () => { mounted = false; };
    }, [Component]);
    // The nearest error boundary reports it, as it does for React's `lazy`.
    if (failure) throw failure.error;
    return Component ? <Component {...props as unknown as Props} /> : fallback;
  }
  /** Best effort, never rejects: a failed fetch is tried again when the component is shown. */
  const preload = () => fetchOnce().then(() => undefined, () => undefined);
  return Object.assign(Preloadable, { preload, isReady: () => ready !== undefined });
}
