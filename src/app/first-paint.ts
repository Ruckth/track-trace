import { savedLanguage } from "../lib/language";
import { applyLook } from "./look";
import { startCopy } from "./start-copy";
import { isCustomerPath } from "./workspace-plan";

/**
 * The pending screen as the page draws it before any script or stylesheet has
 * arrived (scripts/first-paint.ts). It looks like PendingScreen, which React
 * puts in its place.
 */
export function firstPaint() {
  const language = savedLanguage();
  document.documentElement.lang = language;
  applyLook(isCustomerPath(window.location.pathname));
  document.getElementById("root")!.innerHTML = `<main id="first-paint"><svg aria-hidden="true" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg><span>${startCopy[language].checkingSession}</span></main>`;
}
