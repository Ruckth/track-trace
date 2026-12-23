import type { customerCopy } from "./customer-copy";
import type { Language } from "./language";
import type { TranslationKey } from "./shared-copy";

/** Where the page names the text file of each language (scripts/text-files.ts). */
export const TEXT_FILES_ID = "text-files";
/** The shared text in one language. */
export type LanguageText = { translations: Record<TranslationKey, string>; customerCopy: (typeof customerCopy)[Language] };

const address = (language: Language) =>
  (JSON.parse(document.getElementById(TEXT_FILES_ID)!.textContent!) as Record<Language, string>)[language];

export async function fetchText(language: Language) {
  const ask = async () => {
    const response = await fetch(address(language));
    if (!response.ok) throw new Error(`TEXT_${response.status}`);
    return await response.json() as LanguageText;
  };
  // One slip on a weak line should not cost the reader the whole page.
  return ask().catch(ask);
}

/** Runs from the page itself, so the text travels beside the first script. */
export function preloadText(language: Language) {
  document.head.append(Object.assign(document.createElement("link"), { rel: "preload", as: "fetch", crossOrigin: "", href: address(language) }));
}
