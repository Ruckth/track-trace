import { useState, type ComponentProps } from "react";
import { Loading } from "@/components/ui/loading";
import { lazyWithPreload } from "@/lib/lazy-with-preload";

const Composer = lazyWithPreload(() => import("./ticket-composer").then(module => module.TicketComposer));

/** The form for something new. A list needs none of it, so it downloads once the list is on screen. */
export function TicketComposer(props: Omit<ComponentProps<typeof Composer>, "late" | "fallback">) {
  const [late] = useState(() => !Composer.isReady());
  // Beside the list nobody else gives it the focus.
  return <Composer {...props} late={late || props.beside} fallback={<Loading rows={3} />} />;
}
const Strip = lazyWithPreload(() => import("./draft-strip").then(module => module.DraftStrip));
/** Shows once a form with words in it has closed, so its code came with that form. */
export const DraftStrip = (props: Omit<ComponentProps<typeof Strip>, "fallback">) => <Strip {...props} fallback={null} />;
export const preloadComposer = () => Promise.all([Composer.preload(), Strip.preload()]);
/** With its files section, for somebody who has the form open already. */
export const preloadComposerFiles = () => Composer.preload().then(() => import("./ticket-composer")).then(module => module.preloadDraftFiles(), () => undefined);
