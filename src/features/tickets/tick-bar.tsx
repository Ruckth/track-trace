import { useState } from "react";
import { toast } from "sonner";
import type { Id } from "@convex/_generated/dataModel";
import { statuses } from "@/components/ticket-status";
import { MAX_TICKED } from "@/components/ticket-tick";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { localizeError, useCopy, useI18n } from "@/lib/i18n";
import type { TicketStatus } from "@/lib/types";
import type { TicketSummary } from "../../../shared/ticket-contracts";
import type { Closing } from "../../../shared/ticket-closing";
import { useStaffCopy } from "@/lib/staff-copy";
import { useStepCopy } from "@/lib/step-copy";
import type { useConfirm } from "@/components/ui/confirm";
import { useTicketTags } from "./adapter";
import { useReadLineChat } from "./adapters/closing";
import { currentNotices } from "./operation-notices";
import { useManyAdapter, useStaffNames } from "./adapters/staff";
import type { useCloseSheet } from "./use-close-sheet";
import { tickCopy } from "./tick-copy";

type ManyChange = { assignee: string | null } | { status: TicketStatus } | { addTag: Id<"ticketTags"> };

/**
 * What can be set on all ticked Tickets together. Choosing is the whole action; Undo is offered after it.
 * Resolving asks once what the customers are told, as for one.
 */
export function TickBar({ items: ticked, lineEnabled, hasVersions, closeSheet, ask, prepare, onClear }: {
  items: TicketSummary[];
  lineEnabled: boolean;
  /** The Project names versions, so a resolve asks which one, also when nobody outside reads it. */
  hasVersions: boolean;
  closeSheet: ReturnType<typeof useCloseSheet>;
  ask: ReturnType<typeof useConfirm>["ask"];
  /** Sends a reply that has to go first and returns the Ticket as that left it. */
  prepare: (item: TicketSummary, closing: boolean) => Promise<TicketSummary>;
  onClear: () => void;
}) {
  const copy = useCopy(tickCopy), staffCopy = useStaffCopy(), stepCopy = useStepCopy(), { t } = useI18n();
  const people = useStaffNames(), tags = useTicketTags();
  const many = useManyAdapter(), readLineChat = useReadLineChat();
  const [busy, setBusy] = useState(false);
  const count = ticked.length;

  async function apply(change: ManyChange) {
    const resolving = "status" in change && change.status === "done";
    const live = currentNotices();
    const items: TicketSummary[] = [];
    for (const item of ticked) items.push(await prepare(item, resolving));
    let closing: Closing | undefined, fixedIn: string | undefined, draftKey: string | undefined;
    const closed = resolving ? items.filter(item => item.status !== "done") : [];
    if (closed.length) {
      const left = closed.reduce((total, item) => total + (item.steps ? item.steps.total - item.steps.done : 0), 0);
      const unanswered = closed.reduce((total, item) => total + (item.openAsks?.reduce((sum, asked) => sum + asked.questionCount, 0) ?? 0), 0);
      const reference = copy.tickets(closed.length);
      let seenOutside = closed.some(item => item.hasCustomerOwner === true);
      for (const item of closed) {
        if (seenOutside) break;
        seenOutside = item.lineLinked === true && lineEnabled && Boolean(await readLineChat(item._id).catch(() => true));
      }
      if (!live()) return;
      if (seenOutside || hasVersions) {
        draftKey = closed.map(item => item._id).sort().join();
        const answer = await closeSheet.ask({ ticketId: closed[0]._id, reference, unanswered, left, hasCustomer: seenOutside, versionOnly: !seenOutside, many: draftKey });
        if (!answer) return;
        ({ closing, fixedIn } = answer);
      } else if ((left > 0 || unanswered > 0) && !await ask({
        title: unanswered ? staffCopy.unansweredTitle(unanswered) : stepCopy.leftTitle(left),
        description: unanswered ? [staffCopy.unansweredBody(reference), left > 0 && stepCopy.leftTitle(left)].filter(Boolean).join(" ") : stepCopy.leftHint(reference),
        confirmLabel: stepCopy.leftConfirm, confirmVariant: "default" })) return;
    }
    if (!live()) return;
    const { undo } = await many.change({ ids: items.map(item => item._id), ...change, ...(closing ? { closing } : {}), ...(fixedIn ? { fixedIn } : {}) });
    if (draftKey) closeSheet.resolved(draftKey);
    onClear();
    if (!live()) return;
    if (!undo.length) toast.info(copy.unchanged);
    else toast.success(copy.changed(undo.length), { duration: 10_000, action: { label: copy.undo, onClick: () => {
      void many.undo({ undo }).then(() => { toast.success(copy.undone); }, error => { toast.error(localizeError(error, t)); });
    } } });
  }
  const choose = (value: string, change: ManyChange) => {
    if (!value) return;
    setBusy(true);
    void apply(change).catch(error => toast.error(localizeError(error, t))).finally(() => setBusy(false));
  };
  return <div role="group" aria-label={copy.together} className="sticky bottom-0 z-20 flex flex-wrap items-center gap-2 border-t bg-background py-2 max-sm:pb-[max(0.5rem,env(safe-area-inset-bottom))]">
    <p role="status" className="text-control font-semibold tabular-nums">{copy.ticked(count)}{count >= MAX_TICKED && <span className="font-normal text-muted-foreground"> · {copy.most}</span>}</p>
    {/* On a phone the pickers get a row of their own, so their names are not cut off. */}
    <div className="flex flex-wrap items-center gap-2 max-sm:order-last max-sm:grid max-sm:w-full max-sm:grid-cols-3">
      <Select className="w-auto max-sm:w-full" aria-label={copy.person} disabled={busy} value=""
        onChange={event => choose(event.target.value, { assignee: event.target.value === "none" ? null : event.target.value })}>
        <option value="" disabled>{copy.person}</option><option value="none">{copy.nobody}</option>
        {people?.map(person => <option key={person.staffId} value={person.staffId}>{person.name}</option>)}
      </Select>
      <Select className="w-auto max-sm:w-full" aria-label={copy.status} disabled={busy} value=""
        onChange={event => choose(event.target.value, { status: event.target.value as TicketStatus })}>
        <option value="" disabled>{copy.status}</option>
        {statuses.map(status => <option key={status.value} value={status.value}>{t(status.labelKey)}</option>)}
      </Select>
      <Select className="w-auto max-sm:w-full" aria-label={copy.tag} disabled={busy || !tags?.length} value=""
        onChange={event => choose(event.target.value, { addTag: event.target.value as Id<"ticketTags"> })}>
        <option value="" disabled>{copy.tag}</option>
        {tags?.map(tag => <option key={tag._id} value={tag._id}>{tag.name}</option>)}
      </Select>
    </div>
    <Button type="button" variant="ghost" size="sm" className="ms-auto" onClick={onClear}>{copy.clear}</Button>
  </div>;
}
