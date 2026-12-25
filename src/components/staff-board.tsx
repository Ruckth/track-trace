import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { Announcements, UniqueIdentifier } from "@dnd-kit/core";
import { GripVertical } from "lucide-react";
import { toast } from "sonner";
import { useSelectedTicket } from "@/features/tickets/adapter";
import type { TicketSummary } from "../../shared/ticket-contracts";
import type { Id } from "@convex/_generated/dataModel";
import {
  Kanban,
  KanbanBoard,
  KanbanColumn,
  KanbanColumnContent,
  KanbanItem,
  KanbanItemHandle,
  KanbanOverlay,
  pointerFirstCollision,
} from "@/components/reui/kanban";
import { useMediaQuery } from "@/lib/use-media-query";
import { useStableAction } from "@/lib/use-stable-action";
import { useExplorerCopy } from "@/lib/explorer-copy";
import { useStaffCopy } from "@/lib/staff-copy";
import { Button, IconButton } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import type { OpenTicket } from "@/components/staff-ticket-row";
import { TicketCard } from "@/components/ticket-card";
import type { MoveTicket } from "@/components/ticket-row-action";
import { TicketStatusDot, TicketStatusMark } from "@/components/ticket-status-mark";
import { statusMeta } from "@/components/ticket-status";
import { cn } from "@/lib/utils";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import {
  BOARD_COLUMNS,
  reconcileColumns,
  settlePendingMoves,
  finishMove,
  observeMove,
  pendingMoveCount,
  highestTicketNumber,
  isNewArrival,
  isArrivalOpened,
  markArrivalOpened,
  takeUnannouncedArrivals,
  sortLane,
  statusChangeFromDrag,
  type LaneSort,
  type PendingMoves,
} from "@/lib/kanban-board";
import type { TicketStatus } from "@/lib/types";
import { useI18n } from "@/lib/i18n";

/** True while the bar under the marker is pinned to the top of the window. */
function useStuck(active: boolean) {
  const marker = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    if (!active || !marker.current) return;
    const observer = new IntersectionObserver(([entry]) => setStuck(!entry.isIntersecting && entry.boundingClientRect.top < 0));
    observer.observe(marker.current);
    return () => { observer.disconnect(); setStuck(false); };
  }, [active]);
  return { marker, stuck };
}

type LaneCounts = Partial<Record<TicketStatus, number>>;
type LanePage = { status: string; loadMore: (count: number) => void };
const compactStatusLabels: Partial<Record<TicketStatus, Partial<Record<"en" | "th", string>>>> = {
  acknowledged: { en: "Ack.", th: "รับเรื่อง" },
  in_progress: { th: "กำลังทำ" },
  waiting: { en: "Waiting", th: "รอข้อมูล" },
};

/**
 * The staff board.
 *
 * Columns are fixed to the five workflow states and cannot be reordered: each
 * column is declared `draggable={false}`, so dnd-kit registers it as a drop target
 * only and no sensor can pick it up, and no column drag handle is rendered. Cards
 * are dragged from their grip, which is the only drag activator; the drop is
 * applied locally first, then persisted with the ticket's expected version. A
 * rejected move removes its overlay; authoritative pages stay untouched.
 */
export function StaffBoard({ items, projectId, totals, pages, onSelect, onMoveCard, shownByLane, loadedByLane, chosenStatus, onChooseStatus, constrained, busy, visibleStatuses = BOARD_COLUMNS }: {
  items: TicketSummary[];
  visibleStatuses?: readonly TicketStatus[];
  projectId: Id<"projects">;
  totals: Partial<Record<TicketStatus, number>>;
  pages?: Record<TicketStatus, LanePage>;
  shownByLane?: LaneCounts;
  loadedByLane?: LaneCounts;
  chosenStatus: TicketStatus;
  onChooseStatus: (status: TicketStatus) => void;
  constrained: boolean;
  busy?: ReadonlySet<string>;
  onSelect: OpenTicket;
  onMoveCard: (item: TicketSummary, status: TicketStatus) => Promise<number | null>;
}) {
  const { t, language } = useI18n();
  const [initialHighest] = useState(() => highestTicketNumber(items));
  const [pending, setPending] = useState<PendingMoves<TicketSummary>>({});
  const columns = useMemo(() => reconcileColumns(projectId, items, constrained ? {} : pending), [projectId, items, pending, constrained]);
  const phone = useMediaQuery("(max-width: 639px)");
  const standardShortcuts = useMediaQuery("(min-width: 768px)");
  const c = useExplorerCopy();
  const s = useStaffCopy();
  const boardId = useId();
  const tabsRef = useRef<HTMLDivElement>(null);
  const [laneSort, setLaneSort] = useState<LaneSort>("newest");
  const [dragFrom, setDragFrom] = useState<TicketStatus | null>(null);
  const [openedRevision, setOpenedRevision] = useState(0);
  const [arrivalNotice, setArrivalNotice] = useState("");
  const viewportRef = useRef<HTMLDivElement>(null);
  // Below 1280px only the chosen lane renders, full width; the others leave the tab order.
  const wide = useMediaQuery("(min-width: 1280px)");
  const enableDrag = wide && visibleStatuses.length > 1;
  const chooser = !wide && visibleStatuses.length > 1;
  const { marker, stuck } = useStuck(chooser);
  const preferredStatus = visibleStatuses.includes(chosenStatus) ? chosenStatus : visibleStatuses[0];
  const [currentStatus, setCurrentStatus] = useState(preferredStatus);
  useEffect(() => { setCurrentStatus(preferredStatus); }, [preferredStatus]);
  const shownStatuses = chooser ? [visibleStatuses.includes(currentStatus) ? currentStatus : preferredStatus] : visibleStatuses;
  const laneCount = (status: TicketStatus) => shownByLane?.[status] ?? totals[status] ?? columns[status].length;
  const swipe = useRef<{ x: number; y: number } | null>(null);

  const draggedRef = useRef<TicketSummary | null>(null);
  const pendingRef = useRef(pending);
  const columnsRef = useRef(columns);
  useLayoutEffect(() => {
    pendingRef.current = pending;
    columnsRef.current = columns;
  });
  useEffect(() => {
    setPending(current => settlePendingMoves(projectId, items, current));
  }, [items, projectId, pending]);

  // Announce each newly observed arrival once per Project session; opened arrivals lose their marker.
  // Opening an arrival bumps openedRevision; reading it here makes the compiler recompute against the session-scoped set.
  const arrivals = items.filter(item => openedRevision >= 0 && isNewArrival(item, initialHighest) && !isArrivalOpened(projectId, item._id)).map(item => item._id);
  const arrivalKey = arrivals.join(",");
  useEffect(() => {
    const count = takeUnannouncedArrivals(projectId, arrivalKey ? arrivalKey.split(",") : []);
    if (count > 0) setArrivalNotice(s.arrivals(count));
  }, [arrivalKey, projectId, s]);
  const openTicket: OpenTicket = useStableAction((id, section) => {
    if (arrivals.includes(id)) { markArrivalOpened(projectId, id); setOpenedRevision(value => value + 1); }
    onSelect(id, section);
  });
  const statusOf = (id: UniqueIdentifier | undefined): TicketStatus | null => {
    if (id === undefined) return null;
    const key = String(id);
    if ((BOARD_COLUMNS as string[]).includes(key)) return key as TicketStatus;
    return BOARD_COLUMNS.find(status => columnsRef.current[status].some(row => row._id === key)) ?? null;
  };
  const referenceOf = (id: UniqueIdentifier) => {
    const row = BOARD_COLUMNS.flatMap(status => columnsRef.current[status]).find(item => item._id === String(id));
    return row ? formatTicketNumber(row.ticketNumber, row.projectKey) : t("ticket");
  };
  const statusName = (status: TicketStatus | null) => status ? t(statusMeta(status).labelKey) : "";
  const announcements: Announcements = {
    onDragStart: ({ active }) => s.dragStart(referenceOf(active.id), statusName(statusOf(active.id))),
    onDragOver: ({ active, over }) => { const status = statusOf(over?.id); return status ? s.dragOver(referenceOf(active.id), statusName(status)) : s.dragOutside(referenceOf(active.id)); },
    onDragEnd: ({ active, over }) => { const status = statusOf(over?.id); return status ? s.dragEnd(referenceOf(active.id), statusName(status)) : s.dragCancel(referenceOf(active.id)); },
    onDragCancel: ({ active }) => s.dragCancel(referenceOf(active.id)),
  };

  const chooseStatus = (status: TicketStatus) => {
    setCurrentStatus(status);
    onChooseStatus(status);
    // Keep the top of the chosen lane visible beneath the pinned chooser.
    const tabs = tabsRef.current;
    const region = viewportRef.current;
    if (tabs && region) {
      const offset = tabs.getBoundingClientRect().height;
      const top = region.getBoundingClientRect().top;
      if (top < offset) window.scrollTo({ top: window.scrollY + top - offset - 8, behavior: "instant" });
    }
  };

  const observe = useCallback((operationId: string, row: TicketSummary | null) => {
    setPending(current => {
      const next = observeMove(current, operationId, row);
      if (!row || next[row._id]?.operationId !== operationId || !next[row._id].observed) return next;
      if (row.lifecycle === "active" && visibleStatuses.includes(row.status)) return next;
      const remaining = { ...next };
      delete remaining[row._id];
      return remaining;
    });
  }, [visibleStatuses]);

  async function move(item: TicketSummary, status: TicketStatus) {
    // Filtered results are bounded by the current query. Only its subscription
    // can decide whether a moved Ticket still belongs in that result set.
    if (constrained) {
      await onMoveCard(item, status);
      return;
    }
    if (pendingRef.current[item._id] && !pendingRef.current[item._id].observed) return;
    if (pendingMoveCount(pendingRef.current) >= 10) {
      toast.info(t("pendingMoveLimit"));
      return;
    }
    const operationId = crypto.randomUUID();
    const entry = { operationId, ticket: item, target: status, retained: pendingRef.current[item._id]?.observed };
    pendingRef.current = { ...pendingRef.current, [item._id]: entry };
    setPending(pendingRef.current);
    const version = await onMoveCard(item, status);
    setPending(current => finishMove(current, item._id, operationId, version));
  }

  const moveCard: MoveTicket = useStableAction(move);

  const sortControl = <label className="ml-auto flex items-center gap-1.5 text-xs font-medium text-muted-foreground">{s.sort}
    <Select className="w-auto" value={laneSort} onChange={event => setLaneSort(event.target.value === "urgency" ? "urgency" : "newest")}>
      <option value="newest">{s.sortNewest}</option><option value="urgency">{s.sortUrgency}</option>
    </Select>
  </label>;
  // On a phone it has a row of its own, so it scrolls away and leaves the pinned bar to the lanes.
  const sortBelow = chooser && !standardShortcuts;

  return (
    <Kanban
      className="min-w-0"
      value={columns}
      onValueChange={() => undefined}
      getItemValue={(item) => item._id}
      accessibility={{ announcements, screenReaderInstructions: { draggable: s.dragInstructions } }}
      // Tickets only move between lanes, so drop where the pointer is.
      collisionDetection={pointerFirstCollision}
      onDragStart={(event) => {
        draggedRef.current = Object.values(columns).flat().find(row => row._id === event.active.id) ?? null;
        setDragFrom(draggedRef.current?.status ?? null);
      }}
      onDragCancel={() => { draggedRef.current = null; setDragFrom(null); }}
      onDragEnd={() => setDragFrom(null)}
      onMove={(meta) => {
        const status = statusChangeFromDrag(meta);
        const item = draggedRef.current;
        draggedRef.current = null;
        setDragFrom(null);
        if (item && status) void move(item, status);
      }}
    >
      <p role="status" aria-live="polite" className="sr-only">{arrivalNotice}</p>
      {Object.values(pending).map(entry => <MoveObservation key={entry.operationId} entry={entry} onObserve={observe} />)}
      {chooser && <div ref={marker} aria-hidden />}
      <div data-slot="board-bar" data-stuck={stuck || undefined} className={cn("flex flex-wrap items-center gap-2", sortBelow ? "mb-1" : "mb-3", chooser && "sticky top-0 z-10 -mx-1 px-1 py-1",
        stuck && "border-b bg-background")} ref={tabsRef}>
      {chooser && <Segmented fill stacked followFocus className="flex-[1_1_100%] md:flex-[1_1_auto]" label={t("boardStatusTabs")}
        controls={`${boardId}-lanes`} value={currentStatus} onChange={chooseStatus}
        options={visibleStatuses.map(status => {
          const meta = statusMeta(status);
          const label = t(meta.labelKey);
          const visibleLabel = (!standardShortcuts && compactStatusLabels[status]?.[language]) || label;
          const count = laneCount(status);
          // A shortened name starts with what shows, so voice control finds it, and then says it in full.
          return { value: status, label: visibleLabel, name: visibleLabel === label ? undefined : `${visibleLabel} ${count}, ${label}`, hint: label, icon: <TicketStatusDot status={status} />, count };
        })} />}
      {!sortBelow && sortControl}
      </div>
      {sortBelow && <div className="mb-2 flex">{sortControl}</div>}
      <div ref={viewportRef} id={`${boardId}-lanes`} className="min-w-0 max-w-full pb-3"
        role="region" aria-label={c.board}
        // A horizontal swipe still moves between lanes while one lane is shown.
        onTouchStart={chooser ? event => { const touch = event.touches[0]; swipe.current = { x: touch.clientX, y: touch.clientY }; } : undefined}
        onTouchEnd={chooser ? event => {
          const start = swipe.current; swipe.current = null;
          const touch = event.changedTouches[0];
          if (!start || !touch) return;
          const dx = touch.clientX - start.x;
          if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(touch.clientY - start.y) * 1.5) return;
          const index = visibleStatuses.indexOf(currentStatus) + (dx < 0 ? 1 : -1);
          if (index >= 0 && index < visibleStatuses.length) chooseStatus(visibleStatuses[index]);
        } : undefined}>
        <KanbanBoard
          className="items-stretch gap-0 grid-cols-[repeat(var(--lane-count),minmax(0,1fr))]"
          style={{ "--lane-count": shownStatuses.length } as CSSProperties}
        >
          {shownStatuses.map(status => (
            <BoardColumn
              key={status}
              id={`${boardId}-${status}`}
              status={status}
              items={sortLane(columns[status], laneSort)}
              arrivals={arrivals}
              dropTarget={dragFrom !== null && dragFrom !== status}
              // Until the list has the confirmed move, the next one would be ignored.
              saving={id => Boolean(pending[id] && !pending[id].observed)}
              onSelect={openTicket}
              onMoveCard={moveCard}
              total={totals[status]}
              shown={shownByLane?.[status]}
              loaded={loadedByLane?.[status]}
              busy={busy}
              page={pages?.[status]}
              draggable={enableDrag}
              directMoves={phone}
              named={chooser}
            />
          ))}
        </KanbanBoard>
      </div>
      <KanbanOverlay className="hidden lg:block">
        {({ value, variant }) => {
          if (variant === "column") return null;
          const dragged = BOARD_COLUMNS.flatMap((status) => columns[status]).find((item) => item._id === value);
          if (!dragged) return null;
          return (
            <div className="floating w-full rotate-1 rounded-lg">
              <TicketCard item={dragged} onSelect={() => undefined} />
            </div>
          );
        }}
      </KanbanOverlay>
    </Kanban>
  );
}

function BoardColumn({
  id,
  status,
  items,
  onSelect,
  onMoveCard,
  draggable,
  directMoves,
  total,
  shown,
  loaded,
  busy,
  page,
  arrivals,
  dropTarget,
  saving,
  named,
}: {
  id: string;
  status: TicketStatus;
  items: TicketSummary[];
  onSelect: OpenTicket;
  onMoveCard: MoveTicket;
  /** Direct status actions are available even when the drag handle is hidden. */
  draggable: boolean;
  directMoves: boolean;
  total?: number;
  shown?: number;
  loaded?: number;
  busy?: ReadonlySet<string>;
  page?: LanePage;
  arrivals: readonly string[];
  dropTarget: boolean;
  saving: (id: string) => boolean;
  /** The tabs above already show this lane's name and count. */
  named: boolean;
}) {
  const { t } = useI18n();
  const meta = statusMeta(status);
  const label = t(meta.labelKey);
  const count = shown ?? total ?? items.length;
  const c = useExplorerCopy();
  const s = useStaffCopy();
  const loadingMore = page?.status === "LoadingMore";

  return (
    <KanbanColumn id={id} value={status} draggable={false} className="relative min-w-0 snap-start border-s px-2 first:border-s-0 first:ps-0 last:pe-0">
      <div className={cn("flex min-h-9 items-center gap-2 px-1", named && "sr-only")}>
        <h2 className="min-w-0 [overflow-wrap:anywhere]"><TicketStatusMark status={status} label={label} className="font-semibold" /></h2>
        <span role="img" className="text-xs tabular-nums text-muted-foreground" aria-label={t("boardColumnCards", { count, status: label })}>{count}</span>
      </div>
      <KanbanColumnContent value={status} className="min-h-32 divide-y">
        {shown !== undefined && loaded !== undefined && <p className="text-xs text-muted-foreground">
          {c.matching(shown, loaded)}{total !== undefined && ` · ${c.laneTotal(total)}`}
        </p>}
        {items.length === 0 ? (
          <div className={cn("grid min-h-24 place-items-center p-3 text-center text-control text-muted-foreground",
            draggable && dropTarget && "rounded-lg border border-dashed border-primary font-medium text-primary")}>
            {draggable && dropTarget ? s.dropHere(label) : shown === undefined ? s.emptyLane(label) : c.loadedEmpty}
          </div>
        ) : (
          items.map(item => <LaneTicket key={item._id} item={item} arrived={arrivals.includes(item._id)} draggable={draggable} directMoves={directMoves}
            busy={Boolean(busy?.has(item._id) || saving(item._id))} onSelect={onSelect} onMove={onMoveCard} />)
        )}
        {page && (page.status === "CanLoadMore" || loadingMore) ? <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" busy={loadingMore} onClick={() => page.loadMore(20)}>{loadingMore ? s.loadingOlder : t("loadOlder")}</Button>
          {total !== undefined && <span className="text-xs tabular-nums text-muted-foreground">{s.laneLoaded(items.length, total)}</span>}
        </div> : null}
      </KanbanColumnContent>
    </KanbanColumn>
  );
}

/** One Ticket in a lane. Its props stay the same until the Ticket itself changes, so a long lane is not drawn again for one move. */
function LaneTicket({ item, arrived, busy, draggable, directMoves, onSelect, onMove }: {
  item: TicketSummary;
  arrived: boolean;
  busy: boolean;
  draggable: boolean;
  directMoves: boolean;
  onSelect: OpenTicket;
  onMove: MoveTicket;
}) {
  const { t } = useI18n();
  const card = (handle?: ReactNode) => <>
    {arrived && <p className="mb-1 text-xs text-muted-foreground">{t("liveArrival")}</p>}
    <TicketCard item={item} directMoves={directMoves} onSelect={onSelect} busy={busy} onMove={onMove} handle={handle} />
  </>;
  // One lane at a time has nowhere to drag to.
  if (!draggable) return <div className={cn(busy && "opacity-50")}>{card()}</div>;
  return <KanbanItem value={item._id} disabled={busy}>
    {card(<KanbanItemHandle render={props => <IconButton {...props} size="sm" aria-disabled={busy || undefined}
      className="cursor-grab touch-none text-muted-foreground hover:bg-transparent hover:text-foreground active:cursor-grabbing aria-disabled:cursor-progress"
      label={t("dragTicket", { ticket: formatTicketNumber(item.ticketNumber, item.projectKey) })}><GripVertical aria-hidden /></IconButton>} />)}
  </KanbanItem>;
}

function MoveObservation({ entry, onObserve }: {
  entry: PendingMoves<TicketSummary>[string];
  onObserve: (operationId: string, row: TicketSummary | null) => void;
}) {
  const row = useSelectedTicket(entry.ticket._id);
  useEffect(() => {
    if (row === undefined) return;
    if (!row) { onObserve(entry.operationId, null); return; }
    const { description, media, annotations, _creationTime: _time, origin: _origin, createdVia: _via, ...summary } = row;
    onObserve(entry.operationId, { ...summary, urgencyScore: row.urgencyScore, archivedAt: row.archivedAt,
      excerpt: Array.from(description).slice(0, 200).join(""),
      mediaCount: media.length, annotationCount: annotations.filter(annotation => annotation.deletedAt === undefined).length });
  }, [row, entry.operationId, entry.resultVersion, onObserve]);
  return null;
}
