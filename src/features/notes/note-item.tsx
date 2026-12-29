import { Pencil, StickyNote, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { UNDO_MS } from "@/features/tickets/operation-notices";
import { MessageText } from "@/features/tickets/chat/message-text";
import { clockLabel } from "@/lib/activity-time";
import { localizeError, useI18n } from "@/lib/i18n";
import { ticketHistoryCopy } from "@/lib/ticket-history-copy";
import { errorCode } from "../../../shared/errors";
import { findMentions, MAX_NOTE_LENGTH } from "../../../shared/ticket-notes";
import { useNoteActions, type Note, type NotePerson } from "./adapters/notes";
import { useNoteCopy } from "./note-copy";
import { NoteField } from "./note-field";

/** The words, with the names they call marked. */
function NoteWords({ body, people }: { body: string; people: NotePerson[] }) {
  // A name two people share is marked once.
  const found = findMentions(body, people).filter((mention, index, all) => mention.start !== all[index - 1]?.start);
  if (!found.length) return <MessageText text={body} />;
  return <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
    {found.map((mention, index) => <span key={mention.start}>{body.slice(found[index - 1]?.end ?? 0, mention.start)}<strong className="font-semibold text-primary">{body.slice(mention.start, mention.end)}</strong></span>)}
    {body.slice(found.at(-1)!.end)}
  </p>;
}

/** A note where it stands in the chat. It never looks like a message: a line at its side and the words say what it is. */
export function NoteItem({ note, people, writable }: { note: Note; people: NotePerson[] | undefined; writable: boolean }) {
  const copy = useNoteCopy();
  const { t, language, formatDate } = useI18n();
  const actions = useNoteActions();
  const [editing, setEditing] = useState<string>();
  const [busy, setBusy] = useState(false);
  const noteId = note.id;
  const failed = (error: unknown) => toast.error(errorCode(error) === "NOTE_CHANGED" ? copy.notUndone : localizeError(error, t));
  const undoable = (message: string, undo: () => Promise<unknown>) =>
    toast.success(message, { duration: UNDO_MS, action: { label: copy.undo, onClick: () => void undo().catch(failed) } });
  const by = [note.by, note.key && `${ticketHistoryCopy[language].key} ${note.key}`].filter(Boolean).join(" · ");

  async function save() {
    const body = editing?.trim();
    if (!body || body.length > MAX_NOTE_LENGTH || busy) return;
    setBusy(true);
    await actions.edit({ noteId, body }).then(changed => {
      if (changed) undoable(copy.changed, () => actions.undoEdit({ noteId, editedAt: changed }));
      setEditing(undefined);
    }, failed);
    setBusy(false);
  }

  return <li data-note-id={note.id} tabIndex={-1} className="min-w-0 scroll-my-16 pt-3 outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">
    <article aria-label={`${copy.note} · ${by}`} className="min-w-0 space-y-1 border-s-4 border-tone-amber ps-3 text-sm leading-relaxed">
      <p className="flex flex-wrap items-center gap-x-1.5 text-xs leading-5 text-muted-foreground">
        <StickyNote aria-hidden className="size-3.5 shrink-0 text-tone-amber" />
        <strong className="font-semibold text-foreground">{copy.note}</strong>
        <span className="[overflow-wrap:anywhere]">· {by}</span>
        <time dateTime={new Date(note.at).toISOString()} title={formatDate(note.at)} className="tabular-nums">· {clockLabel(language, note.at)}</time>
        {note.editedAt !== undefined && <span title={formatDate(note.editedAt)}>· {copy.edited}</span>}
      </p>
      {editing === undefined ? <NoteWords body={note.body} people={people ?? []} />
        : <NoteField value={editing} onChange={setEditing} onSubmit={() => void save()} onEscape={() => setEditing(undefined)} people={people} disabled={busy} label={copy.edit} autoFocus>
          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setEditing(undefined)}>{copy.cancel}</Button>
          <Button type="button" size="sm" variant="outline" busy={busy} disabled={!editing.trim() || editing.length > MAX_NOTE_LENGTH} onClick={() => void save()}>{copy.saveEdit}</Button>
        </NoteField>}
      {note.mine && writable && editing === undefined && <div className="-ms-2 flex gap-0.5">
        <Button type="button" size="sm" variant="ghost" className="px-2 text-muted-foreground" onClick={() => setEditing(note.body)}><Pencil aria-hidden />{copy.edit}</Button>
        <Button type="button" size="sm" variant="ghost" className="px-2 text-muted-foreground" onClick={() => {
          void actions.remove({ noteId }).then(() => undoable(copy.removed, () => actions.restore({ noteId })), failed);
        }}><Trash2 aria-hidden />{copy.remove}</Button>
      </div>}
    </article>
  </li>;
}
