import { StickyNote } from "lucide-react";
import { useContext, useRef, useState } from "react";
import { toast } from "sonner";
import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { ReplyDrafts } from "@/features/tickets/reply-drafts";
import { localizeError, useI18n } from "@/lib/i18n";
import { REPLIES, repliesAreOver, tabStore } from "@/lib/kept-words";
import { MAX_NOTE_LENGTH } from "../../../shared/ticket-notes";
import { useAddNote, type NotePerson } from "./adapters/notes";
import { useNoteCopy } from "./note-copy";
import { NoteField } from "./note-field";

/** Blocked storage has nothing. */
function kept(name: string) {
  try { return JSON.parse(tabStore()?.getItem(name) ?? "null") as unknown; }
  catch { return null; }
}
function keep(name: string, text: string) {
  if (repliesAreOver()) return;
  const store = tabStore();
  if (!store) return;
  try {
    if (text) store.setItem(name, JSON.stringify(text));
    else store.removeItem(name);
  } catch { /* The words live as long as this box. */ }
}

/**
 * Words of a note that is not saved yet. They have a place of their own, so they can never be read as a reply,
 * and go with the replies at sign out.
 */
function useNoteDraft(ticketId: Id<"tickets">) {
  const name = `${REPLIES}${useContext(ReplyDrafts)?.person}.note.${ticketId}`;
  const [text, setText] = useState(() => {
    const saved = kept(name);
    return typeof saved === "string" ? saved : "";
  });
  return [text, (next: string) => { setText(next); keep(name, next); }] as const;
}

export function NoteBox({ ticketId, people }: { ticketId: Id<"tickets">; people: NotePerson[] | undefined }) {
  const copy = useNoteCopy();
  const { t } = useI18n();
  const add = useAddNote();
  const [text, setText] = useNoteDraft(ticketId);
  const [busy, setBusy] = useState(false);
  /** The same words sent again are the same note. */
  const request = useRef<{ body: string; id: string }>(undefined);
  const ready = Boolean(text.trim()) && text.length <= MAX_NOTE_LENGTH && !busy;

  async function save() {
    if (!ready) return;
    const body = text.trim();
    if (request.current?.body !== body) request.current = { body, id: crypto.randomUUID() };
    setBusy(true);
    await add({ ticketId, body, requestId: request.current.id }).then(() => {
      request.current = undefined;
      setText("");
    }, error => toast.error(localizeError(error, t)));
    setBusy(false);
  }

  return <form className="py-1" onSubmit={event => { event.preventDefault(); void save(); }}>
    <NoteField value={text} onChange={setText} onSubmit={() => void save()} people={people} disabled={busy} label={copy.note}>
      <Button type="submit" variant="outline" disabled={!ready} busy={busy}><StickyNote aria-hidden />{copy.save}</Button>
    </NoteField>
  </form>;
}
