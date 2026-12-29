import { useEffect, useRef, type RefObject } from "react";
import type { Ticket } from "@/lib/types";
import type { ChatLine } from "@/features/tickets/chat/items";
import { useNotePeople, useNotes } from "./adapters/notes";
import { NoteItem } from "./note-item";

/**
 * The notes of a Ticket as lines of its chat, among `lines` by their time. `since` leaves out what is older
 * than the oldest message on the page. `target` is the note an alert opened: it is shown whatever its age.
 */
export function useNoteLines(ticket: Ticket, lines: ChatLine[], { since, target, list }: { since: number; target?: string; list: RefObject<HTMLOListElement | null> }) {
  const found = useNotes(ticket._id);
  const notes = found?.notes;
  const people = useNotePeople();
  const shown = notes?.filter(note => note.at >= since || note.id === target) ?? [];
  const there = shown.some(note => note.id === target);
  const handled = useRef<string>(undefined);
  useEffect(() => {
    if (!there || !target || handled.current === target) return;
    const item = list.current?.querySelector<HTMLElement>(`[data-note-id="${CSS.escape(target)}"]`);
    if (!item) return;
    handled.current = target;
    item.scrollIntoView({ block: "center" });
    item.focus({ preventScroll: true });
  }, [there, target, list]);
  const all: ChatLine[] = [...lines, ...shown.map(note => ({ id: note.id, at: note.at,
    node: <NoteItem key={note.id} note={note} people={people} writable={ticket.lifecycle === "active"} /> }))];
  // What has no time of its own stays at the end.
  return { lines: all.sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity)), people, older: found?.older ?? false };
}
