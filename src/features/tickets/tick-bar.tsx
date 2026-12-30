import { useEffect, useEffectEvent, useState } from "react";
import { ChevronDown } from "lucide-react";
import { toast } from "sonner";
import type { Id } from "@convex/_generated/dataModel";
import { statuses } from "@/components/ticket-status";
import { MAX_TICKED } from "@/components/ticket-tick";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, useMenuAction } from "@/components/ui/dropdown-menu";
import { localizeError, useCopy, useI18n, type Language } from "@/lib/i18n";
import type { TicketStatus } from "@/lib/types";
import type { TicketSummary } from "../../../shared/ticket-contracts";
import type { Closing } from "../../../shared/ticket-closing";
import { useStaffCopy } from "@/lib/staff-copy";
import { useStepCopy } from "@/lib/step-copy";
import type { useConfirm } from "@/components/ui/confirm";
import { useTicketTags } from "./adapter";
import { useReadLineChat } from "./adapters/closing";
import { useFreshTicket } from "./adapters/fresh-ticket-status";
import { currentNotices } from "./operation-notices";
import { useManyAdapter, useStaffNames } from "./adapters/staff";
import type { useCloseSheet } from "./use-close-sheet";
import { tickCopy } from "./tick-copy";
import { formatTicketNumber } from "../../../shared/ticket-numbers";

/** A picker in the app's own menu: an arrow key moves in it and changes nothing until something is chosen. */
function Picker({ label, disabled, options, onPick }: { label: string; disabled: boolean; options: { value: string; label: string }[]; onPick: (value: string) => void }) {
  const { setTrigger, root, run } = useMenuAction();
  return <DropdownMenu {...root}>
    <DropdownMenuTrigger ref={setTrigger} disabled={disabled} render={<Button type="button" variant="outline" size="sm" className="justify-between" />}>
      {label}<ChevronDown aria-hidden />
    </DropdownMenuTrigger>
    <DropdownMenuContent className="w-56">
      {options.map(option => <DropdownMenuItem key={option.value} onClick={() => run(() => onPick(option.value))}>{option.label}</DropdownMenuItem>)}
    </DropdownMenuContent>
  </DropdownMenu>;
}

/** Says what one Ticket still waits for. The words come with it, so nobody loads them before. */
const sayHeld = async (item: TicketSummary, language: Language, description: string) =>
  (await import("@/features/quotes/staff-list")).startBlocked(formatTicketNumber(item.ticketNumber, item.projectKey), item.needs!, language, { description });

type ManyChange = { assignee: string | null } | { status: TicketStatus } | { addTag: Id<"ticketTags"> };

/**
 * What can be set on all ticked Tickets together. Choosing is the whole action; Undo is offered after it.
 * Resolving asks once what the customers are told, as for one.
 */
export function TickBar({ items: ticked, lineEnabled, hasVersions, closeSheet, ask, prepare, onTicks, list }: {
  items: TicketSummary[];
  lineEnabled: boolean;
  /** The Project names versions, so a resolve asks which one, also when nobody outside reads it. */
  hasVersions: boolean;
  closeSheet: ReturnType<typeof useCloseSheet>;
  ask: ReturnType<typeof useConfirm>["ask"];
  /** Sends a reply that has to go first and returns the Ticket as that left it. */
  prepare: (item: TicketSummary, closing: boolean) => Promise<TicketSummary>;
  /** What stays ticked, each row as it was last listed. */
  onTicks: (rows: TicketSummary[]) => void;
  /** The list they were ticked in. `complete`: it holds every Ticket that belongs to it. */
  list: { rows: readonly TicketSummary[]; loading: boolean; complete: boolean };
}) {
  const copy = useCopy(tickCopy), staffCopy = useStaffCopy(), stepCopy = useStepCopy(), { t, language } = useI18n();
  const people = useStaffNames(), tags = useTicketTags();
  const many = useManyAdapter(), readLineChat = useReadLineChat();
  const [busy, setBusy] = useState(false);
  const count = ticked.length;
  const read = useFreshTicket();
  // While a change is on its way its rows leave by it, so nothing is looked for then.
  const gone = busy || list.loading ? [] : ticked.filter(item => !list.rows.some(row => row._id === item._id));
  const findLeft = async () => {
    // A list that has more further down may only hide a Ticket. One that is as it was ticked stays.
    if (list.complete) return gone;
    return (await Promise.all(gone.map(async item => {
      const now = await read(item.projectId, item._id).catch(() => undefined);
      return now === undefined || now?.lifecycle === "active" && now.version === item.version ? [] : [item];
    }))).flat();
  };
  // Takes them from what is ticked by now, which may not be what was ticked when the reading began.
  const untick = useEffectEvent((left: TicketSummary[]) => {
    onTicks(ticked.filter(item => !left.some(other => other._id === item._id)));
    toast.info(copy.left(left.map(item => formatTicketNumber(item.ticketNumber, item.projectKey)).join(", ")));
  });
  const dropLeft = useEffectEvent((current: () => boolean) => findLeft().then(left => { if (left.length && current()) untick(left); }));
  // Kept as listed, so that one a page hides for a moment is not taken for changed.
  const keep = useEffectEvent(() => onTicks(ticked));
  const versions = ticked.map(item => `${item._id}@${item.version}`).join();
  useEffect(() => { keep(); }, [versions]);
  const goneKey = gone.map(item => `${item._id}@${item.version}`).join();
  useEffect(() => {
    if (!goneKey) return;
    let current = true;
    void dropLeft(() => current);
    return () => { current = false; };
  }, [goneKey, list.complete]);

  async function apply(change: ManyChange) {
    const resolving = "status" in change && change.status === "done";
    const live = currentNotices();
    const items: TicketSummary[] = [];
    for (const item of ticked) items.push(await prepare(item, resolving));
    // One that may not start stops all of them, so it is named before anything is sent.
    const held = "status" in change && change.status === "in_progress" ? items.find(item => item.needs && item.status !== "done" && item.status !== "in_progress") : undefined;
    if (held) return void await sayHeld(held, language, copy.noneChanged);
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
        const answer = await closeSheet.ask({ ticketId: closed[0]._id, reference, unanswered, left, hasCustomer: seenOutside, versionOnly: !seenOutside, many: { key: draftKey } });
        if (!answer) return;
        ({ closing, fixedIn } = answer);
      } else if ((left > 0 || unanswered > 0) && !await ask({
        title: unanswered ? staffCopy.unansweredTitle(unanswered) : stepCopy.leftTitle(left),
        description: unanswered ? [staffCopy.unansweredBody(reference), left > 0 && stepCopy.leftTitle(left)].filter(Boolean).join(" ") : stepCopy.leftHint(reference),
        confirmLabel: stepCopy.leftConfirm, confirmVariant: "default" })) return;
    }
    if (!live()) return;
    // As the person saw them when they pressed: what a colleague did since refuses the change.
    const tickets = items.map(item => ({ id: item._id, version: item.version,
      ...(resolving ? { asks: item.openAsks?.map(asked => asked.id) ?? [] } : {}) }));
    const { undo } = await many.change({ tickets, ...change, ...(closing ? { closing } : {}), ...(fixedIn ? { fixedIn } : {}) });
    if (draftKey) closeSheet.resolved(draftKey);
    onTicks([]);
    if (!live()) return;
    if (!undo.length) toast.info(copy.unchanged);
    else toast.success(copy.changed(undo.length), { duration: 10_000, action: { label: copy.undo, onClick: () => {
      void many.undo({ undo }).then(() => { toast.success(copy.undone); }, error => { toast.error(localizeError(error, t)); });
    } } });
  }
  const choose = (change: ManyChange) => {
    setBusy(true);
    void apply(change).catch(error => {
      const ref = (error as { data?: { ref?: string } }).data?.ref;
      toast.error(`${ref ? `${ref} · ` : ""}${localizeError(error, t)}`, { description: copy.noneChanged });
    }).finally(() => setBusy(false));
  };
  return <div role="group" aria-label={copy.together} className="sticky bottom-0 z-20 flex flex-wrap items-center gap-2 border-t bg-background py-2 max-sm:pb-[max(0.5rem,env(safe-area-inset-bottom))]">
    <p role="status" className="text-control font-semibold tabular-nums">{copy.ticked(count)}{count >= MAX_TICKED && <span className="font-normal text-muted-foreground"> · {copy.most}</span>}</p>
    <div className="flex flex-wrap items-center gap-2">
      <Picker label={copy.person} disabled={busy} onPick={value => choose({ assignee: value === "none" ? null : value })}
        options={[{ value: "none", label: copy.nobody }, ...(people ?? []).map(person => ({ value: person.staffId, label: person.name }))]} />
      <Picker label={copy.status} disabled={busy} onPick={value => choose({ status: value as TicketStatus })}
        options={statuses.map(status => ({ value: status.value, label: t(status.labelKey) }))} />
      <Picker label={copy.tag} disabled={busy || !tags?.length} onPick={value => choose({ addTag: value as Id<"ticketTags"> })}
        options={(tags ?? []).map(tag => ({ value: tag._id, label: tag.name }))} />
    </div>
    <Button type="button" variant="ghost" size="sm" className="ms-auto" onClick={() => onTicks([])}>{copy.clear}</Button>
  </div>;
}
