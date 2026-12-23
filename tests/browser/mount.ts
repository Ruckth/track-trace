import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { addText } from "../../src/lib/i18n";
import { fetchText } from "../../src/lib/text-files";

/** Shows a test page once the shared text is in. src/main.tsx does the same for the app, in one language. */
export async function mount(page: ReactNode) {
  for (const language of ["en", "th"] as const) addText(language, await fetchText(language));
  createRoot(document.getElementById("root")!).render(page);
}
