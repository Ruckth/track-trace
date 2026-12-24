/**
 * The only way to make HTML for a template page. Every value is escaped unless
 * it already is `Html`, so text from a content file can never become markup.
 */
export class Html {
  constructor(readonly text: string) {}
  toString() { return this.text; }
}

export type Value = Html | string | number | false | null | undefined | readonly Value[];

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, sign => ESCAPES[sign]);

function write(value: Value): string {
  if (value instanceof Html) return value.text;
  if (Array.isArray(value)) return (value as readonly Value[]).map(write).join("");
  return value === undefined || value === null || value === false ? "" : escapeHtml(String(value));
}

export function html(strings: TemplateStringsArray, ...values: Value[]) {
  return new Html(strings.reduce((text, part, index) => text + write(values[index - 1]) + part));
}

/** Only for code and styles from this repository, never for text from a content file. */
export const trusted = (text: string) => new Html(text);

/** Data for the page's own script. `<` is written as an escape, so it cannot end the script. */
export const jsonScript = (value: unknown) => new Html(JSON.stringify(value).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029"));

/** Data inside a single-quoted attribute. Double quotes stay as they are, which keeps it short. */
export const jsonAttribute = (value: unknown) => new Html(JSON.stringify(value).replace(/&/g, "&amp;").replace(/'/g, "&#39;").replace(/</g, "&lt;"));

/** `**bold**` and `` `code` `` become elements; everything else stays plain text. */
export function richText(text: string): Html {
  return new Html(text.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map(piece =>
    piece.startsWith("**") && piece.length > 4 ? `<b>${escapeHtml(piece.slice(2, -2))}</b>`
      : piece.startsWith("`") && piece.length > 2 ? `<code>${escapeHtml(piece.slice(1, -1))}</code>` : escapeHtml(piece)).join(""));
}

export const plainText = (text: string) => text.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1");
