import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Surface } from "@/components/ui/surface";
import { useExplorerCopy } from "@/lib/explorer-copy";
import { localizeError, useI18n } from "@/lib/i18n";
import { useStaffCopy } from "@/lib/staff-copy";
import type { Ticket } from "@/lib/types";
import { parseUrgencyDraft, urgencyBand } from "@/lib/urgency-score";
import { errorCode } from "../../../shared/errors";
import type { useTicketOperations } from "./use-ticket-operations";

/** Staff urgency: live band preview; Save only for a valid change, including clearing a stored score. */
export function TicketUrgencyEdit({ item, operations, onClose }: {
  item: Ticket;
  operations: ReturnType<typeof useTicketOperations>;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const c = useExplorerCopy();
  const s = useStaffCopy();
  const id = useId();
  const [value, setValue] = useState(item.urgencyScore?.toString() ?? "");
  const [version, setVersion] = useState(item.version);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const draft = parseUrgencyDraft(value);
  const changed = draft.valid && draft.score !== item.urgencyScore;

  async function save() {
    if (busy || !changed || !draft.valid) return;
    setBusy(true);
    setError("");
    let saved = false;
    try {
      await operations.urgency({ _id: item._id, version, ticketNumber: item.ticketNumber, projectKey: item.projectKey }, draft.score);
      saved = true;
    } catch (err) {
      setError(localizeError(err, t));
      setConflict(errorCode(err) === "VERSION_CONFLICT");
    }
    setBusy(false);
    if (saved) onClose();
  }

  return <Surface as="form" className="space-y-3" onSubmit={event => { event.preventDefault(); void save(); }}
    onKeyDown={event => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      if (!busy) onClose();
    }}>
    <Field label={t("urgencyScore")} hint={`${t("urgencyScoreHint")} ${s.urgencyRule}`}
      error={draft.valid ? error && <span role="alert">{error}</span> : s.urgencyInvalid}>
      <Input autoFocus inputMode="numeric" type="number" min={1} max={100} step={1} value={value}
        aria-invalid={!draft.valid || undefined} aria-describedby={`${id}-band`} onChange={event => { setValue(event.target.value); setError(""); }} />
      <p id={`${id}-band`} aria-live="polite" className="text-control font-medium">
        {s.urgencyBand(draft.valid ? c.bands[urgencyBand(draft.score)] : "—")}
      </p>
    </Field>
    {conflict && <div className="space-y-2 text-sm">
      <p>{t("detailRetryHint")}</p>
      <p>{t("detailCurrent")}: {item.urgencyScore ?? t("urgencyUnscored")}</p>
      <Button type="button" variant="outline" disabled={version === item.version} onClick={() => {
        setValue(item.urgencyScore?.toString() ?? ""); setVersion(item.version); setConflict(false); setError("");
      }}>{t("detailUseLatest")}</Button>
    </div>}
    <div className="flex flex-wrap justify-end gap-2">
      <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>{t("cancel")}</Button>
      <Button disabled={busy || conflict || !changed}>{t("saveUrgency")}</Button>
    </div>
  </Surface>;
}
