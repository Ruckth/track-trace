export type Language = "th" | "en";

/** 7:05 PM in English, 07:05 in Thai. */
export const clockOptions = (language: Language): Intl.DateTimeFormatOptions => ({ hour: language === "th" ? "2-digit" : "numeric", minute: "2-digit" });

const STORAGE_KEY = "ease-pos-tracking-language";

export function resolveLanguage(stored: string | null, preferred: readonly string[] = []): Language {
  if (stored === "en" || stored === "th") return stored;
  for (const locale of preferred) {
    const language = locale.split("-")[0].toLowerCase();
    if (language === "en" || language === "th") return language;
  }
  return "th";
}

export function savedLanguage(): Language {
  try { return resolveLanguage(window.localStorage.getItem(STORAGE_KEY), navigator.languages); }
  catch { return resolveLanguage(null, navigator.languages); }
}

export function saveLanguage(language: Language) {
  try { window.localStorage.setItem(STORAGE_KEY, language); } catch { /* Storage can be disabled for this tab. */ }
}
