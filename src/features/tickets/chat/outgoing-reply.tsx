import { useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { ProgressBar } from "@/components/ui/progress";
import { useI18n } from "@/lib/i18n";
import { useOffline } from "../adapters/connection";
import type { DisposableTicketDraft } from "../draft";
import { useChatCopy } from "./chat-copy";

/** Under a message whose photos are on their way: how far they are, and Cancel until the message itself is being saved. */
export function OutgoingReply({ upload, onCancel }: { upload: DisposableTicketDraft; onCancel?: () => void }) {
  const { t } = useI18n();
  const copy = useChatCopy();
  const { items, stage, progress } = useSyncExternalStore(upload.subscribe, upload.getSnapshot);
  const offline = useOffline();
  const videos = items.filter(item => item.isVideo).length;
  const words = offline ? copy.waitingForConnection : copy.sendingFiles(items.length - videos, videos);
  return <div data-slot="outgoing-reply" className="flex w-[15.5rem] max-w-full flex-col items-end pt-1.5 text-xs text-muted-foreground">
    <ProgressBar value={stage === "saving" ? 100 : progress ?? 0} aria-label={words} className="h-1" />
    <span className="flex min-h-control items-center gap-1">
      <span>{words}</span>
      {stage !== "saving" && onCancel && <Button type="button" size="sm" variant="ghost" className="px-2" onClick={onCancel}>{t("cancel")}</Button>}
    </span>
  </div>;
}
