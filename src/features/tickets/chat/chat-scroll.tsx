import { ArrowDown, CornerLeftDown } from "lucide-react";
import { useCallback, useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import type { useConversation } from "../adapters/conversation";
import { useChatCopy } from "./chat-copy";
import { isAway, keepPlace, markStuckDays, placeRow, readPlace, rememberedPlace, rememberPlace, type Place } from "./chat-place";
import type { Entry, Side } from "./items";
import type { useChatPages } from "./use-chat-pages";

/** A shorter jump needs no way back. */
const SHORT_JUMP = 60;
/** How long a day name stays after scrolling. Older Safari does not say when scrolling ends. */
const SCROLLED_MS = 900;
const GLIDE_MS = 700;

export type ChatScrollHandle = {
  /** To the newest message, as after sending. */
  toEnd: () => void;
  /** To a message that may not be loaded yet. */
  jumpTo: (messageId: string) => Promise<void>;
};

/**
 * The conversation in a box of its own that counts from its lower edge. It opens at the newest message, and
 * neither the keyboard nor a new, older or unfolded message moves what the reader looks at.
 */
export function ChatScroll({ ticketId, mine, entries, messages, pages, ref, children }: {
  ticketId: string; mine: Side; entries: Entry[];
  messages: ReturnType<typeof useConversation>["messages"]; pages: ReturnType<typeof useChatPages>;
  ref?: Ref<ChatScrollHandle>; children: ReactNode;
}) {
  const { t } = useI18n();
  const copy = useChatCopy();
  const box = useRef<HTMLDivElement>(null), inner = useRef<HTMLDivElement>(null);
  const place = useRef<Place>(null);
  const gliding = useRef(0);
  const [away, setAway] = useState(false);
  const [back, setBack] = useState<{ place: Place }>();
  const { older, until } = pages;

  const sent = entries.filter(entry => !entry.open);
  const others = sent.filter(entry => entry.role !== mine);
  const newest = sent.at(-1)?.id;
  const news = others.at(-1);
  // What stood here when the reader was last at the end is not new to them.
  const [seenAt, setSeenAt] = useState(news?.at ?? 0);
  if (!away && news && seenAt !== news.at) setSeenAt(news.at);
  const count = away ? others.filter(entry => entry.at > seenAt).length : 0;
  const [openedAt] = useState(news?.at ?? 0);

  /** After anything above or below changed. It runs before the browser paints. */
  const last = entries.at(-1)?.id, lastSeen = useRef(last);
  const settle = useCallback(() => {
    if (!box.current) return;
    keepPlace(box.current, place.current);
    markStuckDays(box.current);
  }, []);
  useLayoutEffect(() => {
    // Whoever reads the end sees what is added there.
    if (last !== lastSeen.current && !isAway(box.current!)) place.current = null;
    lastSeen.current = last;
    settle();
  });
  useLayoutEffect(() => {
    const observer = new ResizeObserver(settle);
    observer.observe(inner.current!);
    return () => observer.disconnect();
  }, [settle]);

  /** Less than one screen is left above. */
  const nearTop = () => {
    const element = box.current;
    return element !== null && element.clientHeight > 0 && element.scrollHeight - element.clientHeight + element.scrollTop < element.clientHeight;
  };
  const { status } = messages, loaded = messages.results.length;
  useEffect(() => {
    // The first messages show before more are asked for.
    if (status !== "CanLoadMore") return;
    const timer = setTimeout(() => { if (nearTop()) older(); }, 150);
    return () => clearTimeout(timer);
  }, [status, loaded, older]);

  const quiet = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(quiet.current), []);
  function onScroll() {
    const element = box.current!;
    // On the way to the newest message nothing on the way counts.
    const glides = Date.now() < gliding.current, far = !glides && isAway(element);
    place.current = glides || element.scrollTop > -1 ? null : readPlace(element);
    setAway(far);
    if (!far && !glides) setBack(undefined);
    rememberPlace(ticketId, far ? place.current : null, newest);
    markStuckDays(element);
    element.dataset.scrolling = "";
    clearTimeout(quiet.current);
    quiet.current = setTimeout(() => { delete element.dataset.scrolling; gliding.current = 0; }, SCROLLED_MS);
    if (nearTop()) older();
  }

  function toEnd(glide = false) {
    const element = box.current;
    place.current = null;
    setAway(false);
    setBack(undefined);
    rememberPlace(ticketId, null, newest);
    if (!element) return;
    const slides = glide && -element.scrollTop < element.clientHeight * 3 && !matchMedia("(prefers-reduced-motion: reduce)").matches;
    gliding.current = slides ? Date.now() + GLIDE_MS : 0;
    element.scrollTo({ top: 0, behavior: slides ? "smooth" : "instant" });
  }

  async function goTo(next: Place) {
    if (next && !placeRow(box.current!, next.id)) await until(results => results.some(message => message._id === next.id));
    if (!box.current) return;
    place.current = next;
    setAway(next !== null);
    keepPlace(box.current, next);
  }

  async function jumpTo(messageId: string) {
    await until(results => results.some(message => message._id === messageId));
    const element = box.current, row = element && placeRow(element, messageId);
    if (!element || !row) return;
    const from = element.scrollTop, before = place.current, edge = element.getBoundingClientRect(), at = row.getBoundingClientRect();
    if (at.top < edge.top || at.bottom > edge.bottom) {
      element.scrollTop += at.top - edge.top - element.clientHeight * .3;
      place.current = readPlace(element);
      setAway(isAway(element));
      if (Math.abs(element.scrollTop - from) > SHORT_JUMP) setBack({ place: before });
    }
    row.focus({ preventScroll: true });
    row.querySelector("[data-slot=bubble]")?.animate([{ outline: "2px solid hsl(var(--primary))" }, { outline: "2px solid transparent" }], { duration: 1500, easing: "ease-in" });
  }
  useImperativeHandle(ref, () => ({ toEnd: () => toEnd(), jumpTo }));

  // Opened again: at the same place, unless something was said since.
  const open = useEffectEvent(() => {
    const saved = rememberedPlace(ticketId, newest);
    if (saved) void goTo(saved);
  });
  useEffect(() => { open(); }, []);

  const says = news && news.at > openedAt && news.message ? `${t(news.role === "staff" ? "threadTeam" : "threadCustomer")}: ${news.message.ask?.title || news.message.body || t("feedAttachmentReply")}` : "";

  return <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
    <div ref={box} data-slot="chat-scroll" role="region" aria-label={t("ticketConversation")} tabIndex={0} onScroll={onScroll}
      // A folded text opens downwards, also at the very end.
      onClickCapture={event => { if ((event.target as Element).closest("[data-fold]")) place.current = readPlace(box.current!); }}
      className="group/scroll flex min-h-0 flex-1 flex-col-reverse overflow-y-auto overflow-x-hidden overscroll-contain px-3 outline-none [overflow-anchor:none] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-4">
      <div ref={inner} className="min-w-0 shrink-0 pb-3">
        {(status === "CanLoadMore" || status === "LoadingMore") && <div className="flex justify-center pt-1">
          <Button type="button" size="sm" variant="ghost" className="text-muted-foreground" busy={status === "LoadingMore"} onClick={older}>{t("loadOlderMessages")}</Button>
        </div>}
        {children}
      </div>
    </div>
    {(away || back) && <div className="pointer-events-none absolute inset-x-0 bottom-2 z-10 flex justify-center px-3">
      <Button type="button" size="sm" variant="outline" className="pointer-events-auto bg-background" onClick={() => {
        if (!back) { toEnd(true); return; }
        setBack(undefined);
        void goTo(back.place);
      }}>{back ? <CornerLeftDown aria-hidden /> : <ArrowDown aria-hidden />}{back ? copy.backThere : count ? copy.newMessages(count) : copy.newest}</Button>
    </div>}
    {/* A new message from the other side is read aloud once. Older ones never are. */}
    <p role="status" className="sr-only">{says}</p>
  </div>;
}
