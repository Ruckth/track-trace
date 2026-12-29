import { useState } from "react";
import { splitReply } from "@/lib/cut-text";
import { MAX_REPLY_LENGTH, MAX_REPLY_PARTS } from "../../../../shared/reply-text";
import { useChatCopy, type ChatCopy } from "./chat-copy";

/** From here on the line says how much still fits. */
const NEAR = 300;

export type ReplyCount = { kind: "left" | "parts" | "over"; n: number };

/** What the writer has to know about the length, or nothing while there is plenty of room. */
export function replyCount(text: string): ReplyCount | undefined {
  const length = text.trimEnd().length;
  if (length < MAX_REPLY_LENGTH - NEAR) return undefined;
  const parts = splitReply(text);
  // Cuts come a little early, so what is too much starts where the last message ends.
  if (parts.length > MAX_REPLY_PARTS) return { kind: "over", n: length - parts[MAX_REPLY_PARTS - 1].to };
  return parts.length > 1 ? { kind: "parts", n: parts.length } : { kind: "left", n: Math.max(0, MAX_REPLY_LENGTH - length) };
}

const words = (copy: ChatCopy, { kind, n }: ReplyCount) => kind === "left" ? copy.charactersLeft(n) : kind === "parts" ? copy.goesAs(n) : copy.tooMany(n);

export function ReplyCountLine({ count }: { count: ReplyCount | undefined }) {
  const copy = useChatCopy();
  const text = count && words(copy, count);
  // Read aloud when it says something new, not again on every key.
  const kind = count && (count.kind === "parts" ? `parts${count.n}` : count.kind);
  const [spoken, setSpoken] = useState({ kind, text });
  if (spoken.kind !== kind) setSpoken({ kind, text });
  return <>
    <span role="status" className="sr-only">{spoken.text}</span>
    {count && <p aria-hidden data-slot="reply-count" className={count.kind === "over" ? "px-1 text-xs text-destructive" : "px-1 text-xs text-muted-foreground"}>{text}</p>}
  </>;
}
