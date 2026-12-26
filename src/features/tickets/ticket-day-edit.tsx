import { useImperativeHandle, useRef, useState, type Ref } from "react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Section } from "@/components/ui/section";
import { localizeError, useI18n } from "@/lib/i18n";
import { useStaffCopy } from "@/lib/staff-copy";
import type { Ticket } from "@/lib/types";
import { useMinute } from "@/lib/use-minute";
import { addDays, bangkokDay, dayName, isoDay, laterFriday, plannable, PLANNED_DAYS_AHEAD, PLANNED_REASON_LENGTH, readIsoDay } from "../../../shared/planned-day";
import { useTicketEditGuard } from "./use-ticket-edit-guard";
import type { useTicketOperations } from "./use-ticket-operations";

/** Asks about an unsaved day or reason before the page puts the form away. */
export type DayEditHandle = { canLeave: () => Promise<boolean> };

/** The day a Ticket will be ready. A first day is one tap; moving it leaves room to say why. */
export function TicketDayEdit({ ref, item, operations, onClose }: {
  ref?: Ref<DayEditHandle>;
  item: Ticket;
  operations: ReturnType<typeof useTicketOperations>;
  onClose: () => void;
}) {
  const { t, language } = useI18n();
  const copy = useStaffCopy();
  const now = useMinute();
  const today = bangkokDay(now);
  const current = item.plannedFor;
  const [base, setBase] = useState(current);
  const [value, setValue] = useState("");
  const [why, setWhy] = useState("");
  const working = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const picked = readIsoDay(value);
  const moves = current !== undefined;
  const allowed = picked !== undefined && plannable(picked, now);
  const changed = allowed && picked !== current;
  const { canLeave, prompt } = useTicketEditGuard(value !== "" || why !== "", working);
  useImperativeHandle(ref, () => ({ canLeave }));

  async function cancel() {
    if (await canLeave()) onClose();
  }

  async function save(day: number | undefined) {
    if (working.current) return;
    // Somebody else chose a day meanwhile: show it, and let the next tap decide.
    if (current !== base) {
      setBase(current);
      setError(copy.dayMoved(current === undefined ? undefined : dayName(current, language)));
      return;
    }
    working.current = true;
    setBusy(true);
    setError("");
    // Only a day that moves has something to explain.
    const reason = moves && day !== undefined ? why.trim() : "";
    let saved = false;
    try {
      await operations.planned(item, day, reason);
      saved = true;
    } catch (err) { setError(localizeError(err, t)); }
    working.current = false;
    setBusy(false);
    if (saved) onClose();
  }

  const friday = laterFriday(today);
  const quick = [
    { label: copy.tomorrow, day: addDays(today, 1) },
    ...(friday === undefined ? [] : [{ label: copy.thisFriday, day: friday }]),
    { label: copy.nextWeek, day: addDays(today, 7) },
  ];

  return <><Section as="form" className="space-y-2.5" aria-label={copy.readyDay} onSubmit={event => { event.preventDefault(); if (changed) void save(picked); }}
    onKeyDown={event => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      void cancel();
    }}>
    <div role="group" aria-label={copy.readyDay} className="flex flex-wrap gap-1.5">
      {quick.map(({ label, day }, index) => <Button key={label} type="button" size="sm" autoFocus={index === 0} disabled={busy}
        variant={picked === day ? "default" : "outline"} aria-pressed={moves ? picked === day : undefined}
        onClick={() => { setError(""); if (moves) setValue(isoDay(day)); else void save(day); }}>
        {label}<span className="font-normal opacity-80">{dayName(day, language)}</span>
      </Button>)}
    </div>
    <Field label={copy.pickDay} className="max-w-48" error={picked !== undefined && !allowed ? t("invalidPlannedDay") : undefined}>
      <Input type="date" min={isoDay(today)} max={isoDay(addDays(today, PLANNED_DAYS_AHEAD))} value={value}
        onChange={event => { setValue(event.target.value); setError(""); }} />
    </Field>
    {moves && changed && <Field label={copy.why} hint={copy.whyHint}>
      <Input value={why} maxLength={PLANNED_REASON_LENGTH} onChange={event => setWhy(event.target.value)} />
    </Field>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <div className="flex flex-wrap items-center justify-end gap-2">
      {moves && <Button type="button" variant="text" className="me-auto" disabled={busy} onClick={() => void save(undefined)}>{copy.removeDay}</Button>}
      <Button type="button" variant="ghost" disabled={busy} onClick={cancel}>{t("cancel")}</Button>
      {(moves || value !== "") && <Button disabled={busy || !changed}>{changed ? copy.setDayTo(dayName(picked!, language)) : t("save")}</Button>}
    </div>
  </Section>{prompt}</>;
}
