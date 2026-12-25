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

/**
 * Board rows on phones offer each destination directly. Other rows use a
 * primary move and menu. Both share the caller's versioned move and Undo.
 * Busy controls keep the keyboard: they say they are disabled and do nothing.
 */
export function TicketRowAction({ item, busy, onMove, onRestore, directMoves }: {
  item: TicketSummary;
  busy?: boolean;
  onMove?: (id: TicketSummary["_id"], status: TicketStatus) => void;
  onRestore?: (id: TicketSummary["_id"]) => void;
  directMoves?: boolean;
}) {
  const { t } = useI18n();
  const s = useStaffCopy();
  const archived = item.lifecycle === "archived";
  if (archived ? !onRestore : !onMove) return null;
  const reference = formatTicketNumber(item.ticketNumber, item.projectKey);
  const pending = busy ? <span role="status" className="text-xs font-medium text-muted-foreground">{archived ? s.restoring : s.saving}</span> : null;
  if (archived) {
    const label = t("restore");
    return <span className="inline-flex items-center gap-2">
      {pending}
      <Button type="button" variant="outline" size="sm" aria-disabled={busy || undefined}
        aria-label={`${label} · ${reference}`} onClick={() => { if (!busy) onRestore?.(item._id); }}>{label}</Button>
    </span>;
  }
  // Resolved has no next step, and neither has one that waits for the customer or for its plan. Move to offers every other state.
  const waits = item.status === "waiting" && !directMoves && !customerReplied(item);
  const advance = item.status === "done" || waits || planWaits(item) ? null : staffTicketActions[item.status];
  if (directMoves) return <div role="group" aria-label={s.moveToLabel(reference)} className="w-full space-y-1">
    <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-muted-foreground">
      <span>{s.moveTo}</span>{pending}
    </div>
    <div className="flex flex-wrap gap-1">
      {statuses.filter(option => option.value !== item.status).map(option => {
        const status = t(option.labelKey), shown = option.value === "waiting" ? t("boardMoveWaiting") : status;
        // The name holds the words on the button, also where Thai writes the longer one without a space.
        const named = status === shown || status.startsWith(`${shown} `) ? status : `${shown} (${status})`;
        return <Button key={option.value} type="button" size="sm" variant="outline"
          className={cn("flex-auto px-1.5 text-xs", option.value === advance?.status && "border-primary font-semibold text-primary")}
          aria-label={t("movedTo", { ticket: reference, status: named })} aria-disabled={busy || undefined} onClick={() => { if (!busy) onMove?.(item._id, option.value); }}>
          {shown}
        </Button>;
      })}
    </div>
  </div>;

  const move = <DropdownMenu onOpenChange={(open, details) => { if (open && busy) details.cancel(); }}>
    <DropdownMenuTrigger aria-disabled={busy || undefined} render={<IconButton size="sm" label={s.moveToLabel(reference)} hint={s.moveTo} />}>
      <ChevronDown aria-hidden />
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="w-56">
      <DropdownMenuRadioGroup value={item.status} onValueChange={value => {
        const next = statuses.find(option => option.value === value);
        if (next && next.value !== item.status && !busy) onMove?.(item._id, next.value);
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
  </DropdownMenu>;
  const label = advance && t(advance.label);
  const destination = advance && t(statusMeta(advance.status).labelKey);
  return <span className="inline-flex min-w-0 max-w-full items-center">
    {pending}
    {advance && <Button type="button" variant="ghost" size="sm" className="min-w-0 gap-1 whitespace-normal px-2 text-start text-primary" aria-disabled={busy || undefined}
      hint={t("movedTo", { ticket: reference, status: destination! })} aria-label={`${label} · ${reference} (${destination})`} onClick={() => { if (!busy) onMove?.(item._id, advance.status); }}>
      <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span><ArrowRight aria-hidden />
    </Button>}
    {move}
  </span>;
}
