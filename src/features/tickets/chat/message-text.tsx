import { Fragment, use, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cutAt, WEB_ADDRESS } from "@/lib/cut-text";
import { cn } from "@/lib/utils";
import { normalizeTicketReplyUrl } from "../../../../shared/ticket-reply-link";
import { useChatCopy } from "./chat-copy";
import { FindWord, hasWord, splitAtWord } from "./find-word";

/** Longer text is folded, unless little would be hidden. */
const FOLD_FROM = 900;
const FOLD_AT = 800;

/** The address in `text` at `start`, without the full stop or bracket that belongs to the sentence around it. */
function trimmed(address: string) {
  let end = address.length;
  for (;;) {
    const last = address[end - 1];
    if (/[.,;:!?'*]/.test(last)) end--;
    // A bracket closes one inside the address, as in /a_(b), or one in the sentence.
    else if (last === ")" && address.slice(0, end).split(")").length > address.slice(0, end).split("(").length) end--;
    else return address.slice(0, end);
  }
}

/** Only addresses the app would open for a reply link become links. */
export function textParts(text: string) {
  const parts: { text: string; href?: string }[] = [];
  let from = 0;
  for (const match of text.matchAll(WEB_ADDRESS)) {
    const shown = trimmed(match[0]);
    let href: string;
    try { href = normalizeTicketReplyUrl(shown); } catch { continue; }
    if (match.index > from) parts.push({ text: text.slice(from, match.index) });
    parts.push({ text: shown, href });
    from = match.index + shown.length;
  }
  if (from < text.length) parts.push({ text: text.slice(from) });
  return parts;
}

/** What a folded text shows. Undefined: all of it. */
export const foldedText = (text: string) => text.length > FOLD_FROM ? `${text.slice(0, cutAt(text, FOLD_AT)).replace(/[\s.]+$/, "")}…` : undefined;

/** The word that is looked for, underlined where it stands. */
function Marked({ text }: { text: string }) {
  const word = use(FindWord);
  if (!word) return text;
  return splitAtWord(text, word).map((part, index) => index % 2
    ? <mark key={index} className="bg-transparent font-bold text-primary underline decoration-2 underline-offset-2">{part}</mark> : <Fragment key={index}>{part}</Fragment>);
}

export function LinkedText({ text }: { text: string }) {
  return textParts(text).map((part, index) => part.href
    ? <a key={index} href={part.href} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2 [overflow-wrap:anywhere]"><Marked text={part.text} /></a>
    : <Marked key={index} text={part.text} />);
}

/** Text as it was typed, with its links. `render` draws the shown part another way, such as with numbered notes. */
export function MessageText({ text, className, render }: { text: string; className?: string; render?: (text: string) => ReactNode }) {
  const copy = useChatCopy();
  const [open, setOpen] = useState(false);
  const word = use(FindWord);
  // A word further down is not hidden from whoever looks for it.
  const folded = open || (word && hasWord(text, word)) ? undefined : foldedText(text);
  const shown = folded ?? text;
  return <>
    {render ? render(shown) : <p className={cn("whitespace-pre-wrap [overflow-wrap:anywhere]", className)}><LinkedText text={shown} /></p>}
    {folded && <Button type="button" variant="text" className="-ms-1.5" data-fold onClick={event => {
      // The button goes, so the focus stays with its message.
      event.currentTarget.closest<HTMLElement>("[tabindex]")?.focus({ preventScroll: true });
      setOpen(true);
    }}>{copy.readMore}</Button>}
  </>;
}
