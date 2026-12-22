import { ArrowRight, ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { statuses, statusMeta } from "@/components/ticket-status";
import { staffTicketActions } from "@/lib/staff-ticket-queue";
import { useStaffCopy } from "@/lib/staff-copy";
import { useI18n } from "@/lib/i18n";
import type { TicketStatus } from "@/lib/types";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import type { TicketSummary } from "../../shared/ticket-contracts";

/**
 * Board rows on phones offer each destination directly. Other rows use a
 * primary move and menu. Both share the caller's versioned move and Undo.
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
    return <span className="ml-auto inline-flex items-center gap-2">
      {pending}
      <Button type="button" variant="outline" size="sm" className="text-xs" disabled={busy}
        aria-label={`${label} · ${reference}`} onClick={() => onRestore?.(item._id)}>{label}</Button>
    </span>;
  }
  // Resolved has no advance: its status stays as neutral text and Move to offers every other state.
  const advance = item.status === "done" ? null : staffTicketActions[item.status];
  if (directMoves) return <div role="group" aria-label={s.moveToLabel(reference)} className="w-full space-y-1">
    <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-muted-foreground">
      <span>{s.moveTo}</span>{pending}
    </div>
    <div className="grid grid-cols-4 gap-1">
      {statuses.filter(option => option.value !== item.status).map(option => {
        const status = t(option.labelKey);
        return <Button key={option.value} type="button" size="sm" variant={option.value === advance?.status ? "secondary" : "outline"}
          className="min-w-0 whitespace-normal px-1 py-1 text-center text-xs leading-tight [overflow-wrap:anywhere]"
          aria-label={t("movedTo", { ticket: reference, status })} disabled={busy} onClick={() => onMove?.(item._id, option.value)}>
          {option.value === "waiting" ? t("boardMoveWaiting") : status}
        </Button>;
      })}
    </div>
  </div>;

  const label = advance ? t(advance.label) : "";
  const destination = advance ? t(statusMeta(advance.status).labelKey) : "";
  return <span className="ml-auto inline-flex min-w-0 max-w-full flex-wrap items-center justify-end gap-1">
    {pending}
    {!advance && <span className="text-xs text-muted-foreground">{t(statusMeta(item.status).labelKey)}</span>}
    <span className={advance ? "inline-grid min-w-0 max-w-full grid-cols-[minmax(0,1fr)_auto]" : "inline-flex"}>
      {advance && <Button type="button" variant="outline" size="sm" className="min-w-0 rounded-e-none whitespace-normal px-2 py-1.5 text-xs" disabled={busy}
        aria-label={`${label} · ${reference} (${destination})`} onClick={() => onMove?.(item._id, advance.status)}>
        <span className="[overflow-wrap:anywhere]">{label}</span><ArrowRight aria-hidden className="size-3 shrink-0" /><span className="font-normal text-muted-foreground [overflow-wrap:anywhere] max-sm:hidden">{destination}</span>
      </Button>}
      <DropdownMenu>
        <DropdownMenuTrigger disabled={busy} render={<Button type="button" variant="outline" size="sm" hint={s.moveTo} className={advance
          ? "-ms-px self-stretch rounded-s-none px-0" : "gap-1 text-xs"} />}
          aria-label={s.moveToLabel(reference)}>
          {!advance && s.moveTo}<ChevronDown aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuRadioGroup value={item.status} onValueChange={value => {
            const next = statuses.find(option => option.value === value);
            if (next && next.value !== item.status && !busy) onMove?.(item._id, next.value);
          }}>
            <DropdownMenuLabel>{s.moveTo}</DropdownMenuLabel>
            {statuses.map(option => {
              const Icon = option.icon;
              const current = option.value === item.status;
              return <DropdownMenuRadioItem key={option.value} value={option.value} disabled={current} closeOnClick>
                <Icon aria-hidden className={option.text} />{t(option.labelKey)}{current && <span className="ms-auto text-xs text-muted-foreground">({s.current})</span>}
              </DropdownMenuRadioItem>;
            })}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  </span>;
}
