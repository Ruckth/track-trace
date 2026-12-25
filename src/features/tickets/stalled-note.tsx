import type { ReactNode } from "react";
import { useI18n } from "@/lib/i18n";
import { useOffline } from "./adapters/connection";
import type { SubmitStage } from "./draft";

/** What happens to something that is being sent: `children` as long as it goes well, or why it takes so long. */
export function SendingNote({ stage, stalled, children }: { stage: SubmitStage | null; stalled: boolean | undefined; children: ReactNode }) {
  const { t } = useI18n();
  // Nothing is sent any more, however long the cancelling takes.
  if (stage === "canceling") return t("uploadCanceling");
  return stalled ? <StalledNote uploading={stage === "upload"} /> : children;
}

/** Text goes out by itself once the connection is back. Files may not go on after a break, so that is said. */
function StalledNote({ uploading }: { uploading: boolean }) {
  const { t } = useI18n();
  return t(!useOffline() ? "sendSlow" : uploading ? "uploadOffline" : "sendOffline");
}
