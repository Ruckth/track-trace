import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowRight, RotateCw } from "lucide-react";
import type { Id } from "@convex/_generated/dataModel";
import { StaffTicketRow, type OpenTicket } from "@/components/staff-ticket-row";
import { TicketList } from "@/components/ticket-row";
import type { MoveTicket } from "@/components/ticket-row-action";
import { Button } from "@/components/ui/button";
import { Loading } from "@/components/ui/loading";
import { Segmented } from "@/components/ui/segmented";
import { TicketUrgency } from "@/components/ticket-urgency";
import { useCopy, useI18n } from "@/lib/i18n";
import { useStaffCopy } from "@/lib/staff-copy";
import { urgencyBand } from "@/lib/urgency-score";
import { rememberOrder, stableQueue } from "@/lib/staff-ticket-queue";
import { cn } from "@/lib/utils";
import { formatTicketNumber } from "../../../shared/ticket-numbers";
import { useArrivals, useToday } from "./adapters/staff";
import { todayCopy } from "./today-copy";

/** How many Tickets of a group show before "Show all". */
const FIRST = 5;
const DAY = 24 * 60 * 60 * 1000;
const nothing = () => {};

/** What needs you today, or the team. The server picks and sorts the Tickets (convex/domain/today.ts). */
export function TodayView({ projectId, busy, onSelect, onMove, onOrder, onPerson, empty }: {
  projectId: Id<"projects">;
  busy: ReadonlySet<string>;
  onSelect: OpenTicket;
  onMove: MoveTicket;
  onOrder: (ids: Id<"tickets">[]) => void;
  /** Opens the list of what one person has open: "mine", "unassigned" or a member of staff. */
  onPerson: (assignment: string) => void;
  /** What to offer under the line that says there is nothing. */
  empty?: ReactNode;
}) {
  const copy = useCopy(todayCopy), staffCopy = useStaffCopy(), { t } = useI18n();
  const [team, setTeam] = useState(false);
  const [now] = useState(() => Date.now());
  const found = useToday(projectId, team);
  // Rows keep their places while somebody works, as in the Queue.
  const [prior, setPrior] = useState<{ team: boolean; ids: readonly string[] }>({ team, ids: [] });
  const groups = useMemo(() => found?.groups.map(group => ({ ...group, server: group.rows, rows: stableQueue(group.rows, prior.team === team ? prior.ids : []) })),
    [found, prior, team]);
  if (groups) {
    const before = prior.team === team ? prior.ids : [];
    const ids = rememberOrder(before, groups.flatMap(group => group.rows.map(row => row._id)));
    if (prior.team !== team || ids !== prior.ids) setPrior({ team, ids });
  }
  // The same news as above the Queue: a new Ticket waits at the end of its group until the order is refreshed.
  const [after, setAfter] = useState<number>();
  const arrivals = useArrivals(projectId, after);
  if (after === undefined && found && arrivals) setAfter(arrivals.newest);
  const arrived = after !== undefined && Boolean(arrivals?.count);
  const outOfOrder = groups?.some(group => group.rows.some((row, index) => row !== group.server[index]));
  const view = useRef<HTMLDivElement>(null);
  const refreshOrder = () => {
    setPrior({ team, ids: [] });
    setAfter(arrivals?.newest);
    // The button goes once the order is right, so the keyboard continues on the first Ticket.
    requestAnimationFrame(() => view.current?.querySelector<HTMLElement>("button[data-ticket-id]")?.focus());
  };
  const [all, setAll] = useState<ReadonlySet<string>>(() => new Set());
  const shown = useMemo(() => groups?.map(group => ({ ...group, shown: all.has(group.id) ? group.rows : group.rows.slice(0, FIRST) })), [groups, all]);
  useEffect(() => { if (shown) onOrder(shown.flatMap(group => group.shown.map(row => row._id))); }, [shown, onOrder]);

  return <div ref={view} className="min-w-0 space-y-3">
    <Segmented label={copy.whose} value={team ? "team" : "me"} onChange={value => setTeam(value === "team")}
      options={[{ value: "me", label: copy.mine }, { value: "team", label: copy.team }]} />
    {(arrived || outOfOrder) && <div className="floating sticky top-1 z-10 flex flex-wrap items-center gap-1.5 rounded-lg py-0.5 pe-0.5 ps-3">
      <p role="status" className="flex flex-wrap items-center gap-1.5 text-xs font-semibold max-sm:flex-1">
        {arrived && <>{staffCopy.newTickets(arrivals!.count)}{["high", "critical"].includes(urgencyBand(arrivals!.urgency)) && <TicketUrgency score={arrivals!.urgency} />}</>}
      </p>
      <Button type="button" size="sm" variant="outline" className="max-sm:ms-auto" onClick={refreshOrder}><RotateCw aria-hidden />{t("queueRefresh")}</Button>
    </div>}
    {team && found?.team && <ul aria-label={copy.team} className="divide-y border-y">
      {found.team.map(row => <li key={row.staffId ?? "none"}>
        <button type="button" onClick={() => onPerson(!row.staffId ? "unassigned" : row.me ? "mine" : row.staffId)}
          className="flex min-h-control w-full min-w-0 flex-wrap items-center gap-x-3 px-1 py-1 text-left text-control hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{row.staffId ? row.name : copy.nobody}
            {row.inactive && <span className="text-xs text-muted-foreground"> · {copy.inactive}</span>}</span>
          <span className="tabular-nums">{copy.openCount(`${row.open}${row.more ? "+" : ""}`)}</span>
          <span className="w-32 text-right text-xs tabular-nums text-muted-foreground">{row.oldest !== undefined && copy.oldest(Math.floor((now - row.oldest) / DAY))}</span>
        </button></li>)}
    </ul>}
    {!shown ? <Loading rows={4} />
      : shown.length === 0 ? <div className="space-y-3 py-8 text-center"><p role="status" className="text-sm text-muted-foreground">{copy.empty}</p>{empty}</div>
      : shown.map(group => <section key={group.id} aria-labelledby={`today-${group.id}`} data-today-group={group.id} className="min-w-0 space-y-1">
        <h2 id={`today-${group.id}`} className="text-sm font-semibold">{copy.groups[group.id]} <span className="tabular-nums text-muted-foreground">{group.count}{group.more ? "+" : ""}</span></h2>
        <TicketList>{group.shown.map(item => <li key={item._id}>
          <StaffTicketRow item={item} onSelect={onSelect} onMove={onMove} onRestore={nothing} busy={busy.has(item._id)}
            step={group.id === "price" ? <Button type="button" variant="text" size="sm" aria-label={`${copy.seePrice} · ${formatTicketNumber(item.ticketNumber, item.projectKey)}`} onClick={() => onSelect(item._id)}>
              {copy.seePrice}<ArrowRight aria-hidden /></Button> : undefined} />
        </li>)}</TicketList>
        {group.rows.length > FIRST && <Button type="button" variant="text" size="sm" aria-expanded={all.has(group.id)} onClick={() => setAll(previous => {
          const next = new Set(previous);
          if (!next.delete(group.id)) next.add(group.id);
          return next;
        })}>{all.has(group.id) ? copy.showFewer : copy.showAll(group.rows.length)}</Button>}
        {all.has(group.id) && group.count > group.rows.length && <p className="text-xs text-muted-foreground">{copy.notShown(`${group.count - group.rows.length}${group.more ? "+" : ""}`)}</p>}
      </section>)}
  </div>;
}
