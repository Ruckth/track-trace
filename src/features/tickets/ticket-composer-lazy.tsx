import { useState, type ComponentProps } from "react";
import { Loading } from "@/components/ui/loading";
import { lazyWithPreload } from "@/lib/lazy-with-preload";

const Composer = lazyWithPreload(() => import("./ticket-composer").then(module => module.TicketComposer));

/** The form for something new. A list needs none of it, so it downloads once the list is on screen. */
export function TicketComposer(props: Omit<ComponentProps<typeof Composer>, "late" | "fallback">) {
  const [late] = useState(() => !Composer.isReady());
  return <Composer {...props} late={late} fallback={<Loading rows={3} />} />;
}
export const preloadComposer = Composer.preload;
/** With its files section, for somebody who has the form open already. */
export const preloadComposerFiles = () => Composer.preload().then(() => import("./ticket-composer")).then(module => module.preloadDraftFiles(), () => undefined);
