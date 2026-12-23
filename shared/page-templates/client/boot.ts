import { choose, find, findAll, partSetups } from "./core";

/** Thai and English are both in the page. The switch chooses which one shows, and which one a screen reader hears. */
const languageSwitch = find(document, ".langs");
export function speak(language: string) {
  document.documentElement.lang = language;
  for (const element of findAll(document, "[data-words]")) {
    for (const [name, words] of Object.entries(JSON.parse(element.dataset.words!) as Record<string, Record<string, string>>)) element.setAttribute(name, words[language]);
  }
  choose(languageSwitch, find(languageSwitch, `[data-language="${language}"]`));
  dispatchEvent(new Event("language"));
}
languageSwitch?.addEventListener("click", event => {
  const button = (event.target as Element).closest<HTMLElement>("[data-language]");
  if (button) speak(button.dataset.language!);
});

for (const part of findAll(document, "[data-part]")) partSetups[part.dataset.part!]?.(part);
