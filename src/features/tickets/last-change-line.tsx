import { Undo2 } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { statusMeta } from "@/components/ticket-status";
import { Button } from "@/components/ui/button";
import { focusIsFree } from "@/lib/focus";
import { localizeError, useI18n } from "@/lib/i18n";
import { useStaffCopy } from "@/lib/staff-copy";
import type { Ticket } from "@/lib/types";
import { formatTicketNumber } from "../../../shared/ticket-numbers";
import { forgetChange, lastChange, onLastChange, rememberChange } from "./last-change";
import { currentNotices, showNewest, statusToastId, UNDO_MS } from "./operation-notices";

/**
 * Undo for what this person just did to the Ticket, for as long as it is still the latest change. It ends the
 * line of facts, where the new status or assignee already shows, so nothing below moves. Withdrawn questions
 * leave no trace there, so they are named.
 */
export function LastChange({ ticket, returnFocus }: { ticket: Ticket; returnFocus: () => HTMLElement | null }) {
  const { t } = useI18n();
  const copy = useStaffCopy();
  const change = useSyncExternalStore(onLastChange, () => lastChange(ticket._id));
  const [busy, setBusy] = useState(false);
  if (!change || change.version !== ticket.version) return null;
  const text = change.kind === "status" ? copy.changedTo(t(statusMeta(ticket.status).labelKey)) : copy.changed[change.kind];
  return <span className="inline-flex min-w-0 items-center gap-x-1">
    <span role="status" className={change.kind === "withdrawn" ? "min-w-0 text-control text-muted-foreground" : "sr-only"}>{text}</span>
    <Button type="button" size="sm" variant="text" hint={text} busy={busy} onClick={async () => {
      if (busy) return;
      const from = document.activeElement;
      setBusy(true);
      toast.dismiss(statusToastId({ ticketId: ticket._id, version: change.version }));
      await change.undo();
      setBusy(false);
      if (focusIsFree(from)) returnFocus()?.focus({ preventScroll: true });
    }}><Undo2 aria-hidden />{t("undo")}</Button>
  </span>;
}

/** Runs a change that has its own Undo, then offers that Undo in a toast and beside the Ticket's status. */
export function useUndoableChange(ticket: Pick<Ticket, "_id" | "ticketNumber" | "projectKey">) {
  const { t } = useI18n();
  const copy = useStaffCopy();
  return async function change<Done extends { version: number }>(kind: "assignment" | "customer" | "withdrawn", write: () => Promise<Done | null>, undo: (done: Done) => Promise<unknown>,
    /** Its own words for an Undo that was refused, and what to do instead. */
    refused?: (error: unknown) => { text: string; action?: { label: string; onClick: () => void } } | undefined) {
    const live = currentNotices();
    const done = await write();
    if (!done || !live()) return;
    const reference = formatTicketNumber(ticket.ticketNumber, ticket.projectKey);
    const takeBack = async () => {
      forgetChange(ticket._id, done.version);
      try { await undo(done); }
      catch (error) {
        const { text, action } = refused?.(error) ?? { text: localizeError(error, t) };
        if (live()) toast.error(`${reference} · ${text}`, action && { action, duration: UNDO_MS });
      }
    };
    rememberChange(ticket._id, { kind, version: done.version, undo: takeBack });
    showNewest(toast, reference, copy.changed[kind], {
      id: statusToastId({ ticketId: ticket._id, version: done.version }), duration: UNDO_MS,
      action: { label: t("undo"), onClick: () => void takeBack() },
    });
  };
}
