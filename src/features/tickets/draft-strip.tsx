import { PenLine } from "lucide-react";
import { useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import type { ProjectSummary } from "@/lib/types";
import { topicOf } from "./composer-validation";
import { DiscardTicketDraft } from "./discard-ticket-draft";
import type { DisposableTicketDraft } from "./draft";
import { SendingNote } from "./stalled-note";

/** Names the unsent draft beside the list and continues it. A draft that closed while sending says so. */
export function DraftStrip({ id, owner, project, foreign, busy, onContinue, onDiscard, onStartCurrent }: {
  /** Names the text, for the button in the header that opens the same draft. */
  id: string;
  owner: DisposableTicketDraft; project: ProjectSummary; foreign: boolean; busy: boolean;
  onContinue: () => void; onDiscard: () => void; onStartCurrent: () => void;
}) {
  const { t, language } = useI18n();
  const title = useSyncExternalStore(owner.subscribe, () => topicOf(owner.getSnapshot(), language));
  const stage = useSyncExternalStore(owner.subscribe, () => owner.getSnapshot().stage);
  const stalled = useSyncExternalStore(owner.subscribe, owner.isStalled);
  return <div role="status" className="mb-3 flex flex-wrap items-center gap-x-2 gap-y-1 border-y py-1 text-sm">
    <PenLine aria-hidden="true" className="size-4 shrink-0 text-primary" />
    <p id={id} className="min-w-0 flex-1 basis-56 py-1">
      <span className="font-semibold text-foreground">{t("customerQueueDraftLabel")}: </span>
      <span className="break-words text-foreground [overflow-wrap:anywhere]">{title || t("composerUntitled")}</span>
      <span className="block text-xs text-muted-foreground">
        {busy ? <SendingNote stage={stage} stalled={stalled}>{t("threadSending")}</SendingNote> : foreign ? t("customerQueueDraftProject", { project: project.name }) : t("draftSessionHint")}
      </span>
    </p>
    <div className="ml-auto flex flex-wrap justify-end gap-x-1">
      <Button type="button" variant="outline" aria-describedby={id} onClick={onContinue}>{t("draftContinue")}</Button>
      {foreign && <DiscardTicketDraft busy={busy} owner={owner} startCurrent onDiscard={onStartCurrent} />}
      <DiscardTicketDraft busy={busy} owner={owner} onDiscard={onDiscard} />
    </div>
  </div>;
}
