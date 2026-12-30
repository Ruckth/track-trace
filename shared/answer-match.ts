/**
 * Which ready answers fit what somebody typed, without AI. It compares the typed words with the
 * questions only, by the characters they share, and a weak match is left out. Built on the words
 * and Thai pieces of the Ticket search (shared/search-pieces.ts).
 */
import { parseSearch, searchWords } from "./search-pieces";

type Wording = { question: string; answer: string; steps: string[] };
export type Answered = { th?: Wording; en?: Wording };

/** How many answers show under a new issue. */
export const SHOWN_ANSWERS = 2;

/** What one English word counts for, in characters, beside Thai. */
const WORD = 4;
/** Less than this in common is chance, unless it is the whole question. */
const ENOUGH = 6;

const ENGLISH_STOP = new Set(("a an and are as at be been but by can cannot cant could did do does doesn doesnt don dont for from had has have "
  + "help how i if in is isn it its me my need no not of off on one or our out please problem issue so some still that the then there they "
  + "this to up us want was we what when where which why will with won wont work working works would you your").split(" "));
// Words any Thai sentence may hold. Cleaned as typed words are, and the longest taken out first.
const THAI_STOP = ["อย่างไร", "ยังไง", "ทำไง", "ครับ", "ต้องการ", "อยาก", "ช่วย", "หน่อย", "ด้วย", "อะไร", "ไหม", "มั้ย", "ได้", "ไม่", "ค่ะ", "คะ",
  "แล้ว", "และ", "หรือ", "ของ", "ให้", "เป็น", "อยู่", "การ", "ที่", "จะ", "ใน", "มี", "ทำ"]
  .map(word => searchWords(word).join("")).sort((a, b) => b.length - a.length);

const thai = (word: string) => /^[฀-๿]/.test(word);
const telling = (word: string) => word.length > 1 && !ENGLISH_STOP.has(word) && !/^\p{Nd}+$/u.test(word);
/** `print`, `printer` and `printing` count as one word, and `change` and `changing`. */
const stem = (word: string) => { const short = word.replace(/(ing|ed|es|s|e)$/, ""); return short.length < 3 ? word : short; };
function same(one: string, other: string) {
  const a = stem(one), b = stem(other);
  return a === b || Math.min(a.length, b.length) >= 4 && Math.abs(a.length - b.length) <= 3 && (a.startsWith(b) || b.startsWith(a));
}

/** The words of a text that say something: English words, and the parts of Thai runs between the common words. */
export function tellingWords(text: string) {
  return searchWords(text).flatMap(word => thai(word)
    ? THAI_STOP.reduce((rest, stop) => rest.split(stop).join(" "), word).split(" ").filter(part => part.length > 1)
    : telling(word) ? [word] : []);
}

// Where the runtime cannot split words, a Thai run stays whole.
type Segmenter = new (locale: string, options: { granularity: "word" }) => { segment(text: string): Iterable<{ segment: string; isWordLike?: boolean }> };

/**
 * The words of a search, as a person reads them, to count the ones that found nothing. Thai has no
 * spaces, so it is split by the dictionary of the runtime, before tone marks are taken off. `key` is the
 * word as it is compared. Numbers in any digits, very long runs and common words are left out.
 */
export function wordsToCount(text: string) {
  const { Segmenter } = Intl as unknown as { Segmenter?: Segmenter };
  const typed = text.normalize("NFC").toLowerCase();
  const parts = Segmenter ? [...new Segmenter("th", { granularity: "word" }).segment(typed)].filter(part => part.isWordLike).map(part => part.segment) : typed.split(/\s+/);
  const found = new Map<string, string>();
  for (const part of parts) {
    for (const word of part.match(/[\p{L}\p{M}\p{N}]+/gu) ?? []) {
      const key = searchWords(word).join("");
      // A long number is more likely somebody's own detail than a word, in any digits.
      if (key && word.length <= 30 && !/\p{Nd}{4}|^\p{Nd}+$/u.test(word) && tellingWords(word).length) found.set(key, word);
    }
  }
  return [...found].map(([key, word]) => ({ key, word }));
}

type Typed = { english: string[]; thai: string };
function typedOf(text: string): Typed {
  const words = searchWords(text);
  return { english: words.filter(word => !thai(word) && telling(word)), thai: words.filter(thai).join(" ") };
}

/** The characters of a question that say something, and how many of them the typed words hold. */
function heldOf(typed: Typed, question: string) {
  let total = 0, held = 0;
  for (const part of new Set(tellingWords(question))) {
    if (!thai(part)) {
      total += WORD;
      if (typed.english.some(word => same(word, part))) held += WORD;
      continue;
    }
    total += part.length;
    const size = Math.min(3, part.length), found = new Set<number>();
    for (let at = 0; at + size <= part.length; at++) {
      if (typed.thai.includes(part.slice(at, at + size))) for (let next = at; next < at + size; next++) found.add(next);
    }
    held += found.size;
  }
  return { held, share: total ? held / total : 0, total };
}

/** How much of one question the typed words hold, from 0 (too little to show) up. */
function cover(typed: Typed, question: string) {
  const { held, share, total } = heldOf(typed, question);
  const fits = held >= ENOUGH && share >= 0.5 || held >= 10 && share >= 1 / 3 || held === total && total >= WORD;
  return fits ? held + share : 0;
}

/** How much two short texts say the same: how much of each the other holds. 0 to 1, the smaller of the two. */
export function alike(one: string, other: string) {
  const a = heldOf(typedOf(one), other), b = heldOf(typedOf(other), one);
  return { held: Math.min(a.held, b.held), share: Math.min(a.share, b.share), either: Math.max(a.share, b.share) };
}

/** The answers that fit the text, the best first. Either language of an answer may be the one that fits. */
export function fittingAnswers<A extends Answered>(text: string, answers: readonly A[]) {
  const typed = typedOf(text);
  return answers.map(answer => ({ answer, score: Math.max(0, ...[answer.th, answer.en].map(wording => wording ? cover(typed, wording.question) : 0)) }))
    .filter(item => item.score > 0).sort((a, b) => b.score - a.score).map(item => item.answer);
}

/** What a new issue shows: those that fit, and the one somebody has open, also once it fits no more. Never more than fit on it. */
export function withOpen<A extends { id: string }>(fitting: readonly A[], opened: A | undefined) {
  const shown = opened && !fitting.some(item => item.id === opened.id) ? [opened, ...fitting] : fitting;
  return shown.slice(0, SHOWN_ANSWERS);
}

/** The search field of Guides: the answers that hold every word typed, or else the ones whose question fits. */
export function searchAnswers<A extends Answered>(query: string, answers: readonly A[]) {
  const parsed = parseSearch(query);
  if (!parsed) return [...answers];
  const found = answers.filter(answer => {
    const text = [answer.th, answer.en].flatMap(wording => wording ? [wording.question, wording.answer, ...wording.steps] : []).join("\n");
    return parsed.count(searchWords(text).join(" ")) === parsed.words;
  });
  return found.length ? found : fittingAnswers(query, answers);
}
