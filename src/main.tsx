import { StrictMode, useEffect, useState, type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import { BackendProvider } from "./app/convex-provider";
import { preloadFiles } from "./app/first-files";
import { PendingScreen } from "./app/pending-screen";
import { startCopy } from "./app/start-copy";
import { isCustomerPath, isPhone, preloadPlan } from "./app/workspace-plan";
import { savedLanguage, type Language } from "./lib/language";
import { fetchText } from "./lib/text-files";
import "./index.css";

// The first script is only React and the session. It runs while the app code is
// still downloading, so the session check and the workspace files don't wait for it.
// Keep imports here few: tests/first_load_budget.test.ts guards its size.
const { pathname, search } = window.location;
const plan = preloadPlan(pathname, search, isPhone());
if (plan?.when === "now") preloadFiles(plan);
const language = savedLanguage();
const app = Promise.all([import("./app/app"), fetchText(language)]).then(([module, text]) => {
  module.addText(language, text);
  return module.default;
});

const copy = startCopy[language];
document.documentElement.lang = language;
document.documentElement.classList.toggle("dark", !isCustomerPath(pathname));

/** The app reports its own errors. This one is for files that never arrive, for example during a deployment. */
function StartFailure() {
  return <main className="aurora-canvas grid min-h-screen place-items-center p-6">
    <div className="max-w-md space-y-3 rounded-2xl border border-border bg-card p-6 text-center">
      <h1 className="text-xl font-semibold">{copy.appError}</h1>
      <p role="alert" className="text-sm text-muted-foreground">{copy.appErrorDescription}</p>
      <button type="button" className="min-h-control rounded-lg bg-primary px-4 text-sm font-semibold text-primary-foreground" onClick={() => window.location.reload()}>{copy.reload}</button>
    </div>
  </main>;
}

/** Plain state rather than Suspense, which would hold the app back for up to 300 ms after the pending screen. */
function Start() {
  const [App, setApp] = useState<ComponentType<{ language: Language }>>();
  const [failed, setFailed] = useState(false);
  useEffect(() => { app.then(loaded => setApp(() => loaded), () => setFailed(true)); }, []);
  if (failed) return <StartFailure />;
  return App ? <App language={language} /> : <PendingScreen label={copy.checkingSession} />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BackendProvider><Start /></BackendProvider>
  </StrictMode>,
);
