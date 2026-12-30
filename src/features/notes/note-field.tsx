import { AtSign } from "lucide-react";
import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Button, IconButton } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { keepPicked, MAX_NOTE_LENGTH, mentionAt, type PickedName } from "../../../shared/ticket-notes";
import type { NotePerson } from "./adapters/notes";
import { useNoteCopy } from "./note-copy";

const SHOWN = 8;

/** The box a note is written in, new or old. `@` opens the list of the team. */
export function NoteField({ value, onChange, onSubmit, onEscape, people, disabled, label, autoFocus, children }: {
  value: string; onChange: (value: string) => void; onSubmit: () => void; onEscape?: () => void;
  people: NotePerson[] | undefined; disabled?: boolean; label: string; autoFocus?: boolean;
  /** The buttons beside `@`. */
  children: ReactNode;
}) {
  const copy = useNoteCopy();
  const list = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  // Kept words come back with the box, so `@` goes after them until the cursor is put somewhere.
  const [caret, setCaret] = useState(() => value.length);
  const [active, setActive] = useState(0);
  /** Where the list was closed with Escape. Another `@` opens it again. */
  const [dismissed, setDismissed] = useState<number>();
  const [picked, setPicked] = useState<PickedName[]>([]);
  const found = mentionAt(value, caret, (people ?? []).filter(person => !person.me), picked);
  const { at } = found;
  const matches = at === dismissed ? [] : found.matches.slice(0, SHOWN);
  const chosen = Math.min(active, matches.length - 1);

  function put(start: number, text: string) {
    const next = value.slice(0, start) + text + value.slice(caret);
    onChange(next);
    setPicked(names => keepPicked(names, value, next));
    const end = start + text.length;
    setCaret(end);
    requestAnimationFrame(() => { box.current?.focus(); box.current?.setSelectionRange(end, end); });
  }
  function choose(person: NotePerson) {
    put(at!, `@${person.name} `);
    setPicked(names => [...names.filter(name => name.at !== at), { at: at!, word: `@${person.name}` }]);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); onSubmit(); return; }
    if (matches.length) {
      const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
      if (step) { event.preventDefault(); setActive((chosen + step + matches.length) % matches.length); return; }
      if (event.key === "Enter" || event.key === "Tab" && !event.shiftKey) { event.preventDefault(); choose(matches[chosen]); return; }
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setDismissed(at); return; }
    }
    if (event.key === "Escape" && onEscape) { event.preventDefault(); event.stopPropagation(); onEscape(); }
  }

  return <div className="min-w-0 space-y-1.5 border-s-4 border-tone-amber ps-2">
    <Textarea ref={box} grow aria-label={label} placeholder={copy.placeholder} value={value} disabled={disabled} autoFocus={autoFocus}
      aria-controls={matches.length ? list : undefined} aria-activedescendant={matches.length ? `${list}-${chosen}` : undefined}
      onChange={event => { onChange(event.target.value); setPicked(names => keepPicked(names, value, event.target.value)); setCaret(event.target.selectionStart); setActive(0); if (at === undefined) setDismissed(undefined); }}
      onSelect={event => setCaret(event.currentTarget.selectionStart)} onKeyDown={onKeyDown} />
    {matches.length > 0 && <div id={list} role="listbox" aria-label={copy.people} className="flex flex-wrap gap-1">
      {matches.map((person, index) => <Button key={person.staffId} id={`${list}-${index}`} type="button" size="sm" role="option" aria-selected={index === chosen}
        variant={index === chosen ? "outline" : "ghost"} tabIndex={-1}
        // The cursor stays in the box.
        onPointerDown={event => event.preventDefault()} onClick={() => choose(person)}>{person.name}</Button>)}
    </div>}
    {value.length > MAX_NOTE_LENGTH - 500 && <p role="status" className={cn("text-xs", value.length > MAX_NOTE_LENGTH ? "text-destructive" : "text-muted-foreground")}>{copy.tooLong(value.length)}</p>}
    <div className="flex items-center justify-between gap-2">
      <IconButton size="sm" className="text-muted-foreground" disabled={disabled} label={copy.mention} onClick={() => {
        setDismissed(undefined);
        const before = value.slice(0, caret);
        put(caret, before && !/\s$/.test(before) ? " @" : "@");
      }}><AtSign /></IconButton>
      <div className="flex min-w-0 flex-wrap justify-end gap-1.5">{children}</div>
    </div>
  </div>;
}
