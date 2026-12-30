import { ArrowDown, CornerLeftDown } from "lucide-react";
import { useCallback, useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { Button } from "@/components/ui/button";
import { Loading } from "@/components/ui/loading";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { keepKeyboard } from "@/lib/visible-area";
import { inOneLanguage } from "../../../../shared/price-ask";
import type { TicketMessage, useConversation } from "../adapters/conversation";
import { useChatCopy } from "./chat-copy";
import { followsEnd, isAway, keepPlace, markStuckDays, placeRow, readPlace, rememberedPlace, rememberPlace, showAt, type Place } from "./chat-place";
import type { Entry, Side } from "./items";
import type { useChatPages } from "./use-chat-pages";

/** A shorter jump needs no way back. */
const SHORT_JUMP = 60;
/** How long a day name stays after scrolling. Older Safari does not say when scrolling ends. */
const SCROLLED_MS = 900;
const GLIDE_MS = 700;
/** News further back than this opens at the oldest message that is loaded by then. */
const MOST_FOR_NEWS = 90;

export type ChatScrollHandle = {
  /** To the newest message, as after sending. */
  toEnd: () => void;
  /** To a message that may not be loaded yet. */
  jumpTo: (messageId: string) => Promise<void>;
  /** To the word that was found in a message, and the focus stays where it is. */
  showFound: (messageId: string) => void;
};

/**
 * The conversation in a box of its own that counts from its lower edge. It opens at the first new message, or at the
 * newest, and neither the keyboard nor a new, older or unfolded message moves what the reader looks at.
 */
export function ChatScroll({ ticketId, mine, newFrom, shown = true, onEnd, entries, asked, messages, pages, ref, children }: {
  ticketId: string; mine: Side; entries: Entry[];
  /** The newest question that stands above the reply box, not here. */
  asked?: TicketMessage;
  /** When the first message was written that the reader has not seen. */
  newFrom?: number;
  /** False while the bigger reply box stands in its place. */
  shown?: boolean;
  /** Whether the newest message is on the screen. */
  onEnd?: (there: boolean) => void;
  messages: ReturnType<typeof useConversation>["messages"]; pages: ReturnType<typeof useChatPages>;
  ref?: Ref<ChatScrollHandle>; children: ReactNode;
}) {
  const { t, language } = useI18n();
  const copy = useChatCopy();
  const box = useRef<HTMLDivElement>(null), inner = useRef<HTMLDivElement>(null);
  const place = useRef<Place>(null);
  const gliding = useRef(0);
  const [away, setAway] = useState(false);
  const [back, setBack] = useState<{ place: Place }>();
  // Out of sight until the first new message is loaded and in its place.
  const [placed, setPlaced] = useState(newFrom === undefined);
  const { older, until } = pages;

  const sent = entries.filter(entry => !entry.open);
  // What somebody else of the same customer wrote is news as well.
  const others = sent.filter(entry => entry.role !== mine || entry.message?.by !== undefined);
  const newest = sent.at(-1)?.id;
  const news = others.at(-1);
  // What stood here when the reader was last at the end is not new to them.
  const [seenAt, setSeenAt] = useState(news?.at ?? 0);
  if (!away && news && seenAt !== news.at) setSeenAt(news.at);
  const count = away ? others.filter(entry => entry.at > seenAt).length : 0;
  const spoken = asked && asked._creationTime > (news?.at ?? 0) ? asked : news?.message;
  const [openedAt] = useState(spoken?._creationTime ?? 0);

  /** After anything above or below changed. It runs before the browser paints. */
  const last = entries.at(-1)?.id, lastSeen = useRef(last), hidden = useRef(false);
  const settle = useCallback((follows: boolean) => {
    const element = box.current;
    if (!element) return;
    if (follows) place.current = null;
    // A box out of sight cannot scroll. What was asked of it meanwhile is done once it is back.
    if (!element.clientHeight) { hidden.current = true; return; }
    // Above the end without a place: the reader has just scrolled, and the browser says so in a moment. Then the place is read.
    if (follows || hidden.current || place.current || Date.now() < gliding.current) keepPlace(element, place.current);
    hidden.current = false;
    markStuckDays(element);
  }, []);
  useLayoutEffect(() => {
    // Whoever reads the end sees what is added there.
    const added = last !== lastSeen.current;
    lastSeen.current = last;
    settle(added && followsEnd(box.current!, away));
  });
  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => settle(false));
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
      showAt(element, row);
      place.current = readPlace(element);
      setAway(isAway(element));
      if (Math.abs(element.scrollTop - from) > SHORT_JUMP) setBack({ place: before });
    }
    row.focus({ preventScroll: true });
    row.querySelector("[data-slot=bubble], [data-slot=pictures]")?.animate([{ outline: "2px solid hsl(var(--primary))" }, { outline: "2px solid transparent" }], { duration: 1500, easing: "ease-in" });
  }
  function showFound(messageId: string) {
    const element = box.current, row = element && placeRow(element, messageId);
    if (!element || !row) return;
    showAt(element, row.querySelector("mark") ?? row);
    place.current = readPlace(element);
    setAway(isAway(element));
  }
  useImperativeHandle(ref, () => ({ toEnd: () => toEnd(), jumpTo, showFound }));

  const open = useEffectEvent(async (still: () => boolean) => {
    if (newFrom === undefined) {
      // Opened again: at the same place, unless something was said since.
      const saved = rememberedPlace(ticketId, newest);
      if (saved) await goTo(saved);
      return;
    }
    await until(results => results.length >= MOST_FOR_NEWS || results.some(message => message._creationTime < newFrom));
    // Closed meanwhile, or opened a second time: the later one finds the place.
    if (!still()) return;
    const element = box.current, line = element?.querySelector("[data-slot=chat-new]");
    if (element && line) {
      showAt(element, line);
      place.current = element.scrollTop > -1 ? null : readPlace(element);
      markStuckDays(element);
      setAway(isAway(element));
    }
    setPlaced(true);
  });
  useLayoutEffect(() => {
    let mounted = true;
    void open(() => mounted);
    return () => { mounted = false; };
  }, []);

  const there = placed && shown && !away;
  useEffect(() => {
    onEnd?.(there);
    return () => onEnd?.(false);
  }, [there, onEnd]);

  const says = spoken && spoken._creationTime > openedAt ? `${spoken.by || t(spoken.by === "" ? "threadOther" : spoken.role === "staff" ? "threadTeam" : "threadCustomer")}: ${inOneLanguage(spoken.ask?.title ?? "", language) || spoken.body || t("feedAttachmentReply")}` : "";

  return <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
    <div ref={box} data-slot="chat-scroll" role="region" aria-label={t("ticketConversation")} tabIndex={0} onScroll={onScroll}
      // A folded text opens downwards, also at the very end.
      onClickCapture={event => { if ((event.target as Element).closest("[data-fold]")) place.current = readPlace(box.current!); }}
      className={cn("group/scroll flex min-h-0 flex-1 flex-col-reverse overflow-y-auto overflow-x-hidden overscroll-contain px-3 outline-none [overflow-anchor:none] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:px-4 lg:ps-6", !placed && "invisible")}>
      <div ref={inner} className="mx-auto w-full min-w-0 max-w-[860px] shrink-0 pb-3">
        {(status === "CanLoadMore" || status === "LoadingMore") && <div className="flex justify-center pt-1">
          <Button type="button" size="sm" variant="ghost" className="text-muted-foreground" busy={status === "LoadingMore"} onClick={older}>{t("loadOlderMessages")}</Button>
        </div>}
        {children}
      </div>
    </div>
    {!placed && <div className="absolute inset-0 px-3 pt-3"><Loading rows={3} /></div>}
    {placed && (away || back) && <div className="print:hidden pointer-events-none absolute inset-x-0 bottom-2 z-10 flex justify-center px-3">
      <Button type="button" size="sm" variant="outline" className="pointer-events-auto bg-background" {...keepKeyboard} onClick={() => {
        // The button goes, and the focus with it.
        requestAnimationFrame(() => { if (document.activeElement === document.body) box.current?.focus({ preventScroll: true }); });
        if (!back) { toEnd(true); return; }
        setBack(undefined);
        void goTo(back.place);
      }}>{back ? <CornerLeftDown aria-hidden /> : <ArrowDown aria-hidden />}{back ? copy.backThere : count ? copy.newMessages(count) : copy.newest}</Button>
    </div>}
    {/* A new message from the other side is read aloud once. Older ones never are. */}
    <p role="status" className="sr-only">{says}</p>
  </div>;
}
