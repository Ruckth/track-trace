import { useEffect, useRef, useState, type ReactNode } from "react";
import { COMPUTER, useMediaQuery } from "@/lib/use-media-query";
import { cn } from "@/lib/utils";

/**
 * The reply area at the bottom of the chat: the open question, and the box. It is a normal last part of the column,
 * so it never lies over a message and stands right above the keyboard. Short notices keep clear of it.
 */
export function ReplyDock({ away, bigger, onSmaller, onTyping, children }: {
  /** Gone for a moment, to leave its room to the messages. */
  away: boolean;
  /** It takes the place of the messages. */
  bigger: boolean; onSmaller: () => void;
  /** The keyboard of a phone opened or closed. */
  onTyping: (typing: boolean) => void;
  children: (typing: boolean) => ReactNode;
}) {
  const dock = useRef<HTMLDivElement>(null);
  const computer = useMediaQuery(COMPUTER);
  const [writing, setWriting] = useState(false);
  const typing = writing && !computer;
  useEffect(() => { onTyping(typing); }, [typing, onTyping]);
  useEffect(() => {
    const element = dock.current!, page = document.documentElement;
    const observer = new ResizeObserver(() => page.style.setProperty("--dock-height", `${element.offsetHeight}px`));
    observer.observe(element);
    return () => { observer.disconnect(); page.style.removeProperty("--dock-height"); };
  }, []);
  return <div ref={dock} hidden={away} data-slot="reply-dock" className={cn(!away && "shrink-0 border-t px-2 sm:px-4 lg:ps-6 [&>*]:mx-auto [&>:not(.sr-only)]:w-full [&>*]:max-w-[860px]", bigger && "flex min-h-0 flex-1 flex-col",
    // Room for the home bar of an iPhone, which the keyboard covers.
    typing ? "pb-1.5" : "pb-[max(.5rem,env(safe-area-inset-bottom))]")}
    onFocus={event => setWriting(event.target instanceof HTMLTextAreaElement)} onBlur={() => setWriting(false)}
    onKeyDown={event => {
      if (event.key !== "Escape" || !bigger || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      onSmaller();
    }}>{children(typing)}</div>;
}
