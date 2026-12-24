import { html, plainText, richText, trusted, type Html } from "./html";
import type { IconName } from "./icon-names";
import { ICONS } from "./icons.generated";
import { PAGE_COUNTS, PAGE_WORDS, type PageCount, type PageWord } from "./words";
import type { Box, PageLanguage, TemplatePage, Words } from "./types";

/**
 * A picture ready for the page. `src` is its address next to the page. The first
 * picture also comes as `data`, so it is inside the page. `papers` holds the colour around a
 * place, by `boxKey`, for typed text that has to be covered first.
 */
export type PagePicture = { src: string; data?: string; width: number; height: number; papers?: Readonly<Record<string, string>> };
export type PagePictures = Readonly<Record<string, PagePicture>>;

export const boxKey = (box: Box) => box.join(" ");

/** One page while it is drawn: its languages, its pictures and the icons it turned out to need. */
export class Drawing {
  readonly icons = new Set<IconName>();
  readonly languages: PageLanguage[];

  constructor(readonly page: TemplatePage, readonly pictures: PagePictures) {
    this.languages = page.languages;
  }

  get language() { return this.languages[0]; }
  get two() { return this.languages.length === 2; }

  picture(name: string): PagePicture {
    const picture = this.pictures[name];
    if (!picture) throw new Error(`PAGE_PICTURE_MISSING: ${name}`);
    return picture;
  }

  private readonly inside = new Set<string>();
  /** Where an image comes from. Data is written once; the next image of the same picture uses the address. */
  source(name: string) {
    const { src, data } = this.picture(name);
    if (!data || this.inside.has(name)) return src;
    this.inside.add(name);
    return data;
  }
  isInside(name: string) { return this.inside.has(name); }

  private in(words: Words, language: PageLanguage) {
    return typeof words === "string" ? words : words[language] ?? words[this.language] ?? "";
  }

  /** The number of the first step of a section, for a link to it. */
  stepOf(section: string) {
    const steps = this.page.parts.find(part => part.type === "steps");
    let number = 1;
    for (const item of steps?.type === "steps" ? steps.sections : []) {
      if (item.id === section) return number;
      number += item.items.length;
    }
    return 1;
  }

  /** The same markup once per language; only one of them shows. */
  perLanguage(show: (language: PageLanguage) => Html) {
    return html`${this.languages.map(language => html`<span lang="${language}">${show(language)}</span>`)}`;
  }

  private each(words: Words, show: (text: string) => Html): Html {
    if (typeof words === "string" || !this.two) return show(this.in(words, this.language));
    return html`${this.languages.map(language => html`<span lang="${language}">${show(this.in(words, language))}</span>`)}`;
  }

  /** Words from the content file, with `**bold**` and `` `code` ``. */
  text(words: Words) { return this.each(words, richText); }
  /** One of the page's own words. */
  word(word: PageWord) { return this.each(PAGE_WORDS[word], text => html`${text}`); }

  /** One of the page's own sentences with numbers in it: they stand in another place in each language. */
  count(sentence: PageCount, ...numbers: number[]) {
    const say = (language: PageLanguage) => PAGE_COUNTS[sentence][language](...numbers as [number, number]);
    return this.each({ th: say("th"), en: say("en") }, text => html`${text}`);
  }

  /** Attributes such as `aria-label`. With two languages the page's script can change them. */
  attributes(values: Record<string, Words | ((language: PageLanguage) => string)>) {
    const entries = Object.entries(values).map(([name, words]) => ({
      name, read: (language: PageLanguage) => plainText(typeof words === "function" ? words(language) : this.in(words, language)),
    }));
    const now = entries.map(({ name, read }) => html` ${name}="${read(this.language)}"`);
    if (!this.two) return html`${now}`;
    const all = Object.fromEntries(entries.map(({ name, read }) => [name, { th: read("th"), en: read("en") }]));
    return html`${now} data-words="${JSON.stringify(all)}"`;
  }

  label(word: PageWord) { return this.attributes({ "aria-label": PAGE_WORDS[word] }); }
  /** The words of one language, for text put together from parts. */
  plain(words: Words, language: PageLanguage) { return plainText(this.in(words, language)); }

  /** Makes an icon available, also to the page's script. */
  need(name: IconName) { this.icons.add(name); }
  icon(name: IconName) {
    this.need(name);
    return html`<svg class="ic" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  }

  sprite() {
    return html`<svg class="sprite" aria-hidden="true">${[...this.icons].sort().map(name => html`<symbol id="i-${name}" viewBox="0 0 24 24">${trusted(ICONS[name])}</symbol>`)}</svg>`;
  }

  heading(words: Words | undefined) { return words === undefined ? undefined : html`<h2>${this.text(words)}</h2>`; }
}
