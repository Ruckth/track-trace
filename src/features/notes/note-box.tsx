import { StickyNote } from "lucide-react";
import { toast } from "sonner";
import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { localizeError, useI18n } from "@/lib/i18n";
import { MAX_NOTE_LENGTH } from "../../../shared/ticket-notes";
import { useAddNote, type NotePerson } from "./adapters/notes";
import { useNoteCopy } from "./note-copy";
import { useNoteDraft } from "./note-draft";
import { NoteField } from "./note-field";

export function NoteBox({ ticketId, people }: { ticketId: Id<"tickets">; people: NotePerson[] | undefined }) {
  const copy = useNoteCopy();
  const { t } = useI18n();
  const add = useAddNote();
  const [{ words, saving }, draft] = useNoteDraft(ticketId);
  const ready = Boolean(words.trim()) && words.length <= MAX_NOTE_LENGTH && !saving;

  function save() {
    if (!ready) return;
    void draft.save((body, requestId) => add({ ticketId, body, requestId })).catch(error => toast.error(localizeError(error, t)));
  }

  return <form className="py-1" onSubmit={event => { event.preventDefault(); save(); }}>
    <NoteField value={words} onChange={draft.write} onSubmit={save} people={people} disabled={saving} label={copy.note}>
      <Button type="submit" variant="outline" disabled={!ready} busy={saving}><StickyNote aria-hidden />{copy.save}</Button>
    </NoteField>
  </form>;
}
