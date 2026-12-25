import { ArrowRight, ChevronDown } from "lucide-react";
import { Button, IconButton } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { customerReplied } from "@/components/ticket-customer-reply";
import { TicketStatusDot } from "@/components/ticket-status-mark";
import { statuses, statusMeta } from "@/components/ticket-status";
import { planWaits, staffTicketActions } from "@/lib/staff-ticket-queue";
import { useStaffCopy } from "@/lib/staff-copy";
import { useI18n } from "@/lib/i18n";
import type { TicketStatus } from "@/lib/types";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import type { TicketSummary } from "../../shared/ticket-contracts";
import { cn } from "@/lib/utils";

export type MoveTicket = (item: TicketSummary, status: TicketStatus) => unknown;
export type RestoreTicket = (id: TicketSummary["_id"]) => void;

/**
 * What a row offers beside its Ticket: Restore in the archive, the four other states as marks on a
 * phone Board, and otherwise the next step with a menu. All share the caller's versioned move and Undo.
 * Busy controls keep the keyboard: they say they are disabled and do nothing.
 */
export function TicketRowAction({ item, busy = false, onMove, onRestore, directMoves = false }: {
  item: TicketSummary;
  busy?: boolean;
  onMove?: MoveTicket;
  onRestore?: RestoreTicket;
  directMoves?: boolean;
}) {
  if (item.lifecycle === "archived") return onRestore ? <Restore item={item} busy={busy} onRestore={onRestore} /> : null;
  if (!onMove) return null;
  const Moves = directMoves ? DirectMoves : NextMove;
  return <Moves item={item} busy={busy} onMove={onMove} />;
}

type MoveProps = { item: TicketSummary; busy: boolean; onMove: MoveTicket };

/** Resolved has no next step, and neither has a Ticket whose plan waits. */
const nextStep = (item: TicketSummary) => item.status === "done" || planWaits(item) ? null : staffTicketActions[item.status];

function Pending({ children }: { children: string }) {
  return <span role="status" className="text-xs font-medium text-muted-foreground">{children}</span>;
}

function Restore({ item, busy, onRestore }: { item: TicketSummary; busy: boolean; onRestore: RestoreTicket }) {
  const { t } = useI18n();
  const s = useStaffCopy();
  // On a phone the button has an edge, so it keeps clear of the text above.
  return <span className="inline-flex items-center gap-2 max-sm:mt-1">
    {busy && <Pending>{s.restoring}</Pending>}
    <Button type="button" variant="outline" size="sm" aria-disabled={busy || undefined}
      aria-label={`${t("restore")} · ${formatTicketNumber(item.ticketNumber, item.projectKey)}`} onClick={() => { if (!busy) onRestore(item._id); }}>{t("restore")}</Button>
  </span>;
}

/** The marks are the ones on the lane tabs, which stay in sight above and name them. */
function DirectMoves({ item, busy, onMove }: MoveProps) {
  const { t } = useI18n();
  const s = useStaffCopy();
  const reference = formatTicketNumber(item.ticketNumber, item.projectKey);
  const next = nextStep(item)?.status;
  return <div role="group" aria-label={s.moveToLabel(reference)} className="flex items-center">
    {busy && <Pending>{s.saving}</Pending>}
    {statuses.filter(option => option.value !== item.status).map(option => <button key={option.value} type="button" title={t(option.labelKey)}
      aria-label={t("movedTo", { ticket: reference, status: t(option.labelKey) })} aria-disabled={busy || undefined}
      className="grid size-control-sm place-items-center rounded-full hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-disabled:cursor-default aria-disabled:opacity-60"
      onClick={() => { if (!busy) onMove(item, option.value); }}>
      <span className={cn("grid size-8 place-items-center rounded-full border", option.value === next ? "border-primary" : "border-input/40")}><TicketStatusDot status={option.value} className="size-4" /></span>
    </button>)}
  </div>;
}

function NextMove({ item, busy, onMove }: MoveProps) {
  const { t } = useI18n();
  const s = useStaffCopy();
  const reference = formatTicketNumber(item.ticketNumber, item.projectKey);
  // While the customer has the next step there is none to offer here. The menu has every other state.
  const next = item.status === "waiting" && !customerReplied(item) ? null : nextStep(item);
  const label = next && t(next.label);
  const destination = next && t(statusMeta(next.status).labelKey);
  return <span className="inline-flex min-w-0 max-w-full items-center">
    {busy && <Pending>{s.saving}</Pending>}
    {next && <Button type="button" variant="text" size="sm" wrap aria-disabled={busy || undefined}
      hint={t("movedTo", { ticket: reference, status: destination! })} aria-label={`${label} · ${reference} (${destination})`} onClick={() => { if (!busy) onMove(item, next.status); }}>
      <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span><ArrowRight aria-hidden />
    </Button>}
    <DropdownMenu onOpenChange={(open, details) => { if (open && busy) details.cancel(); }}>
      <DropdownMenuTrigger aria-disabled={busy || undefined} render={<IconButton size="sm" label={s.moveToLabel(reference)} hint={s.moveTo} />}>
        <ChevronDown aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuRadioGroup value={item.status} onValueChange={value => {
          const chosen = statuses.find(option => option.value === value);
          if (chosen && chosen.value !== item.status && !busy) onMove(item, chosen.value);
        }}>
          <DropdownMenuLabel>{s.moveTo}</DropdownMenuLabel>
          {statuses.map(option => {
            const current = option.value === item.status;
            return <DropdownMenuRadioItem key={option.value} value={option.value} disabled={current} closeOnClick>
              <TicketStatusDot status={option.value} />{t(option.labelKey)}{current && <span className="ms-auto text-xs text-muted-foreground">({s.current})</span>}
            </DropdownMenuRadioItem>;
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  </span>;
}
