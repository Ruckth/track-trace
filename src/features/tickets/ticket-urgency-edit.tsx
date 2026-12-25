import { useId, useImperativeHandle, useRef, useState, type Ref } from "react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Section } from "@/components/ui/section";
import { useExplorerCopy } from "@/lib/explorer-copy";
import { localizeError, useI18n } from "@/lib/i18n";
import { useStaffCopy } from "@/lib/staff-copy";
import type { Ticket } from "@/lib/types";
import { parseUrgencyDraft, urgencyBand } from "@/lib/urgency-score";
import { errorCode } from "../../../shared/errors";
import { useTicketEditGuard } from "./use-ticket-edit-guard";
import type { useTicketOperations } from "./use-ticket-operations";

/** Asks about an unsaved score before the page puts the form away. */
export type UrgencyEditHandle = { canLeave: () => Promise<boolean> };

/** Staff urgency: live band preview; Save only for a valid change, including clearing a stored score. */
export function TicketUrgencyEdit({ ref, item, operations, onClose }: {
  ref?: Ref<UrgencyEditHandle>;
  item: Ticket;
  operations: ReturnType<typeof useTicketOperations>;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const c = useExplorerCopy();
  const s = useStaffCopy();
  const id = useId();
  const [value, setValue] = useState(item.urgencyScore?.toString() ?? "");
  const [base, setBase] = useState(item.urgencyScore);
  const [version, setVersion] = useState(item.version);
  const working = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const draft = parseUrgencyDraft(value);
  const changed = draft.valid && draft.score !== item.urgencyScore;
  // Only another score is a conflict. A new status or note moves the version too, and takes nothing from this one.
  const moved = item.urgencyScore !== base;
  const blocked = conflict && (moved || item.version === version);
  const { canLeave, prompt } = useTicketEditGuard(value !== (base?.toString() ?? ""), working);
  useImperativeHandle(ref, () => ({ canLeave }));

  async function cancel() {
    if (await canLeave()) onClose();
  }

  async function save() {
    if (working.current || blocked || !changed || !draft.valid) return;
    working.current = true;
    setBusy(true);
    setError("");
    let saved = false;
    const seen = moved ? version : item.version;
    setVersion(seen);
    try {
      await operations.urgency({ _id: item._id, version: seen, ticketNumber: item.ticketNumber, projectKey: item.projectKey }, draft.score);
      saved = true;
    } catch (err) {
      setError(localizeError(err, t));
      setConflict(errorCode(err) === "VERSION_CONFLICT");
    }
    working.current = false;
    setBusy(false);
    if (saved) onClose();
  }

  function review(useLatest: boolean) {
    if (useLatest) setValue(item.urgencyScore?.toString() ?? "");
    setBase(item.urgencyScore);
    setVersion(item.version);
    setConflict(false);
    setError("");
  }

  return <><Section as="form" className="space-y-3" onSubmit={event => { event.preventDefault(); void save(); }}
    onKeyDown={event => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      void cancel();
    }}>
    <Field label={t("urgencyScore")} hint={draft.valid ? `${t("urgencyScoreHint")} ${s.urgencyRule}` : undefined}
      error={draft.valid ? error && <span role="alert">{error}</span> : s.urgencyInvalid}>
      <Input autoFocus inputMode="numeric" type="number" min={1} max={100} step={1} value={value}
        aria-invalid={!draft.valid || undefined} aria-describedby={`${id}-band`} onChange={event => { setValue(event.target.value); setError(""); }} />
      <p id={`${id}-band`} aria-live="polite" className="text-control font-medium">
        {draft.valid ? s.urgencyBand(c.bands[urgencyBand(draft.score)]) : null}
      </p>
    </Field>
    {blocked && <div className="space-y-2 text-sm">
      <p>{t("detailRetryHint")}</p>
      <p>{t("detailCurrent")}: {item.urgencyScore ?? t("urgencyUnscored")}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={version === item.version} onClick={() => review(true)}>{t("detailUseLatest")}</Button>
        <Button type="button" variant="outline" disabled={version === item.version} onClick={() => review(false)}>{s.keepScore}</Button>
      </div>
    </div>}
    <div className="flex flex-wrap justify-end gap-2">
      <Button type="button" variant="ghost" disabled={busy} onClick={cancel}>{t("cancel")}</Button>
      <Button disabled={busy || blocked || !changed}>{t("saveUrgency")}</Button>
    </div>
  </Section>{prompt}</>;
}
