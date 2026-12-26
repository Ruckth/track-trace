import { ArrowLeft, ChevronDown, ChevronUp } from "lucide-react";
import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { Button, IconButton } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { useConversation } from "../adapters/conversation";
import { useChatCopy } from "./chat-copy";
import { hasWord } from "./find-word";

/** Older messages load by themselves until this many are here. After that a tap looks further back. */
const LOOK_BACK = 300;
/** A press beside the word leaves the focus in it, so the keyboard of a phone stays open. */
const keepKeyboard = { onMouseDown: (event: MouseEvent) => event.preventDefault() };

export type Found = { word: string; id?: string };

/**
 * Finds a word in the messages of one issue, from the newest back. It stands in the place of the bar above the chat.
 * The messages must be on the page anyway, and the server cannot search inside Thai sentences, so this looks here.
 */
export function FindBar({ slot, texts, messages, older, onFound, onClose }: {
  slot: Element;
  /** Oldest first. */
  texts: { id: string; text: string }[];
  messages: ReturnType<typeof useConversation>["messages"]; older: () => void;
  onFound: (found: Found) => void; onClose: () => void;
}) {
  const copy = useChatCopy();
  const input = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState("");
  const [at, setAt] = useState(0);
  const [limit, setLimit] = useState(LOOK_BACK);
  const word = useDeferredValue(typed).trim();
  const hits = useMemo(() => word ? texts.filter(({ text }) => hasWord(text, word)).map(({ id }) => id).reverse() : [], [texts, word]);
  const { status, results } = messages, loaded = results.length;
  const more = status !== "Exhausted";
  const looking = word !== "" && more && loaded < limit;
  const place = Math.min(at, Math.max(0, hits.length - 1)), id = hits.at(place);

  useLayoutEffect(() => input.current?.focus({ preventScroll: true }), []);
  useEffect(() => { if (looking && status === "CanLoadMore") older(); }, [looking, status, loaded, older]);
  useEffect(() => { onFound({ word, id }); }, [word, id, onFound]);

  /** 1 goes back in time. The oldest one is followed by the newest, once nothing older can come. */
  function go(by: 1 | -1) {
    if (by === 1 && place === hits.length - 1 && more) { if (!looking) setLimit(loaded + LOOK_BACK); return; }
    if (hits.length) setAt((place + by + hits.length) % hits.length);
  }

  return createPortal(<>
    <IconButton label={copy.close} onClick={onClose}><ArrowLeft aria-hidden /></IconButton>
    <Input ref={input} value={typed} aria-label={copy.find} placeholder={copy.findHint} enterKeyHint="search" autoComplete="off" className="min-w-0 flex-1"
      onChange={event => { setTyped(event.target.value); setAt(0); setLimit(LOOK_BACK); }}
      onKeyDown={event => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        } else if (event.key === "Enter" && !event.nativeEvent.isComposing && event.keyCode !== 229) {
          event.preventDefault();
          go(event.shiftKey ? -1 : 1);
        }
      }} />
    <span role="status" className="shrink-0 whitespace-nowrap text-xs tabular-nums text-muted-foreground">
      {!word ? null : hits.length ? copy.foundOf(place + 1, `${hits.length}${more ? "+" : ""}`) : looking ? copy.stillLooking : !more && copy.findNone}
    </span>
    {word !== "" && !hits.length && more && !looking && <Button type="button" size="sm" variant="ghost" {...keepKeyboard} onClick={() => setLimit(loaded + LOOK_BACK)}>{copy.lookFurther}</Button>}
    <IconButton label={copy.older} disabled={!hits.length} {...keepKeyboard} onClick={() => go(1)}><ChevronUp aria-hidden /></IconButton>
    <IconButton label={copy.newer} disabled={!hits.length} {...keepKeyboard} onClick={() => go(-1)}><ChevronDown aria-hidden /></IconButton>
  </>, slot);
}
