import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Check, Columns3, Inbox, RotateCw, SearchX, Table2 } from "lucide-react";
import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { EmptyState } from "@/components/ui/empty-state";
import { Loading } from "@/components/ui/loading";
import { Segmented } from "@/components/ui/segmented";
import { TicketFilterPopover } from "@/components/ticket-filter-popover";
import { StaffTicketRow, type OpenTicket } from "@/components/staff-ticket-row";
import { Tickable, type Ticks } from "@/components/ticket-tick";
import { TicketList } from "@/components/ticket-row";
import type { RestoreTicket } from "@/components/ticket-row-action";
import { TicketUrgency } from "@/components/ticket-urgency";
import { createFilterQuery, createFilterRule } from "@/components/reui/filters/filters-query";
import type { FilterQuery } from "@/components/reui/filters/filters-types";
import { countCommittedRules, filterCondition, filterTickets, sortTickets, type ExplorerSort, type ExplorerTag } from "@/lib/ticket-explorer";
import { useExplorerCopy } from "@/lib/explorer-copy";
import { useStaffCopy } from "@/lib/staff-copy";
import { useI18n } from "@/lib/i18n";
import { lazyWithPreload } from "@/lib/lazy-with-preload";
import { cn } from "@/lib/utils";
import { BOARD_COLUMNS, type LaneSort } from "@/lib/kanban-board";
import { DEFAULT_STAFF_LANE } from "@/app/workspace-search";
import { rememberOrder, stableQueue } from "@/lib/staff-ticket-queue";
import type { TicketKind } from "../../shared/request";
import type { TicketSummary } from "../../shared/ticket-contracts";
import type { TicketStatus } from "@/lib/types";
import { urgencyBand } from "@/lib/urgency-score";

const TicketExplorerFilters = lazy(() => import("@/components/ticket-explorer-filters").then(module => ({ default: module.TicketExplorerFilters })));
const TicketTable = lazy(() => import("@/components/ticket-table").then(module => ({ default: module.TicketTable })));
const StaffBoard = lazyWithPreload(() => import("@/components/staff-board").then(module => module.StaffBoard));
export const preloadStaffBoard = StaffBoard.preload;

const noRules: FilterQuery = createFilterQuery();
const priorityRule = createFilterRule({ id: "high-or-critical", path: ["urgencyScore"], operator: "between", value: [51, 100] });

const effectiveRules = (query: FilterQuery, highUrgency: boolean) => highUrgency ? createFilterQuery([query, priorityRule]) : query;

function laneCounts(rows: TicketSummary[]) {
  const counts = { new: 0, acknowledged: 0, in_progress: 0, waiting: 0, done: 0 };
  for (const row of rows) counts[row.status]++;
  return counts;
}

/**
 * The filter rules and the High or critical shortcut. Scoped to a Project,
 * so a different Project starts with no rules rather than another Project's tags.
 */
export function useTicketFilterRules(scope: string) {
  const [state, setState] = useState(() => ({ scope, query: noRules, highUrgency: false, kind: undefined as TicketKind | undefined }));
  if (state.scope !== scope) setState({ scope, query: noRules, highUrgency: false, kind: undefined });
  return {
    query: state.query,
    highUrgency: state.highUrgency,
    count: useMemo(() => countCommittedRules(state.query), [state.query]) + Number(state.highUrgency) + Number(state.kind !== undefined),
    kind: state.kind,
    /** What the server is asked to apply. */
    condition: useMemo(() => {
      const picked = filterCondition(effectiveRules(state.query, state.highUrgency));
      return state.kind === undefined ? picked : { all: [...(picked ? [picked] : []), { kind: [state.kind] }] };
    }, [state.query, state.highUrgency, state.kind]),
    setKind: useCallback((kind: TicketKind | undefined) => setState(previous => ({ ...previous, kind })), []),
    setQuery: useCallback((query: FilterQuery) => setState(previous => ({ ...previous, query })), []),
    toggleHighUrgency: useCallback(() => setState(previous => ({ ...previous, highUrgency: !previous.highUrgency })), []),
    reset: () => setState({ scope, query: noRules, highUrgency: false, kind: undefined }),
  };
}
export type TicketFilterRules = ReturnType<typeof useTicketFilterRules>;

/** The panel body shared by the staff toolbar and the standalone Explorer. */
export function TicketFilterFields({ rules, tags, children, loadedOnly }: { rules: TicketFilterRules; tags: ExplorerTag[]; children?: ReactNode;
  /** The standalone Explorer filters what it was given; a workspace asks the server, which looks at every Ticket. */
  loadedOnly?: boolean }) {
  const c = useExplorerCopy();
  return <div className="flex min-w-0 flex-col gap-2.5">
    {children && <div className="grid gap-2.5 sm:grid-cols-2">{children}</div>}
    <Button type="button" variant="outline" size="sm" className={cn("w-fit", rules.highUrgency && "border-primary font-semibold")}
      aria-pressed={rules.highUrgency} onClick={rules.toggleHighUrgency}>{rules.highUrgency && <Check aria-hidden />}{c.highOrCritical}</Button>
    <Suspense fallback={<Loading />}>
      <TicketExplorerFilters query={rules.query} onChange={rules.setQuery} tags={tags} />
    </Suspense>
    {loadedOnly && <p className="text-xs text-muted-foreground">{c.loadedScope}</p>}
  </div>;
}

type Page = { status: string; loadMore: (count: number) => void };
type View = "queue" | "focus" | "board" | "table";
type Workspace = {
  view: View;
  selectedId: Id<"tickets"> | null;
  ticketOpen: boolean;
  lane?: TicketStatus;
  /** The order within each lane of the Board. */
  laneSort: LaneSort;
  onLaneChange: (status: TicketStatus) => void;
  visibleStatuses: readonly TicketStatus[];
  orderKey: string;
  onOrder: (ordered: Id<"tickets">[]) => void;
  onFocusFirst: (id: Id<"tickets">) => void;
  hasMore: boolean;
  loadingMore: boolean;
  loadMore: () => void;
  /** The list read a few pages by itself and stopped short; more may be further down. */
  stopped?: boolean;
  /** Reads on until the list holds this many rows, a few pages at the most. */
  need?: (rows: number) => void;
  busy: ReadonlySet<string>;
  /** Every filter in use, with the status and assignment the address holds. */
  filterCount: number;
  onClearFilters: () => void;
  onClearSearch: () => void;
  /** New Tickets made after the one with this number, also the ones further down than the list reaches. */
  arrivals?: { newest: number; count: number; urgency?: number };
  onArrivalsAfter: (number: number) => void;
  /** The order of the Table, which the server applies. */
  sort: ExplorerSort;
  onSort: (sort: ExplorerSort) => void;
  /** Ticking Tickets to change several at once; left out where that is not offered. */
  ticks?: Ticks;
  /** The Project has no Ticket at all; `firstSteps` offers how to get one. */
  noTickets: boolean;
  firstSteps: ReactNode;
};

export function TicketExplorer({ projectId, items, archivedItems, tags, search, onSearch, showArchived, totals, pages, archive, loading, searchHasMore, archiveSearchHasMore, onSelect, onMove, onRestore, workspace, filters }: {
  projectId: Id<"projects">; items: TicketSummary[]; archivedItems: TicketSummary[];
  tags: ExplorerTag[]; search: string;
  /** Standalone only: offers Clear search beside the filter button. The staff toolbar search clears itself. */
  onSearch?: (search: string) => void; showArchived: boolean;
  totals: Partial<Record<TicketStatus, number>>; pages: Record<TicketStatus, Page>; archive?: Page;
  loading: boolean; searchHasMore?: boolean; archiveSearchHasMore?: boolean;
  onSelect: OpenTicket;
  onMove: (item: TicketSummary, status: TicketStatus) => Promise<number | null>;
  onRestore: RestoreTicket;
  workspace?: Workspace;
  /** Rules owned by the staff toolbar. The standalone Explorer owns its own. */
  filters?: TicketFilterRules;
}) {
  const { language, t } = useI18n();
  const c = useExplorerCopy();
  const staffCopy = useStaffCopy();
  const [localView, setLocalView] = useState<"board" | "table">("board");
  const view = workspace?.view ?? localView;
  const ownRules = useTicketFilterRules(projectId);
  const rules = filters ?? ownRules;
  const { query: filterQuery, highUrgency } = rules;
  const [searchLane, setSearchLane] = useState<{ query: string; lane: TicketStatus } | null>(null);
  const [boardLane, setBoardLane] = useState<TicketStatus>(DEFAULT_STAFF_LANE);
  const effectiveQuery = useMemo(() => effectiveRules(filterQuery, highUrgency), [filterQuery, highUrgency]);
  const [ownSort, setOwnSort] = useState<ExplorerSort>({ field: "createdAt", direction: "desc" });
  const sort = workspace?.sort ?? ownSort, setSort = workspace?.onSort ?? setOwnSort;
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [revision, setRevision] = useState(0);
  const root = useRef<HTMLElement>(null);
  const [priorOrder, setPriorOrder] = useState<{ key: string; ids: readonly string[]; highest?: number }>({ key: "", ids: [] });
  const orderKey = JSON.stringify([workspace?.orderKey, search, revision, rules.condition]);
  // A workspace's Tickets come filtered and sorted from the server.
  const active = useMemo(() => workspace ? items : filterTickets(items, "", effectiveQuery), [workspace, items, effectiveQuery]);
  const archived = useMemo(() => workspace ? archivedItems : filterTickets(archivedItems, "", effectiveQuery), [workspace, archivedItems, effectiveQuery]);
  const combined = useMemo(() => showArchived ? [...active, ...archived] : active, [active, archived, showArchived]);
  const ordered = useMemo(() => {
    if (view === "table") return workspace && !search ? combined : sortTickets(combined, sort, tags, language);
    if (search || showArchived || view === "board") return combined;
    return stableQueue(combined, priorOrder.key === orderKey ? priorOrder.ids : []);
  }, [view, workspace, combined, search, showArchived, priorOrder, orderKey, sort, tags, language]);
  const newest = workspace?.arrivals?.newest;
  if (!loading && !search && !showArchived && (view === "queue" || view === "focus")) {
    const same = priorOrder.key === orderKey;
    const ids = rememberOrder(same ? priorOrder.ids : [], ordered.map(item => item._id));
    if (!same) setPriorOrder({ key: orderKey, ids, highest: newest });
    else if (ids !== priorOrder.ids || priorOrder.highest === undefined && newest !== undefined) setPriorOrder({ ...priorOrder, ids, highest: priorOrder.highest ?? newest });
  }
  const onArrivalsAfter = workspace?.onArrivalsAfter;
  useEffect(() => { if (priorOrder.highest !== undefined) onArrivalsAfter?.(priorOrder.highest); }, [priorOrder.highest, onArrivalsAfter]);
  const onOrder = workspace?.onOrder;
  useLayoutEffect(() => {
    if (loading) return;
    onOrder?.(ordered.map(item => item._id));
  }, [ordered, loading, onOrder]);
  useEffect(() => { setPage(1); }, [search, effectiveQuery, sort, showArchived, pageSize, workspace?.orderKey]);
  const first = ordered[0]?._id;
  const focusFirst = workspace?.onFocusFirst;
  const selectedId = workspace?.selectedId;
  const ticketOpen = workspace?.ticketOpen;
  useEffect(() => {
    if (view === "focus" && !ticketOpen && !loading && first) focusFirst?.(first);
  }, [view, ticketOpen, loading, first, focusFirst]);

  const filtering = rules.count > 0;
  const narrowed = workspace ? workspace.filterCount > 0 : filtering;
  const empty = !loading && ordered.length === 0;
  const fresh = empty && !narrowed && workspace?.noTickets === true;
  const board = view === "board" && (!workspace || !showArchived);
  const loadedByLane = useMemo(() => board ? laneCounts(items) : undefined, [board, items]);
  const shownByLane = useMemo(() => board && (filtering || search) ? laneCounts(active) : undefined, [board, filtering, search, active]);
  const loaded = items.length + (showArchived ? archivedItems.length : 0);
  const serverSorted = Boolean(workspace) && !search;
  const capped = Boolean(search && (searchHasMore || (showArchived && archiveSearchHasMore)));
  const legacyPages = [...Object.values(pages), ...(showArchived && archive ? [archive] : [])];
  const morePages = workspace?.hasMore ?? (!search && legacyPages.some(page => page.status === "CanLoadMore"));
  const loadingMore = workspace?.loadingMore ?? legacyPages.some(page => page.status === "LoadingMore");
  const loadMore = workspace?.loadMore ?? (() => legacyPages.forEach(page => { if (page.status === "CanLoadMore") page.loadMore(20); }));
  const partial = capped || morePages;
  // An open staff archive names its own empty states; the section and heading stay visible.
  const emptyText = partial && !workspace ? c.loadedEmpty
    : workspace?.stopped ? staffCopy.nothingYet
    : workspace && showArchived ? (search ? staffCopy.archiveSearchEmpty(search, filtering) : filtering ? staffCopy.archiveFilterEmpty : staffCopy.archiveEmpty)
    : search ? staffCopy.searchEmpty(search, narrowed) : narrowed ? c.noResults : fresh ? staffCopy.noTickets : c.emptyView;
  const clearSearch = workspace?.onClearSearch ?? (onSearch && (() => onSearch("")));
  const clearFilters = workspace?.onClearFilters ?? rules.reset;
  const emptyList = fresh ? <EmptyState page role="status" title={emptyText} hint={staffCopy.noTicketsHint} action={workspace?.firstSteps} />
    : <EmptyState role="status" icon={search || narrowed ? SearchX : Inbox} title={emptyText} action={(search || narrowed) && <div className="flex flex-wrap gap-2">
      {search && clearSearch && <Button type="button" variant="outline" onClick={clearSearch}>{t("clearSearch")}</Button>}
      {narrowed && <Button type="button" variant="outline" onClick={clearFilters}>{t("ticketFiltersClear")}</Button>}
    </div>} />;
  const resultSummary = capped ? c.cappedMatches(combined.length, loaded)
    : filtering ? workspace ? c.found(combined.length, morePages) : c.matching(combined.length, loaded)
    : search ? t("searchMatches", { count: combined.length })
    : undefined;
  const tableSummary = !workspace && !resultSummary && morePages ? t("loadedTickets", { count: loaded }) : undefined;
  const preferredLane = workspace
    ? workspace.lane ?? (search ? active[0]?.status : undefined) ?? DEFAULT_STAFF_LANE
    : search && searchLane?.query === search ? searchLane.lane : search ? active[0]?.status ?? boardLane : boardLane;
  const chooseLane = (lane: TicketStatus) => {
    if (workspace) workspace.onLaneChange(lane);
    else if (search) setSearchLane({ query: search, lane });
    else setBoardLane(lane);
  };
  const fallback = <Loading rows={4} />;
  const list = (rows: TicketSummary[]) => <TicketList>{rows.map(item => <li key={item._id}><Tickable ticks={workspace?.ticks} item={item}>
    <StaffTicketRow item={item} onSelect={onSelect} selected={item._id === selectedId} busy={workspace?.busy.has(item._id)}
      onMove={onMove} onRestore={onRestore} />
  </Tickable></li>)}</TicketList>;

  const showQueueRefresh = workspace && view === "queue" && !search && !showArchived && !empty;
  // Narrowed lists say nothing about arrivals: most of them would not show up in them.
  const arrivals = showQueueRefresh && !loading && !narrowed && priorOrder.key === orderKey && priorOrder.highest !== undefined ? workspace.arrivals : null;
  const arrived = Boolean(arrivals?.count);
  // The order can be refreshed when that would change it.
  const outOfOrder = showQueueRefresh && !loading && stableQueue(combined, []).some((item, index) => item._id !== ordered[index]?._id);
  const refreshOrder = () => {
    setRevision(current => current + 1);
    // The button goes once the order is right, so the keyboard continues on the first Ticket.
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>("button[data-ticket-id]")?.focus());
  };
  // Lanes stay while there is something to drop into them; a Board without a single Ticket says why.
  const showEmpty = empty && (!board || narrowed || Boolean(search) || fresh);
  return <section ref={root} className="min-w-0 space-y-2 sm:space-y-3">
    {/* News about the order follows a person who has scrolled down the list. */}
    <div className={cn("flex flex-wrap items-center gap-1.5", workspace && "empty:hidden", arrived && "floating sticky top-1 z-10 rounded-lg py-0.5 pe-0.5 ps-3")}>
      {!filters && <TicketFilterPopover activeCount={rules.count} onClear={rules.reset}><TicketFilterFields rules={rules} tags={tags} loadedOnly /></TicketFilterPopover>}
      {!workspace && search && onSearch && <Button variant="ghost" size="sm" onClick={() => onSearch("")}>{t("clearSearch")}</Button>}
      {!workspace && <Segmented label={c.view} value={view === "board" ? "board" : "table"} onChange={setLocalView}
        options={[{ value: "board", label: c.board, icon: <Columns3 aria-hidden /> }, { value: "table", label: c.table, icon: <Table2 aria-hidden /> }]} />}
      {showQueueRefresh && <>
        {!loading && !filtering && ordered.length > 0 && <p className="min-w-0 flex-1 text-xs text-muted-foreground max-sm:sr-only">{staffCopy.queueOrder}</p>}
        {/* The order never moves under somebody's hands, so a new Ticket waits at the end and is announced here. */}
        <p role="status" className={cn("flex flex-wrap items-center gap-1.5 text-xs font-semibold", arrived && "max-sm:flex-1")}>
          {arrivals && arrived && <>{staffCopy.newTickets(arrivals.count)}{["high", "critical"].includes(urgencyBand(arrivals.urgency)) && <TicketUrgency score={arrivals.urgency} />}</>}
        </p>
        {(arrived || outOfOrder) && <Button size="sm" variant="outline" className="max-sm:ms-auto" onClick={refreshOrder}>
          <RotateCw aria-hidden />{t("queueRefresh")}
        </Button>}
      </>}
    </div>
    {!loading && resultSummary && (!showEmpty || capped) && <p role="status" className="text-sm text-muted-foreground">{resultSummary}</p>}
    {/* Counts come first; the rules stay folded unless the search found nothing. */}
    {workspace && search && !loading && <Disclosure key={String(combined.length === 0)} defaultOpen={combined.length === 0} title={staffCopy.searchTips} bodyClassName="pb-1">
      <ul className="list-disc space-y-0.5 ps-5 text-control text-muted-foreground">{staffCopy.searchRules.map(rule => <li key={rule}>{rule}</li>)}</ul>
    </Disclosure>}
    <Suspense fallback={fallback}>
    {loading ? <Loading rows={4} />
      : showEmpty ? emptyList
      : view === "table" ? <TicketTable items={ordered} sort={sort} onSort={setSort} page={page} onPage={setPage} pageSize={pageSize} onPageSize={setPageSize} onSelect={onSelect}
          onMove={onMove} onRestore={onRestore} busy={workspace?.busy} emptyText={emptyText} summary={tableSummary} serverSorted={serverSorted}
          more={serverSorted && morePages} need={workspace?.need} stopped={workspace?.stopped} onMore={loadMore} busyMore={loadingMore} ticks={workspace?.ticks} />
      : board ? <StaffBoard fallback={fallback} projectId={projectId} items={active} totals={totals} shownByLane={shownByLane} loadedByLane={!workspace && filtering && !search ? loadedByLane : undefined}
          visibleStatuses={workspace?.visibleStatuses ?? BOARD_COLUMNS} pages={search ? undefined : pages} constrained={Boolean(search || filtering)}
          chosenStatus={preferredLane} onChooseStatus={chooseLane} laneSort={workspace?.laneSort} busy={workspace?.busy}
          onSelect={onSelect} onMoveCard={onMove} />
      : <div className={cn("space-y-2", arrived && "[&_button]:scroll-mt-14")}>
        {!workspace && !search && !filtering && <p className="text-xs text-muted-foreground">{t("loadedTickets", { count: ordered.length })}{!showArchived ? ` · ${t("queuePriority")}` : ""}</p>}
        {list(ordered)}
      </div>}
    </Suspense>
    {board && !workspace && showArchived && <section className="space-y-2"><h2>{t("archivedTicket")}</h2>{archived.length > 0 && list(archived)}</section>}
    {!loading && (!board || showEmpty) && morePages && !(view === "table" && serverSorted && !showEmpty) && <Button variant="outline" busy={loadingMore} onClick={loadMore}>{workspace?.stopped ? staffCopy.lookFurther : t("loadOlder")}</Button>}
  </section>;
}
