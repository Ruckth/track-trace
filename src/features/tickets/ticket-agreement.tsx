import { useState } from "react";
import { toast } from "sonner";
import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { localizeError, useCopy, useI18n } from "@/lib/i18n";
import { ticketHistoryCopy } from "@/lib/ticket-history-copy";
import type { AgreedPoint } from "../../../shared/agreement";
import { bangkokDay, shortDay } from "../../../shared/planned-day";
import { useAgreementMoves, useAgreements } from "./adapters/agreements";
import { agreementCopy } from "./agreement-copy";
import { currentNotices, UNDO_MS } from "./operation-notices";

/** The points of one agreement as a plain list. A date or an amount in one is only the customer's wish. */
export function AgreedPoints({ points }: { points: AgreedPoint[] }) {
  const copy = useCopy(agreementCopy);
  return <ul className="list-disc ps-5 [overflow-wrap:anywhere]">
    {points.map((point, index) => <li key={index}>{point.text}{point.wish && <> <Chip tone="amber">{copy.wish}</Chip></>}</li>)}
  </ul>;
}

/** What counts for the issue now, with who confirmed it. Staff can take it back. */
export function TicketAgreement({ ticketId, reference, staff, canChange, returnFocus }: {
  ticketId: Id<"tickets">; reference: string; staff: boolean; canChange: boolean; returnFocus: () => HTMLElement | null;
}) {
  const { t, language } = useI18n();
  const copy = useCopy(agreementCopy);
  const agreements = useAgreements(ticketId, true);
  const moves = useAgreementMoves();
  const [busy, setBusy] = useState(false);
  const current = agreements?.rows.find(row => row._id === agreements.current);
  if (!current) return null;
  const title = staff ? copy.staffTitle : copy.title;

  function takeBack(agreementId: Id<"ticketAgreements">) {
    if (busy) return;
    setBusy(true);
    const live = currentNotices();
    const failed = (error: unknown) => { if (live()) toast.error(`${reference} · ${localizeError(error, t)}`); };
    void moves.takeBack(agreementId).then(done => {
      if (!done || !live()) return;
      toast.success(`${reference} · ${copy.takenBack}`, {
        id: `agreement-${agreementId}`, duration: UNDO_MS,
        action: { label: t("undo"), onClick: () => void moves.putBack(agreementId).catch(failed) },
      });
      // The button went with the list, so the keyboard waits at the title.
      returnFocus()?.focus({ preventScroll: true });
    }, failed).finally(() => setBusy(false));
  }

  return <section aria-label={title} data-agreement className="space-y-0.5 text-control">
    <div className="flex flex-wrap items-center justify-between gap-x-2">
      <h3 className="min-w-0 text-xs text-muted-foreground"><span className="font-medium text-foreground">{title}</span>
        {" · "}{copy.confirmed([current.by, current.lineTeam && ticketHistoryCopy[language].team].filter(Boolean).join(" · "), shortDay(bangkokDay(current.at), language))}</h3>
      {staff && canChange && <Button type="button" size="sm" variant="text" busy={busy} onClick={() => takeBack(current._id)}>{copy.takeBack}</Button>}
    </div>
    <AgreedPoints points={current.points} />
  </section>;
}
