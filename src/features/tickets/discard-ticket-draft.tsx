import { useState, useSyncExternalStore } from "react";
import { useI18n } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { AlertDialog } from "@/components/ui/alert-dialog";

import type { DisposableTicketDraft } from "./draft";

export function DiscardTicketDraft({ busy, owner, onDiscard, startCurrent = false, quiet = false }: {
  busy: boolean; owner: DisposableTicketDraft; onDiscard: () => void; startCurrent?: boolean;
  /** Small and grey at the end of its line, inside the form. */
  quiet?: boolean;
}) {
  const { t, language } = useI18n();
  const draft = useSyncExternalStore(owner.subscribe, owner.getSnapshot);
  const [gone, text, files, notes] = language === "th" ? ["สิ่งที่จะถูกลบ", "ข้อความ", "ไฟล์", "หมายเหตุ"] : ["Will be deleted", "text", "files", "notes"];
  const lost = [(draft.title || draft.description || draft.routingClassification) && text,
    draft.items.length > 0 && `${files} (${draft.items.length})`, draft.annotations.length > 0 && `${notes} (${draft.annotations.length})`].filter(Boolean);
  const action = startCurrent
    ? t("startTicketInProject")
    : t("discardDraft");
  const [confirming, setConfirming] = useState(false);
  return <>
    <Button type="button" variant="ghost" size={quiet ? "sm" : undefined} className={quiet ? "ms-auto text-muted-foreground" : undefined} disabled={busy} onClick={() => setConfirming(true)}>
      {action}
    </Button>
    <AlertDialog open={confirming} onOpenChange={setConfirming} title={startCurrent ? action : t("discardDraft")}
      description={`${gone}: ${lost.join(", ")}`}
      confirmLabel={startCurrent ? action : t("discardDraft")} onConfirm={onDiscard} />
  </>;
}
