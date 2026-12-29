/**
 * Search that also works for Thai, which has no spaces. The database index splits
 * text at spaces and punctuation only, so every Thai run is indexed as overlapping
 * pieces of one, two and three letters. A piece match is only a candidate: each row
 * is then checked against the real words.
 */

/** The database takes this many words in one search query. */
const MAX_TERMS = 16;
/** Bounds the indexed field. Ordinary text stays far below it. */
export const MAX_PIECES = 12_000;

const RUN = /[\p{L}\p{M}\p{N}]+/gu;
const BY_SCRIPT = /[\u0E00-\u0E7F]+|[^\u0E00-\u0E7F]+/g;
const isThai = (word: string) => /^[\u0E00-\u0E7F]/.test(word);

/** Case, Unicode forms and tone marks typed or left out make no difference. */
function clean(text: string) {
  return text.normalize("NFC").toLowerCase()
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    // Invisible marks inside an emoji such as a warning sign, which would stick to the word beside it.
    .replace(/[\p{Variation_Selector}\u20E3]/gu, "")
    // Marks above a letter that are often left out: tone marks, maitaikhu, thanthakhat.
    .replace(/[\u0E3A\u0E47-\u0E4C\u0E4E]/g, "")
    // Sara am typed as its two halves.
    .replace(/\u0E4D\u0E32/g, "\u0E33");
}

/** English and number words whole; a Thai run, however long, as one word. */
export function searchWords(text: string): string[] {
  return clean(text).match(RUN)?.flatMap(run => run.match(BY_SCRIPT) ?? []) ?? [];
}

const slices = (word: string, size: number) => Array.from({ length: Math.max(0, word.length - size + 1) }, (_, at) => word.slice(at, at + size));

/** What a Ticket keeps for search: the text rows are checked against, and the pieces the index holds. */
export function ticketSearchFields(ticket: { title: string; description: string }, closing?: { problem: string; changed: string; todo?: string } | null) {
  // The description comes last: it is the only part long enough to reach the bound.
  const words = searchWords([ticket.title, closing?.problem, closing?.changed, closing?.todo, ticket.description].join("\n"));
  const pieces = new Set<string>();
  for (const word of words) {
    for (const piece of isThai(word) ? [3, 2, 1].flatMap(size => slices(word, size)) : [word]) {
      if (pieces.size < MAX_PIECES) pieces.add(piece);
    }
  }
  return { searchText: words.join(" "), searchPieces: [...pieces].join(" ") };
}

/** Pieces of one word, the ones that together cover it first. */
function termsOf(word: string) {
  if (!isThai(word) || word.length <= 3) return [word];
  const pieces = slices(word, 3), last = pieces.length - 1;
  const covering = (at: number) => at % 3 === 0 || at === last;
  return [...pieces.filter((_, at) => covering(at)), ...pieces.filter((_, at) => !covering(at))];
}

/**
 * A query as the words a row must hold and the terms to ask the index for.
 * As the index does, only the last word typed also matches the start of a longer
 * English word or number; a Thai word matches anywhere.
 */
export function parseSearch(query: string) {
  const typed = searchWords(query);
  if (!typed.length) return null;
  const words = [...new Set(typed)];
  const tail = typed[typed.length - 1];
  const open = isThai(tail) ? undefined : tail;
  // Every word gets a term before any word gets a second one. Longer words are
  // rarer, so they go first when there are more words than terms.
  const queues = [...words].sort((a, b) => b.length - a.length).map(termsOf);
  const terms = new Set<string>(open ? [open] : []);
  for (let round = 0; terms.size < MAX_TERMS && queues.some(queue => round < queue.length); round++) {
    for (const queue of queues) if (round < queue.length && terms.size < MAX_TERMS) terms.add(queue[round]);
  }
  // The index matches a prefix for its last term only.
  if (open) { terms.delete(open); terms.add(open); }
  return {
    words: words.length,
    terms: [...terms].join(" "),
    /** How many of the words a Ticket's search text holds. */
    count(searchText: string) {
      const text = ` ${searchText} `;
      return words.filter(word => text.includes(isThai(word) ? word : word === open ? ` ${word}` : ` ${word} `)).length;
    },
  };
}
