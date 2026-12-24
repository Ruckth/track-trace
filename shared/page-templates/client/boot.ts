import { choose, find, findAll, make, partSetups, startPlace, tellApp } from "./core";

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
  if (!button) return;
  speak(button.dataset.language!);
  tellApp({ language: button.dataset.language });
});
const startLanguage = startPlace.get("language"), startTheme = startPlace.get("theme");
if (languageSwitch && (startLanguage === "th" || startLanguage === "en")) speak(startLanguage);
if (startTheme) document.documentElement.dataset.theme = startTheme;

/** Paper is white, and a closed answer cannot be opened on it. */
addEventListener("beforeprint", () => {
  document.documentElement.dataset.theme = "light";
  for (const answer of findAll<HTMLDetailsElement>(document, "details:not([open])")) { answer.open = true; answer.dataset.closed = ""; }
});
addEventListener("afterprint", () => {
  document.documentElement.dataset.theme = startTheme ?? "";
  for (const answer of findAll<HTMLDetailsElement>(document, "[data-closed]")) { answer.open = false; delete answer.dataset.closed; }
});
const printButton = find<HTMLButtonElement>(document, ".print");
printButton?.addEventListener("click", () => {
  printButton.disabled = true;
  // The list loads its pictures only when somebody scrolls there. On paper all of them are needed.
  const loading = findAll<HTMLImageElement>(document, "img[loading]").filter(image => !image.closest(`span[lang]:not([lang="${document.documentElement.lang}"])`)).map(image => {
    const paper = make("img") as HTMLImageElement;
    paper.src = image.src;
    image.loading = "eager";
    return paper.decode().catch(() => {});
  });
  void Promise.race([Promise.all(loading), new Promise(done => setTimeout(done, 15_000))]).then(() => { printButton.disabled = false; print(); });
});

for (const part of findAll(document, "[data-part]")) partSetups[part.dataset.part!]?.(part);
tellApp({ ready: true });
