/** How long a Project's own "Can you still work?" may be, counted as people see it: marks above and below a letter are free. */
export const WORK_QUESTION_LIMIT = 80;
/** Marks are free to count, not to pile up. */
const UNITS = 400;
/** Control and zero-width characters, and line breaks. */
const hidden = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

const seen = (text: string) => Array.from(text.replace(/\p{M}/gu, "")).length;

/** What the field keeps of what was typed or pasted. */
export function typedQuestion(value: string) {
  let text = "";
  for (const character of value.replace(hidden, "")) {
    if (seen(text + character) > WORK_QUESTION_LIMIT || text.length + character.length > UNITS) break;
    text += character;
  }
  return text;
}

/** Whether these words can be saved. Empty means the usual ones; anything else needs a letter or a number. */
export function validQuestion(value: string) {
  const text = value.trim();
  return typedQuestion(value) === value && (!text || /[\p{L}\p{N}]/u.test(text));
}
