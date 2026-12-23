import { lazy, useState, type ComponentType } from "react";

/**
 * A lazy component whose code can be fetched ahead of time. Once `preload` has
 * finished, the next mount renders at once instead of showing its fallback first.
 * Use it inside Suspense, as with `lazy`.
 */
export function lazyWithPreload<Props extends object>(load: () => Promise<ComponentType<Props>>) {
  let ready: ComponentType<Props> | undefined;
  const fetchOnce = async () => ready ??= await load();
  const Lazy = lazy(async () => ({ default: await fetchOnce() })) as unknown as ComponentType<Props>;
  function Preloadable(props: Props) {
    "use no memo"; // `ready` changes outside React; each mount keeps the choice it started with.
    const [Component] = useState(() => ready ?? Lazy);
    return <Component {...props} />;
  }
  /** Best effort, never rejects: a failed fetch is tried again when the component is shown. */
  const preload = () => fetchOnce().then(() => undefined, () => undefined);
  return Object.assign(Preloadable, { preload });
}
