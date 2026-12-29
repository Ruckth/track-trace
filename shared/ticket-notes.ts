/** Notes only the team sees. The rules the server and the screen share. */
export const MAX_NOTE_LENGTH = 5_000;

const wordCharacter = /[a-z0-9_]/i;
export type Mention<T> = { start: number; end: number; person: T };

/**
 * Where a text names somebody as `@Name`. The longest name wins, and a name that goes on as a longer
 * Latin word is nobody. Thai runs on without spaces, so a Thai letter may follow.
 */
export function findMentions<T extends { name: string }>(text: string, people: readonly T[]): Mention<T>[] {
  const byLength = [...people].filter(person => person.name).sort((a, b) => b.name.length - a.name.length);
  const found: Mention<T>[] = [];
  for (let at = text.indexOf("@"); at >= 0; at = text.indexOf("@", at + 1)) {
    // Not inside an address such as name@example.com.
    if (at > 0 && wordCharacter.test(text[at - 1])) continue;
    const matches = byLength.filter(person => {
      const end = at + 1 + person.name.length;
      return text.slice(at + 1, end).toLowerCase() === person.name.toLowerCase()
        && !(wordCharacter.test(person.name.at(-1)!) && wordCharacter.test(text[end] ?? ""));
    });
    // Two people with one name are both meant.
    for (const person of matches.filter(match => match.name.length === matches[0].name.length)) {
      found.push({ start: at, end: at + 1 + person.name.length, person });
    }
  }
  return found;
}

/** A name picked from the list: where its `@` stands, and `@name`. */
export type PickedName = { at: number; word: string };

/** Picked names after the words changed from `before` to `after`. One that was changed inside is forgotten. */
export function keepPicked(picked: PickedName[], before: string, after: string) {
  let same = 0;
  while (same < before.length && before[same] === after[same]) same++;
  return picked
    .map(name => name.at < same ? name : { ...name, at: name.at + after.length - before.length })
    .filter(name => name.at >= 0 && after.startsWith(name.word, name.at));
}

/**
 * The name being written before the cursor, with its `@`, and who it could be. A picked name is finished,
 * and so is a whole name with a space after it: Enter there is a new line.
 */
export function mentionAt<Person extends { name: string }>(text: string, caret: number, people: readonly Person[], picked: readonly PickedName[]) {
  const typed = /(^|[^a-z0-9_])@([^@\n]{0,30})$/i.exec(text.slice(0, caret));
  if (!typed) return { at: undefined, matches: [] as Person[] };
  const at = caret - typed[2].length - 1, query = typed[2].toLowerCase();
  const finished = picked.some(name => name.at === at && caret >= at + name.word.length)
    || people.some(person => query === `${person.name.toLowerCase()} `);
  return { at, matches: finished ? [] : people.filter(person => person.name.toLowerCase().startsWith(query)) };
}
