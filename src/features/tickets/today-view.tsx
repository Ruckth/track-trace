import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { Id } from "@convex/_generated/dataModel";
import { StaffTicketRow, type OpenTicket } from "@/components/staff-ticket-row";
import { TicketList } from "@/components/ticket-row";
import type { MoveTicket } from "@/components/ticket-row-action";
import { Button } from "@/components/ui/button";
import { Loading } from "@/components/ui/loading";
import { Segmented } from "@/components/ui/segmented";
import { useCopy } from "@/lib/i18n";
import { rememberOrder, stableQueue } from "@/lib/staff-ticket-queue";
import { cn } from "@/lib/utils";
import { useToday } from "./adapters/staff";
import { todayCopy } from "./today-copy";

/** How many Tickets of a group show before "Show all". */
const FIRST = 5;
const DAY = 24 * 60 * 60 * 1000;
const nothing = () => {};

/** What needs you today, or the team. The server picks and sorts the Tickets (convex/domain/today.ts). */
export function TodayView({ projectId, busy, onSelect, onMove, onOrder, empty }: {
  projectId: Id<"projects">;
  busy: ReadonlySet<string>;
  onSelect: OpenTicket;
  onMove: MoveTicket;
  onOrder: (ids: Id<"tickets">[]) => void;
  /** What to offer under the line that says there is nothing. */
  empty?: ReactNode;
}) {
  const copy = useCopy(todayCopy);
  // "me", "team", "none" for what nobody has, or a member of staff.
  const [person, setPerson] = useState("me");
  const [now] = useState(() => Date.now());
  const found = useToday(projectId, person);
  // The list of people stays while the Tickets of the one just tapped are on their way.
  const [kept, setKept] = useState(found?.team);
  if (found?.team && found.team !== kept) setKept(found.team);
  const team = person === "me" ? undefined : found?.team ?? kept;
  // Rows keep their places while somebody works, as in the Queue.
  const [prior, setPrior] = useState<{ person: string; ids: readonly string[] }>({ person, ids: [] });
  const groups = useMemo(() => found?.groups.map(group => ({ ...group, rows: stableQueue(group.rows, prior.person === person ? prior.ids : []) })),
    [found, prior, person]);
  if (groups) {
    const before = prior.person === person ? prior.ids : [];
    const ids = rememberOrder(before, groups.flatMap(group => group.rows.map(row => row._id)));
    if (prior.person !== person || ids !== prior.ids) setPrior({ person, ids });
  }
  const [all, setAll] = useState<ReadonlySet<string>>(() => new Set());
  const shown = useMemo(() => groups?.map(group => ({ ...group, shown: all.has(group.id) ? group.rows : group.rows.slice(0, FIRST) })), [groups, all]);
  useEffect(() => { if (shown) onOrder(shown.flatMap(group => group.shown.map(row => row._id))); }, [shown, onOrder]);

  return <div className="min-w-0 space-y-3">
    <Segmented label={copy.whose} value={person === "me" ? "me" : "team"} onChange={setPerson}
      options={[{ value: "me", label: copy.mine }, { value: "team", label: copy.team }]} />
    {team && <ul aria-label={copy.team} className="divide-y border-y">
      {team.map(row => {
        const id = row.staffId ?? "none", chosen = person === id;
        return <li key={id}><button type="button" aria-pressed={chosen} onClick={() => setPerson(chosen ? "team" : id)}
          className={cn("flex min-h-control w-full min-w-0 flex-wrap items-center gap-x-3 px-1 py-1 text-left text-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            chosen ? "font-semibold text-primary" : "hover:bg-muted")}>
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{row.staffId ? row.name : copy.nobody}</span>
          <span className="tabular-nums">{copy.openCount(`${row.open}${row.more ? "+" : ""}`)}</span>
          <span className="w-32 text-right text-xs tabular-nums text-muted-foreground">{row.oldest !== undefined && copy.oldest(Math.floor((now - row.oldest) / DAY))}</span>
        </button></li>;
      })}
    </ul>}
    {!shown ? <Loading rows={4} />
      : shown.length === 0 ? <div className="space-y-3 py-8 text-center"><p role="status" className="text-sm text-muted-foreground">{copy.empty}</p>{empty}</div>
      : shown.map(group => <section key={group.id} aria-labelledby={`today-${group.id}`} data-today-group={group.id} className="min-w-0 space-y-1">
        <h2 id={`today-${group.id}`} className="text-sm font-semibold">{copy.groups[group.id]} <span className="tabular-nums text-muted-foreground">{group.count}{group.more ? "+" : ""}</span></h2>
        <TicketList>{group.shown.map(item => <li key={item._id}>
          <StaffTicketRow item={item} onSelect={onSelect} onMove={onMove} onRestore={nothing} busy={busy.has(item._id)} />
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
