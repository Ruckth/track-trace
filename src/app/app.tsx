import { Surface } from "@/components/ui/surface";
import { Button } from "@/components/ui/button";
import { ErrorBoundary } from "@/components/error-boundary";
import { HintHost } from "@/components/ui/hint";
import { toast } from "sonner";
import { AudienceProvider, LanguageProvider, useI18n } from "@/lib/i18n";
import type { Language } from "@/lib/language";
import { AppRouter } from "./router";
import { preloadWorkspace } from "./workspace-preload";

const convexUrl = import.meta.env.VITE_CONVEX_URL;

function UnavailableWorkspace() {
  const { t } = useI18n();
  return <main className="aurora-canvas flex min-h-screen items-center justify-center p-6">
    <Surface level="panel" className="max-w-md space-y-3">
      <h1 className="text-xl font-semibold">{t("serviceUnavailable")}</h1>
      <p>{t("serviceUnavailableHint")}</p>
      <Button onClick={() => window.location.reload()}>{t("reload")}</Button>
      {import.meta.env.DEV && <p className="text-sm text-muted-foreground"><code>VITE_CONVEX_URL</code></p>}
    </Surface>
  </main>;
}

if (convexUrl) preloadWorkspace(window.location);

export { addText } from "@/lib/i18n";

const reportSwitchFailure = (message: string) => void toast.error(message);

export default function App({ language }: { language: Language }) {
  return <LanguageProvider initial={language} onSwitchFailed={reportSwitchFailure}>
    {convexUrl ? <ErrorBoundary><AppRouter /></ErrorBoundary> : (
      // No router runs here, so the address alone says who is reading.
      <AudienceProvider audience={window.location.pathname.startsWith("/customer") ? "customer" : "staff"}>
        <UnavailableWorkspace />
      </AudienceProvider>
    )}
    <HintHost />
  </LanguageProvider>;
}
