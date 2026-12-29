import { useState } from "react";
import { toast } from "sonner";
import type { Id } from "@convex/_generated/dataModel";
import { currentNotices, showNewest, statusToastId, UNDO_MS } from "@/features/tickets/operation-notices";
import { localizeError, useCopy, useI18n } from "@/lib/i18n";
import type { Ticket } from "@/lib/types";
import { errorCode } from "../../../shared/errors";
import { formatTicketNumber } from "../../../shared/ticket-numbers";
import { useQuoteActions } from "./adapters/quotes";
import { quoteStaffCopy } from "./staff-copy";

type Done = { eventId: Id<"ticketEvents"> | null; version: number };

/** One step on a Request: says it is done with an Undo, or says why it was not. */
export function useQuoteStep(ticket: Pick<Ticket, "_id" | "ticketNumber" | "projectKey">) {
  const { t } = useI18n();
  const copy = useCopy(quoteStaffCopy);
  const { undo } = useQuoteActions();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const words = (failure: unknown) => copy.undone[errorCode(failure) ?? ""] ?? localizeError(failure, t);
  const reference = formatTicketNumber(ticket.ticketNumber, ticket.projectKey);
  /** Offers Undo for the step just written, while this Project's notices are still on screen. */
  function offer(text: string, { eventId, version }: Done, live: () => boolean) {
    if (!eventId || !live()) return;
    showNewest(toast, reference, text, {
      id: statusToastId({ ticketId: ticket._id, version }), duration: UNDO_MS,
      action: { label: t("undo"), onClick: () => void undo({ eventId, expectedVersion: version }).catch(failure => { if (live()) toast.error(`${reference} · ${words(failure)}`); }) },
    });
  }
  async function step(text: string, write: () => Promise<Done>) {
    if (busy) return false;
    const live = currentNotices();
    setBusy(true);
    setError("");
    const worked = await write().then(
      done => { offer(text, done, live); return true; },
      failure => { setError(words(failure)); return false; });
    setBusy(false);
    return worked;
  }
  return { step, busy, error };
}
