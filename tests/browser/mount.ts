import type { ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { customerCopy } from "../../src/lib/customer-copy.ts?both";
import { addText } from "../../src/lib/i18n";
import { translations } from "../../src/lib/shared-copy.ts?both";

/** Shows a test page with the text of both languages. The app fetches one; a test reads its page as soon as it has loaded. */
export function mount(page: ReactNode) {
  for (const language of ["en", "th"] as const) addText(language, { translations: translations[language], customerCopy: customerCopy[language] });
  createRoot(document.getElementById("root")!).render(page);
}
