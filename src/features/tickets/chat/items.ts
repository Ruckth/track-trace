import type { ReactNode } from "react";
import type { TicketMessage } from "../adapters/conversation";
import type { Outgoing } from "./outbox";
import type { ProgressLine } from "./progress";

export type Side = TicketMessage["role"];
/** What stands in a bubble. */
export type Entry = {
  id: string; role: Side; at: number;
  /** Missing for the text the issue began with. */
  message?: TicketMessage;
  /** Who wrote it, where the side alone does not say it. Another name on the same side has its own group. */
  name?: string;
  /** On its way or not sent. It stands last, and only the rest of the same text joins it. */
  open?: boolean;
  /** The Send it came from, until it has arrived. */
  request?: string;
  /** It did not go, and somebody has to decide. */
  failed?: Outgoing;
  /** Its photos are on their way. */
  upload?: Outgoing["upload"];
  /** They go a second time, and the first may have arrived. */
  again?: boolean;
};
/** What stands between the messages: what the team did, or for staff a team note, drawn by the one who gives it. */
export type ChatLine = ProgressLine | { id: string; at: number; node: ReactNode; word?: undefined };
export type ChatItem =
  /** `first` shows who, `last` shows when. */
  | { kind: "message"; id: string; entry: Entry; first: boolean; last: boolean }
  | { kind: "progress"; id: string; line: ChatLine }
  | { kind: "new"; id: "new" };
export type ChatDay = { start: number; items: ChatItem[] };

const JOIN_MS = 5 * 60_000;
export const startOfDay = (at: number) => new Date(at).setHours(0, 0, 0, 0);

/**
 * Oldest first. Messages join when they come from the same side on the same day, at most five minutes apart.
 * The "New" line stands above the first message of the other side from `newFrom` on.
 */
export function chatDays(entries: Entry[], progress: ChatLine[], { mine, newFrom }: { mine: Side; newFrom?: number }): ChatDay[] {
  const days: ChatDay[] = [];
  let group: Extract<ChatItem, { kind: "message" }> | undefined;
  const add = (at: number, item: ChatItem) => {
    const start = startOfDay(at), day = days.at(-1);
    // A clock that runs behind does not open an older day under a newer one.
    if (day && start <= day.start) { day.items.push(item); return; }
    group = undefined;
    days.push({ start, items: [item] });
  };
  let lines = 0, news = newFrom === undefined;
  const linesUntil = (at: number) => {
    for (let time = progress[lines]?.at; time !== undefined && time <= at; time = progress[++lines]?.at) {
      group = undefined;
      add(time, { kind: "progress", id: progress[lines].id, line: progress[lines] });
    }
  };
  for (const entry of entries) {
    if (!entry.open) linesUntil(entry.at - 1);
    if (!news && entry.role !== mine && entry.at >= newFrom!) {
      news = true;
      group = undefined;
      add(entry.at, { kind: "new", id: "new" });
    }
    const before = group?.entry;
    // Photos take a while. Meanwhile the message before them keeps its time and its check mark.
    const joins = before && !entry.upload && (!before.open || (before.request !== undefined && before.request === entry.request)) && before.role === entry.role && before.name === entry.name && entry.at - before.at <= JOIN_MS
      && startOfDay(entry.at) <= startOfDay(before.at);
    const item: ChatItem = { kind: "message", id: entry.id, entry, first: !joins, last: true };
    if (joins) group!.last = false;
    add(entry.at, item);
    group = item;
  }
  linesUntil(Infinity);
  // What has no time of its own, such as "You said it is fixed", is the end of the story.
  for (const line of progress.slice(lines)) add(days.at(-1)?.start ?? Date.now(), { kind: "progress", id: line.id, line });
  return days;
}
