import { MAX_REPLY_LENGTH } from "../../shared/reply-text";

// Thai has few spaces, and a cut between two letters can leave a vowel or tone mark alone. Older browsers have no word finder.
const segmenter = (granularity: "word" | "grapheme") => typeof Intl.Segmenter === "function" ? new Intl.Segmenter("th", { granularity }) : undefined;
const words = segmenter("word");
const letters = segmenter("grapheme");
/** Only Latin letters, digits and signs, so Thai right behind an address stays outside. */
export const WEB_ADDRESS = /https:\/\/[\w\-.~:/?#[\]@!$&'()*+,;=%]+/g;

/** The best place to cut at or before `max`: after an empty line, a line, a sentence or a space, else between two words. Never inside an address. */
export function cutAt(text: string, max: number) {
  let at = 0;
  for (const mark of ["\n\n", "\n", ". ", " "]) {
    const found = text.lastIndexOf(mark, max - mark.length);
    if (found >= max * .75) { at = found + mark.length; break; }
  }
  if (!at) {
    const from = Math.max(0, max - 200);
    // Looks a little past the limit, so the last word it finds is a whole one.
    for (const word of words?.segment(text.slice(from, max + 50)) ?? []) if (word.index && word.index <= max - from) at = from + word.index;
    at ||= letters?.segment(text.slice(0, max + 50)).containing(max)?.index || max;
  }
  for (const link of text.matchAll(WEB_ADDRESS)) if (link.index && link.index < at && at < link.index + link[0].length) return link.index;
  return at;
}

/** The messages a text goes as. `to` is where each one ends in the text as typed. */
export function splitReply(text: string) {
  const parts: { body: string; to: number }[] = [];
  const end = text.trimEnd().length;
  let from = 0;
  while (end - from > MAX_REPLY_LENGTH) {
    const to = from + cutAt(text.slice(from), MAX_REPLY_LENGTH);
    parts.push({ body: text.slice(from, to).trim(), to });
    from = to;
  }
  return [...parts, { body: text.slice(from).trim(), to: text.length }].filter(part => part.body);
}
