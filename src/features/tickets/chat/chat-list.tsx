import { CircleCheck, CircleDot, RotateCcw } from "lucide-react";
import { useState, type ReactNode, type Ref } from "react";
import { clockLabel } from "@/lib/activity-time";
import { useI18n } from "@/lib/i18n";
import type { Language } from "@/lib/language";
import type { MediaItem } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useChatCopy, type ChatCopy } from "./chat-copy";
import { startOfDay, type ChatDay, type Side } from "./items";
import { Message, type MessageActions } from "./message";
import type { ProgressLine } from "./progress";

const dayFormats = new Map<string, Intl.DateTimeFormat>();
/** "Today", "Yesterday", "Mon, 22 Dec", and the year once it is another one. */
function dayName(start: number, language: Language, copy: ChatCopy) {
  const today = startOfDay(Date.now());
  if (start >= today) return copy.today;
  // Noon, so a day with a clock change still counts as one.
  if (start === startOfDay(today - 43_200_000)) return copy.yesterday;
  const year = new Date(start).getFullYear() === new Date(today).getFullYear() ? undefined : "numeric" as const;
  const key = `${language} ${year}`;
  let format = dayFormats.get(key);
  if (!format) dayFormats.set(key, format = new Intl.DateTimeFormat(language === "th" ? "th-TH" : "en-US", { weekday: "short", day: "numeric", month: "short", year }));
  return format.format(start);
}

/** The conversation: days, groups of messages, and what the team did between them. */
export function ChatList({ days, mine, opening, openingFiles, justSent = false, found, listRef, className, ...actions }: MessageActions & {
  days: ChatDay[]; mine: Side;
  /** The text and files the issue began with, for the entry without a message. */
  opening?: ReactNode; openingFiles?: MediaItem[];
  /** The reader sent something while this page was open: their newest message shows a check mark. */
  justSent?: boolean;
  /** The message where a word was found. */
  found?: string;
  listRef?: Ref<HTMLOListElement>; className?: string;
}) {
  const { language } = useI18n();
  const copy = useChatCopy();
  const [chosen, setChosen] = useState<string>();
  const newest = justSent ? days.flatMap(day => day.items).filter(item => item.kind === "message" && item.entry.role === mine && !item.entry.open).at(-1)?.id : undefined;
  return <ol ref={listRef} className={cn("min-w-0", className)}>
    {days.map(day => <li key={day.start}>
      {/* In a chat that scrolls by itself it stays in view. Over a message it shows only while the reader scrolls. */}
      <p data-slot="chat-day" className="pointer-events-none flex justify-center pt-3 transition-opacity group-data-[slot=chat-scroll]/scroll:sticky group-data-[slot=chat-scroll]/scroll:-top-1.5 group-data-[slot=chat-scroll]/scroll:z-[1] data-[stuck]:opacity-0 group-data-[scrolling]/scroll:data-[stuck]:opacity-100"><span className="min-w-24 rounded-full border bg-background px-2.5 text-center text-xs font-semibold leading-5 text-muted-foreground">{dayName(day.start, language, copy)}</span></p>
      <ol>{day.items.map(item => item.kind === "message"
        ? <Message key={item.id} item={item} mine={mine} actions={actions} opening={opening} openingFiles={openingFiles} justSent={item.id === newest} found={item.id === found}
          chosen={chosen === item.id} onChoose={() => setChosen(before => before === item.id ? undefined : item.id)} />
        : item.kind === "new" ? <li key="new" data-slot="chat-new" className="flex items-center gap-2.5 pt-3 text-xs font-semibold text-primary before:h-px before:flex-1 before:bg-primary/50 after:h-px after:flex-1 after:bg-primary/50">{copy.newLine}</li>
        : item.line.word ? <Progress key={item.id} line={item.line} mine={mine} /> : item.line.node)}</ol>
    </li>)}
  </ol>;
}

const icons = { started: CircleDot, fixed: CircleCheck, closed: CircleCheck, notFixed: RotateCcw, saidFixed: CircleCheck };

function Progress({ line, mine }: { line: ProgressLine; mine: Side }) {
  const { language, formatDate } = useI18n();
  const copy = useChatCopy();
  const Icon = icons[line.word];
  const customer = mine === "customer";
  // Any of the customer's people can have said it, so their side reads no "you".
  const text = { started: copy.teamStarted, fixed: copy.teamFixed, closed: copy.teamClosed, notFixed: customer ? copy.toldNotFixed : copy.customerNotFixed, saidFixed: customer ? copy.toldFixed : copy.customerFixed }[line.word];
  return <li data-slot="chat-progress" data-place={line.id} className="flex items-start justify-center gap-1.5 pt-3 text-xs leading-5 text-muted-foreground">
    <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", line.word === "started" ? "text-primary" : line.word === "notFixed" ? "text-tone-amber" : line.word === "closed" ? "text-muted-foreground" : "text-tone-emerald")} />
    <span>{text}{line.at !== undefined && <> · <time dateTime={new Date(line.at).toISOString()} title={formatDate(line.at)} className="whitespace-nowrap tabular-nums">{clockLabel(language, line.at)}</time></>}</span>
  </li>;
}
