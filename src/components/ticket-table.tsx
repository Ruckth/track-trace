import { useEffect, useState } from "react";
import { useStaffCopy } from "@/lib/staff-copy";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, MoreHorizontal } from "lucide-react";
import { AgainMark } from "@/components/again-mark";
import { SameMark } from "@/features/same/same-mark";
import { Button, IconButton } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { EmptyState } from "@/components/ui/empty-state";
import { Select } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { TicketCustomerReply } from "./ticket-customer-reply";
import { StaffTicketRow, type OpenTicket } from "./staff-ticket-row";
import { TicketList } from "./ticket-row";
import { TicketStatusMark } from "./ticket-status-mark";
import { TicketStepFacts } from "./ticket-step-facts";
import { TicketUrgency } from "./ticket-urgency";
import { TicketRowAction, type MoveTicket, type RestoreTicket } from "./ticket-row-action";
import { TicketPurgeEligibility } from "./ticket-purge-eligibility";
import { useMediaQuery } from "@/lib/use-media-query";
import { cn } from "@/lib/utils";
import { TicketTagList } from "@/components/ticket-tags";
import { useI18n } from "@/lib/i18n";
import { useExplorerCopy } from "@/lib/explorer-copy";
import { useCustomersCopy } from "@/features/customers/customers-copy";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { Tick, Tickable, type Ticks } from "@/components/ticket-tick";
import { paginateTickets, type ExplorerSort, type ExplorerTicket, type SortField } from "@/lib/ticket-explorer";

/** The likelier order of each pair first. */
const sortOrders = (["createdAt", "updatedAt", "urgencyScore", "status", "title", "tags", "ticketNumber"] as const)
  .flatMap(field => (["status", "title", "tags"].includes(field) ? ["asc", "desc"] as const : ["desc", "asc"] as const).map(direction => [field, direction] as const));

/** The columns the server can order by. Title, status and tags have no index, so they sort only a search's results. */
const serverFields: readonly SortField[] = ["ticketNumber", "createdAt", "updatedAt", "urgencyScore"];

/** Adapted from @reui/c-table-14 and @reui/c-pagination-15 for real Tickets. */
export function TicketTable({ items, sort, onSort, page, onPage, pageSize, onPageSize, onSelect, onMove, onRestore, busy, emptyText, summary, serverSorted, more, need, stopped, onMore, busyMore, ticks }: {
  items: ExplorerTicket[]; sort: ExplorerSort; onSort: (sort: ExplorerSort) => void;
  page: number; onPage: (page: number) => void; pageSize: number; onPageSize: (size: number) => void;
  onSelect: OpenTicket;
  onMove: MoveTicket;
  onRestore: RestoreTicket;
  busy?: ReadonlySet<string>;
  emptyText: string;
  /** What the Table covers. It shares a line with the sorting. */
  summary?: string;
  /** `items` arrive in order from the server, a page at a time. */
  serverSorted?: boolean;
  more?: boolean;
  /** Reads on until there are this many rows, a few pages at the most; `stopped` says that it gave up short. */
  need?: (rows: number) => void;
  stopped?: boolean;
  onMore?: () => void;
  busyMore?: boolean;
  ticks?: Ticks;
}) {
  const { formatDate } = useI18n(); const c = useExplorerCopy(), customers = useCustomersCopy(), staffCopy = useStaffCopy();
  const desktop = useMediaQuery("(min-width: 768px)");
  const result = paginateTickets(items, page, pageSize);
  const columns: { field?: SortField; label: string; className?: string }[] = [
    { field: "ticketNumber", label: c.ticketNumber },
    { field: "title", label: c.title },
    { label: customers.customer },
    { field: "tags", label: c.tags, className: "hidden xl:table-cell" },
    { field: "status", label: c.status },
    { field: "urgencyScore", label: c.urgency },
    { field: "createdAt", label: c.createdDate, className: "hidden lg:table-cell" },
    { field: "updatedAt", label: c.updatedDate, className: "hidden 2xl:table-cell" },
  ];
  const sortable = (field?: SortField) => field && (!serverSorted || serverFields.includes(field)) ? field : undefined;
  const orders = serverSorted ? sortOrders.filter(([field]) => serverFields.includes(field)) : sortOrders;
  // The server sends fewer rows than a page shows, so the page that is up is filled, and the next one is filled before it opens.
  const [pending, setPending] = useState<number>();
  useEffect(() => { if (more) need?.(result.page * pageSize); });
  useEffect(() => {
    if (pending === undefined || more && items.length < pending * pageSize && !stopped) return;
    if (items.length > (pending - 1) * pageSize) onPage(pending);
    setPending(undefined);
  }, [pending, more, items.length, pageSize, stopped, onPage]);
  const next = () => {
    const page = result.page + 1;
    if (!more || items.length >= page * pageSize) { onPage(page); return; }
    setPending(page);
    need?.(page * pageSize);
  };
  const visiblePages = [...new Set([1, result.page - 1, result.page, result.page + 1, result.pages])].filter((n) => n > 0 && n <= result.pages).sort((a,b) => a-b);
  return <section className="min-w-0 space-y-3" aria-label={c.table}>
    <div className={cn("flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1", !summary && "2xl:hidden")}>
      {summary && <p role="status" className="text-xs text-muted-foreground">{summary}</p>}
      {/* Until every column fits, some can only be sorted here. */}
      <label className="ms-auto flex min-w-0 items-center gap-1.5 whitespace-nowrap text-xs font-medium text-muted-foreground 2xl:hidden">{c.sort}
        <Select className="w-auto" value={`${sort.field}:${sort.direction}`}
          onChange={event => {
            const [field, direction] = event.target.value.split(":") as [SortField, ExplorerSort["direction"]];
            onSort({ field, direction });
          }}>
          {orders.map(([field, direction]) => <option key={`${field}:${direction}`} value={`${field}:${direction}`}>{c.sortBy[field][direction]}</option>)}
        </Select>
      </label>
    </div>
    {desktop ? <Table aria-label={c.table}>
        <TableHeader><TableRow className="hover:bg-transparent">{columns.map(({field: named,label,className}) => { const field = sortable(named); return !field ? <TableHead key={label} scope="col" className={cn("h-9 text-xs", className)}>{label}</TableHead> : <TableHead key={field} scope="col" className={cn("h-9", className)} aria-sort={sort.field === field ? sort.direction === "asc" ? "ascending" : "descending" : undefined}>
          <Button size="sm" variant="ghost" className="-ms-2.5 text-xs text-muted-foreground" onClick={() => onSort({field,direction: sort.field === field && sort.direction === "asc" ? "desc" : "asc"})}>{label}{sort.field === field ? sort.direction === "asc" ? <ArrowUp aria-hidden /> : <ArrowDown aria-hidden /> : <ArrowUpDown aria-hidden />}</Button>
        </TableHead>; })}<TableHead scope="col" className="h-9 ps-4 text-xs">{c.action}</TableHead></TableRow></TableHeader>
        <TableBody className="text-control [&_td]:h-10 [&_td]:py-0.5">{result.rows.map((item) => <TableRow key={item._id}>
          {/* The box stands above the number until the screen is wide: a column of its own cuts long names. */}
          <TableCell className="whitespace-nowrap font-mono text-xs text-muted-foreground"><div className={cn(ticks && "flex flex-col items-start lg:flex-row lg:items-center lg:gap-1")}>{ticks && <Tick ticks={ticks} item={item} />}{formatTicketNumber(item.ticketNumber, item.projectKey)}</div></TableCell>
          <TableCell><button type="button" data-ticket-id={item._id} className="min-h-control-sm min-w-28 break-words rounded text-left text-sm font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => onSelect(item._id)} aria-label={`${c.open} ${formatTicketNumber(item.ticketNumber, item.projectKey)}: ${item.title}`}>{item.title}</button>{item.archivedAt !== undefined && <Chip className="ml-2">{c.archived}</Chip>}
            {item.lifecycle === "archived" && <div><TicketPurgeEligibility archivedAt={item.archivedAt} blocked={"purgeBlocked" in item && item.purgeBlocked === true} /></div>}</TableCell>
          <TableCell><div data-ticket-customer className="line-clamp-4 min-w-28 [overflow-wrap:anywhere] xl:line-clamp-2" title={item.customer?.name}>{item.customer?.name}</div></TableCell>
          <TableCell className="hidden xl:table-cell"><div className="min-w-24"><TicketTagList tags={item.tags ?? []} /></div></TableCell>
          <TableCell><div className="flex flex-wrap items-center gap-x-2 gap-y-0.5"><TicketStatusMark status={item.status} className="whitespace-nowrap" /><AgainMark times={item.cameBack} /><SameMark same={item.same} /><TicketStepFacts item={item} /><TicketCustomerReply item={item} /></div></TableCell>
          <TableCell><TicketUrgency score={item.urgencyScore} /></TableCell>
          <TableCell className="hidden whitespace-nowrap text-muted-foreground lg:table-cell">{formatDate(item.createdAt)}</TableCell>
          <TableCell className="hidden whitespace-nowrap text-muted-foreground 2xl:table-cell">{formatDate(item.updatedAt)}</TableCell>
          <TableCell className="[&_button]:whitespace-nowrap"><TicketRowAction item={item} busy={busy?.has(item._id)} onMove={onMove} onRestore={onRestore} /></TableCell>
        </TableRow>)}{!result.rows.length && <TableRow><TableCell colSpan={columns.length + 1} className="h-32 text-center text-muted-foreground">{emptyText}</TableCell></TableRow>}</TableBody>
      </Table> : result.rows.length ? <TicketList>
      {result.rows.map(item => <li key={item._id}><Tickable ticks={ticks} item={item}><StaffTicketRow item={item} onSelect={onSelect} onMove={onMove} onRestore={onRestore} busy={busy?.has(item._id)} /></Tickable></li>)}
    </TicketList> : <EmptyState title={emptyText} />}
    {items.length > 0 && <nav aria-label={c.page} className="flex flex-wrap items-center justify-between gap-3">
      <p aria-live="polite" className="text-sm text-muted-foreground">{c.page} <span className="font-medium text-foreground">{result.page}</span> {c.of} {result.pages}{more ? "+" : ""} · {items.length}{more ? "+" : ""} {c.results}</p>
      <div className="flex flex-wrap items-center gap-0.5">
        <IconButton size="sm" disabled={result.page === 1} label={c.first} onClick={() => onPage(1)}><ChevronsLeft /></IconButton>
        <IconButton size="sm" disabled={result.page === 1} label={c.previous} onClick={() => onPage(result.page - 1)}><ChevronLeft /></IconButton>
        {visiblePages.map((n,index) => <span key={n} className="hidden items-center gap-1 sm:flex">{index > 0 && n - visiblePages[index - 1] > 1 && <MoreHorizontal className="size-4" aria-hidden />}<IconButton size="sm" className={cn(n === result.page && "chosen-line font-semibold text-primary")} label={`${c.page} ${n}`} aria-current={n === result.page ? "page" : undefined} onClick={() => onPage(n)}>{n}</IconButton></span>)}
        <IconButton size="sm" disabled={result.page === result.pages && !more || pending !== undefined} label={c.next} onClick={next}><ChevronRight /></IconButton>
        {!more && <IconButton size="sm" disabled={result.page === result.pages} label={c.last} onClick={() => onPage(result.pages)}><ChevronsRight /></IconButton>}
      </div>
      {stopped && <Button type="button" variant="outline" size="sm" busy={busyMore} onClick={onMore}>{staffCopy.lookFurther}</Button>}
      <label className="flex items-center gap-2 text-sm text-muted-foreground">{c.perPage}<Select className="w-auto" value={pageSize} onChange={(e) => onPageSize(Number(e.target.value))}>{[10,25,50].map((size) => <option key={size} value={size}>{size}</option>)}</Select></label>
    </nav>}
  </section>;
}
