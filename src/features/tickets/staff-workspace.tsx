import { useConnectionsAvailable, useT3Proof } from "@/features/t3/adapters/connection";
import { TicketInbox } from "./ticket-inbox";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import { Archive, ArrowLeft, Plus } from "lucide-react";
import { toast } from "sonner";
import type { Id } from "@convex/_generated/dataModel";
import type { TicketSummary } from "../../../shared/ticket-contracts";
import { useRoutingSettings } from "@/features/routing/adapters/convex";
import { useRoutingCopy } from "@/features/routing/routing-copy";
import { ShopChip, ShopDialog } from "@/features/shop/shop-entry";
import { defaultStaffView, isPhone } from "@/app/workspace-plan";
import { NoProjects, useCurrentProject } from "@/components/project-controls";
import { NewProjectDialog } from "@/components/project-dialogs";
import { preloadStaffBoard, TicketExplorer, TicketFilterFields, useTicketFilterRules } from "@/components/ticket-explorer";
import { TicketFilterPopover } from "@/components/ticket-filter-popover";
import { statuses } from "@/components/ticket-status";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Loading } from "@/components/ui/loading";
import { Notice } from "@/components/ui/notice";
import { Select } from "@/components/ui/select";
import { useMediaQuery } from "@/lib/use-media-query";
import { useStableAction } from "@/lib/use-stable-action";
import { useExplorerCopy } from "@/lib/explorer-copy";
import { useStaffCopy } from "@/lib/staff-copy";
import { useStepCopy } from "@/lib/step-copy";
import { openAndDone, type LaneSort } from "@/lib/kanban-board";
import type { TicketStatus } from "@/lib/types";
import { localizeError, useI18n } from "@/lib/i18n";
import { TicketSearchInput } from "./ticket-search-input";
import { queueNeighbors } from "@/lib/staff-ticket-queue";
import { useTicketCapabilities, useTicketTags, useWorkspaceTicket } from "./adapter";
import { useArrivals, useStaffNames } from "./adapters/staff";
import { lazyWithPreload } from "@/lib/lazy-with-preload";
import { MAX_TICKED } from "@/components/ticket-tick";
import type { ExplorerSort } from "@/lib/ticket-explorer";
import type { ListSort } from "./list-reads";
import { useStaffTickets } from "./lane-adapter";
import { SubmitTicket } from "./staff-composer";
import { StaffTicketDialog } from "./staff-ticket-dialog";
import { preloadTicketDetail } from "./ticket-detail-panel";
import { DraftStrip, preloadComposer, preloadComposerFiles } from "./ticket-composer-lazy";
import { useComposer } from "./use-composer";
import { useTicketOperations } from "./use-ticket-operations";
import { currentNotices } from "./operation-notices";
import { TicketOperationFailure } from "./operations";
import { useFreshTicket } from "./adapters/fresh-ticket-status";
import { focusQuietly, ticketTrigger, watchRow } from "./list-focus";
import { useHeldReplies } from "./reply-drafts";
import { finishHeldActions } from "@/lib/held-action";
import { formatTicketNumber } from "../../../shared/ticket-numbers";
import { closedTicket, useWorkspaceNavigation, type ListView } from "./use-workspace-navigation";
import { StaffViewSwitcher, StaffWorkspaceNavigation, type ProjectTool } from "./staff-workspace-navigation";
import { useTicketStatusMoves } from "./use-ticket-status-moves";
import { useHasVersions } from "@/features/news/adapters/convex";
import { clearClosingDrafts, preloadCloseSheet, useCloseSheet } from "./use-close-sheet";
import { useReadLineChat } from "./adapters/closing";
import type { Closing } from "../../../shared/ticket-closing";
import { SavedSearchMenu } from "./saved-search-menu";
import { clearSavedSearches } from "./saved-searches";
import { cn } from "@/lib/utils";

const StaffReports = lazy(() => import("@/features/reports/staff-reports").then(module => ({ default: module.StaffReports })));
const NewsPage = lazy(() => import("@/features/news/news-page").then(module => ({ default: module.NewsPage })));
const ReadyAnswersDialog = lazy(() => import("@/features/line/ready-answers-dialog").then(module => ({ default: module.ReadyAnswersDialog })));
const LineSettings = lazy(() => import("@/features/line/line-settings").then(module => ({ default: module.LineSettings })));
const ConnectT3Code = lazy(() => import("@/features/t3/connect-t3-code").then(module => ({ default: module.ConnectT3Code })));
const RoutingWorkspace = lazy(() => import("@/features/routing/routing-workspace").then(module => ({ default: module.RoutingWorkspace })));
const StaffHealth = lazy(() => import("@/features/operations/staff-health").then(module => ({ default: module.StaffHealth })));
const TodayView = lazyWithPreload(() => import("./today-view").then(module => module.TodayView));
const TickBar = lazy(() => import("./tick-bar").then(module => ({ default: module.TickBar })));
const FileDrop = lazy(() => import("./file-drop").then(module => ({ default: module.FileDrop })));
const PageViewer = lazy(() => import("@/features/pages/page-viewer").then(module => ({ default: module.PageViewer })));
const KindFilterField = lazy(() => import("@/features/quotes/staff-list").then(module => ({ default: module.KindFilterField })));
const Customers = lazy(() => import("@/features/customers/screens").then(module => ({ default: module.CustomersDialog })));
const CustomerFilter = lazy(() => import("@/features/customers/screens").then(module => ({ default: module.CustomerFilter })));
const CustomerInList = lazy(() => import("@/features/customers/screens").then(module => ({ default: module.CustomerInList })));
const TeamAdministration = lazy(() => import("@/components/account-dialogs").then(module => ({ default: module.TeamAdministration })));

type TicketId = Id<"tickets">;
const emptyTickets: TicketSummary[] = [];

/** How the Table's sorting reads on the server. Title, status and tags have no index there. */
function tableOrder({ field, direction }: ExplorerSort): ListSort {
  const reverse = direction === "asc" ? { reverse: true } : {};
  return field === "urgencyScore" ? { sort: "queue", ...reverse } : field === "updatedAt" ? { sort: "updated", ...reverse }
    : field === "createdAt" || field === "ticketNumber" ? { sort: "number", ...reverse } : { sort: "number" };
}

/** Anybody of the staff, to list what they have. It asks for the names only while the filters are open. */
function PersonOptions({ chosen }: { chosen?: string }) {
  const staffCopy = useStaffCopy(), people = useStaffNames();
  // Somebody who is no longer active can still hold Tickets, and Today's team leads to them.
  const gone = people && chosen && chosen !== "mine" && chosen !== "unassigned" && !people.some(person => !person.me && person.staffId === chosen);
  return <>{people?.filter(person => !person.me).map(person => <option key={person.staffId} value={person.staffId}>{person.name}</option>)}
    {gone && <option value={chosen}>{staffCopy.otherPerson}</option>}</>;
}

// Mount the full tag subscription with the open panel, including its portal lifetime.
function StaffFilterFields(props: ComponentProps<typeof TicketFilterFields>) {
  const allTags = useTicketTags();
  return <TicketFilterFields {...props} tags={allTags ?? props.tags} />;
}

export function StaffWorkspace({ viewer, onLogout, t3Settings = false, onT3Settings, lineSettings, onLineSettings, shop = false, onShop }: {
  viewer: { staffId: string; name: string; email: string; role: "owner" | "staff" };
  onLogout: () => Promise<void>;
  /** The mounted T3 Settings route (APP_PATHS.staffT3Settings). */
  t3Settings?: boolean;
  onT3Settings?: (open: boolean) => void;
  lineSettings?: { bot?: string };
  onLineSettings?: (open: boolean, bot?: string) => void;
  /** The mounted shop route (APP_PATHS.staffShop). */
  shop?: boolean;
  onShop?: (open: boolean) => void;
}) {
  const owner = viewer.role === "owner";
  const { t, language } = useI18n();
  const copy = useExplorerCopy();
  const staffCopy = useStaffCopy();
  const routingCopy = useRoutingCopy();
  // Initial viewport chooses the default. Rotating a phone keeps the staff member in the same view.
  const [defaultView] = useState(() => defaultStaffView(isPhone()));
  const nav = useWorkspaceNavigation("staff", defaultView);
  const { projects, current: project, select: selectProject } = useCurrentProject(nav.project, nav.selectProject);
  const heldReplies = useHeldReplies();
  // Saved searches never outlive the signed-in session that made them.
  const composer = useComposer(project, async () => { clearSavedSearches(); clearClosingDrafts(); await onLogout(); });
  async function signOut() {
    // What did not go keeps the session, so it can be sent again. Its form or a toast says why.
    if (!await finishHeldActions()) return;
    if (heldReplies.anyUnsent() && !await ask({ title: staffCopy.unsentTitle, description: staffCopy.unsentBody, confirmLabel: t("signOut") })) return;
    await composer.signOut();
  }
  // New Ticket shows only when the composer can open: a current Project or a kept draft.
  const canCompose = Boolean(project || composer.owner);
  const composerLabel = composer.foreignDraft
    ? (language === "th" ? "ทำฉบับร่างต่อ" : "Continue draft")
    : t(composer.hasDraft ? "resumeTicket" : "newTicket");
  const operations = useTicketOperations();
  const readTicket = useFreshTicket();
  // Media, retention health and Project creation stay closed in a named pilot.
  const capabilities = useTicketCapabilities();
  const legacyToolsEnabled = capabilities?.mediaEnabled === true;
  const lineEnabled = capabilities?.lineEnabled === true;
  const requestT3Proof = useT3Proof();
  const t3Available = useConnectionsAvailable();
  const [tool, setTool] = useState<ProjectTool | null>(null);
  // The customer whose page opens instead of their list.
  const [shownCustomer, setShownCustomer] = useState<string>();
  const showCustomer = (id?: string) => { setShownCustomer(id); setTool("members"); };
  const desktop = useMediaQuery("(min-width: 1024px)");
  const [restoring, setRestoring] = useState<Set<string>>(() => new Set());
  const inFlight = useRef(new Set<string>());
  const moves = useTicketStatusMoves(project?._id, operations.status);
  const stepCopy = useStepCopy();
  const { ask, prompt: resolvePrompt } = useConfirm();
  const closeSheet = useCloseSheet();
  const readLineChat = useReadLineChat();
  const hasVersions = useHasVersions(project?._id);
  /** Sends a reply that has to go first, then returns the Ticket as that left it. Throws when either did not work. */
  async function afterHeldReply<Shown extends Pick<TicketSummary, "_id" | "projectId" | "version">>(shown: Shown, closing: boolean) {
    const version = await heldReplies.sendBefore(shown._id, shown.version, closing);
    if (version === undefined) return shown;
    // Without this look the question that just went would be missing from what the change ends.
    const fresh = await readTicket(shown.projectId, shown._id);
    if (!fresh) throw new Error("TICKET_UNAVAILABLE");
    return { ...shown, ...fresh, version };
  }
  /** Every way to resolve a Ticket passes here, so work that is left is never closed by accident. */
  async function moveItem(shown: Parameters<typeof moves.moveItem>[0] & Pick<TicketSummary, "status" | "steps" | "needs"> & { hasCustomerOwner?: boolean; lineLinked?: boolean }, status: TicketStatus,
    /** What the customer reads, where it was typed already, so no sheet asks for it. */
    words?: Closing) {
    const { needs } = shown;
    if (status === "in_progress" && needs && shown.status !== "done" && shown.status !== "in_progress") {
      const reference = formatTicketNumber(shown.ticketNumber, shown.projectKey);
      void import("@/features/quotes/staff-list").then(module => module.startBlocked(reference, needs, language,
        nav.ticket === shown._id ? {} : { open: () => onSelect(shown._id) }));
      return null;
    }
    let item: typeof shown;
    const live = currentNotices();
    // The reply may ask something, and a resolved Ticket takes none.
    try { item = await afterHeldReply(shown, status === "done"); }
    catch (error) {
      // The reply's form, or a toast without it, says already why it did not go.
      if (live() && !heldReplies.didNotGo(shown._id)) toast.error(`${formatTicketNumber(shown.ticketNumber, shown.projectKey)} · ${localizeError(error, t)}`);
      return null;
    }
    if (item !== shown && item.status === status) return null;
    const left = item.steps ? item.steps.total - item.steps.done : 0;
    const unanswered = item.openAsks?.reduce((total, asked) => total + asked.questionCount, 0) ?? 0;
    const reference = formatTicketNumber(item.ticketNumber, item.projectKey);
    // Somebody outside sees it: a customer in the app, or a LINE group. Only a Ticket that came from a chat
    // has to be asked about, so no other resolve waits. When the question fails, ask the person.
    const seenOutside = status === "done" && !words && (item.hasCustomerOwner === true
      || item.lineLinked === true && lineEnabled && Boolean(await readLineChat(item._id).catch(() => true)));
    let closing: Closing | undefined, fixedIn: string | undefined;
    // Another Project is open by now, and these questions are not about it.
    // With nobody outside, a Project that names versions still asks which one.
    // With the words there already, the sheet asks for the version alone.
    const versionOnly = status === "done" && !seenOutside && hasVersions;
    if (seenOutside || versionOnly) {
      const answer = live() ? await closeSheet.ask({ ticketId: item._id, reference, unanswered, left, hasCustomer: item.hasCustomerOwner === true, versionOnly }) : null;
      if (!answer || !live()) return null;
      ({ closing, fixedIn } = answer);
    } else if (status === "done" && (left > 0 || unanswered > 0) && (!live() || !await ask({
      title: unanswered ? staffCopy.unansweredTitle(unanswered) : stepCopy.leftTitle(left),
      description: unanswered ? [staffCopy.unansweredBody(reference), left > 0 && stepCopy.leftTitle(left)].filter(Boolean).join(" ") : stepCopy.leftHint(reference),
      confirmLabel: stepCopy.leftConfirm, confirmVariant: "default" }))) return null;
    const version = await moves.moveItem(item, status, live, closing ?? words, fixedIn);
    if (version !== null && status === "done") closeSheet.resolved(item._id);
    return version;
  }
  /** A change made in the list keeps the keyboard's place there when it takes the row away. */
  const watched = useRef<ReturnType<typeof watchRow> | null>(null);
  useEffect(() => { if (watched.current?.()) watched.current = null; });
  async function fromList<Done>(id: TicketId, change: () => Promise<Done>) {
    const watch = watched.current = watchRow(id);
    try { return await change(); }
    // The list can follow the confirmed write a moment later.
    finally { setTimeout(() => { if (watched.current === watch) watched.current = null; }, 1000); }
  }
  const busy = useMemo(() => new Set([...moves.busy, ...restoring]), [moves.busy, restoring]);
  // The signed-in staff viewer and active Project list already gate routing navigation.
  // The routing panel and assignment editor subscribe to the full settings when used.
  // The notice that a reminder in the inbox opened the LINE page for.
  const [lateNotice, setLateNotice] = useState<string>();
  const routing = useRoutingSettings(tool === "routing" ? project?._id : undefined);
  const mayCloseRouting = useRef<() => Promise<boolean>>(null);
  // The T3 tool is a route, so the signed kit's settingsUrl opens it directly.
  const openTool = (next: ProjectTool) => {
    if (next === "t3") onT3Settings?.(true);
    else if (next === "line") { setLateNotice(undefined); onLineSettings?.(true); }
    else if (next === "health") nav.setHealth(true);
    else if (next === "members") showCustomer();
    else setTool(next);
  };
  const projectViews = useRef(new Map<string, ListView>());
  // Somebody on Today stays there in another Project.
  const otherProjectView = nav.listView === "today" ? "today" : defaultView;
  const chooseProject = (key: string) => {
    if (project) projectViews.current.set(project.key, nav.listView);
    selectProject(key, projectViews.current.get(key) ?? otherProjectView);
  };
  const focusSource = useRef<HTMLElement | null>(null);
  const returnPoint = useRef<{ project: string; id: TicketId; scroll: number } | null>(null);
  const exactProject = project && nav.project === project.key;
  const scopedQuery = exactProject ? nav.query : "";
  const [searchInput, setSearchInput] = useState(scopedQuery);
  const [searchRestore, setSearchRestore] = useState(0);
  const searchInputValue = useRef(scopedQuery);
  const updateSearchInput = useCallback((value: string) => {
    searchInputValue.current = value;
    setSearchInput(value);
  }, []);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useLayoutEffect(() => {
    // A route can restore a different query. A local debounce committing the
    // current input should leave a phone search the user closed collapsed.
    if (scopedQuery.trim() && scopedQuery !== searchInputValue.current) setSearchRestore(version => version + 1);
    updateSearchInput(scopedQuery);
    return () => clearTimeout(searchTimer.current);
  }, [nav.locationKey, scopedQuery, project?._id, updateSearchInput]);
  const commitSearch = nav.setQuery;
  const typeSearch = (value: string) => {
    updateSearchInput(value);
    clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => commitSearch(value, nav.locationKey), 300);
  };
  const clearSearch = () => {
    clearTimeout(searchTimer.current);
    updateSearchInput("");
    if (scopedQuery) commitSearch("");
  };
  const withSearch = (action: () => void) => {
    clearTimeout(searchTimer.current);
    nav.withQuery(searchInput, action);
  };
  /** Opens the archive or the open list. The button that did it is gone by then, so the focus goes to the title. */
  const showList = (next: "archive" | undefined) => withSearch(() => {
    void nav.setFilter(next);
    requestAnimationFrame(() => document.getElementById("staff-results-heading")?.focus());
  });
  const discardDraft = () => {
    composer.discard();
    requestAnimationFrame(() => document.getElementById("staff-new-ticket")?.focus());
  };
  const query = scopedQuery.trim();
  const filter = nav.filter;
  const showArchived = filter === "archive";
  // A search and the Archive are lists, also for somebody who came from Today.
  const onToday = nav.listView === "today" && !query && !showArchived;
  // The first screen of most staff: fetched while the workspace asks its first questions.
  useState(() => { if (nav.listView === "today") void TodayView.preload(); });
  const chosenView = (nav.listView === "today" ? defaultView : nav.listView) as Exclude<ListView, "today">;
  const listView = showArchived && chosenView === "board" ? "table" : chosenView;
  const assignmentFilter = !showArchived && project ? nav.assignment : undefined;
  const { customer } = nav;
  // Another customer is another list, so an open Ticket closes. Today is about who has to act, not about one customer.
  const chooseCustomer = (id?: string) => withSearch(() => {
    void nav.change(search => ({ ...search, ...closedTicket, customer: id, lane: undefined, view: id && search.view === "today" ? undefined : search.view }));
  });
  const rules = useTicketFilterRules(project?._id ?? "");
  const [laneSort, setLaneSort] = useState<LaneSort>("newest");
  const [tableSort, setTableSort] = useState<ExplorerSort>({ field: "createdAt", direction: "desc" });
  const data = useStaffTickets(exactProject ? project._id : undefined, onToday ? "today" : listView, filter, query, {
    assignment: assignmentFilter, customer, rules: rules.condition,
    order: listView === "table" ? tableOrder(tableSort) : listView === "board" && laneSort !== "urgency" ? { sort: "number" } : { sort: "queue" },
  });
  const [arrivalsAfter, setArrivalsAfter] = useState<number>();
  const arrivals = useArrivals(exactProject ? project._id : undefined, arrivalsAfter);
  const listed = Boolean(project) && !data.loading;
  // Ticked Tickets belong to the list they were ticked in.
  const tickScope = `${project?.key}/${listView}/${filter}/${assignmentFilter ?? ""}/${customer ?? ""}/${query}/${JSON.stringify(rules.condition ?? null)}`;
  const [ticking, setTicking] = useState<{ scope: string; ticked: ReadonlyMap<string, TicketSummary> }>({ scope: tickScope, ticked: new Map() });
  if (ticking.scope !== tickScope) setTicking({ scope: tickScope, ticked: new Map() });
  const ticked = ticking.ticked;
  const keepTicks = (rows: TicketSummary[]) => setTicking(last => ({ ...last, ticked: new Map(rows.map(row => [row._id, row])) }));
  const toggleTick = useStableAction((item: TicketSummary) => setTicking(last => {
    const next = new Map(last.ticked);
    if (!next.delete(item._id) && next.size < MAX_TICKED) next.set(item._id, item);
    return { ...last, ticked: next };
  }));
  const ticks = useMemo(() => showArchived || onToday || listView === "board" || nav.view === "focus" ? undefined : { ticked, toggle: toggleTick },
    [showArchived, onToday, listView, nav.view, ticked, toggleTick]);
  // The latest row of each, as somebody else may have changed it since it was ticked.
  const tickedItems = () => [...ticked.values()].map(picked => data.items.find(row => row._id === picked._id) ?? picked);
  useEffect(() => {
    // What is on screen comes first: on a slow line a Ticket's code must not compete with
    // the board's, or with the file section of a New Ticket window that is already open.
    if (listed) void Promise.all([listView === "board" && preloadStaffBoard(), composer.open && preloadComposerFiles()]).then(preloadTicketDetail).then(preloadComposer).then(preloadCloseSheet);
  }, [listed, listView, composer.open]);
  const laneSortSelect = <Select value={laneSort} onChange={event => setLaneSort(event.target.value === "urgency" ? "urgency" : "newest")}>
    <option value="newest">{staffCopy.sortNewest}</option><option value="urgency">{staffCopy.sortUrgency}</option>
  </Select>;
  const totals = data.totals ? openAndDone(data.totals) : null;
  const tags = useMemo(() => Array.from(new Map(data.items.flatMap(item => item.tags.map(tag => [tag._id, tag] as const))).values()), [data.items]);
  // Archive has no status or assignment scope; its customer, filter rules and shortcut still apply.
  const filterCount = rules.count + Number(customer !== undefined) + (showArchived ? 0 : Number(filter !== nav.defaultFilter) + Number(nav.assignment !== undefined));
  const clearFilters = () => {
    rules.reset();
    withSearch(() => { void nav.resetFilters(); });
  };
  // The button of an empty list goes with the empty list, so focus moves to the heading above it.
  const leaveEmpty = (clear: () => void) => () => {
    clear();
    requestAnimationFrame(() => document.getElementById("staff-results-heading")?.focus());
  };
  const ticket = project && (!nav.project || nav.project === project.key) ? nav.ticket : null;
  const selected = useWorkspaceTicket(ticket, project?._id);
  const selectedId = selected?._id ?? null;
  const [order, setOrder] = useState<TicketId[]>([]);
  const snapshot = useRef<TicketId[]>([]);
  const currentOrder = useRef<TicketId[]>([]);
  const orderChanged = useCallback((ids: TicketId[]) => {
    currentOrder.current = ids;
    setOrder(last => last.length === ids.length && last.every((id, i) => id === ids[i]) ? last : ids);
  }, []);
  useEffect(() => {
    if (selectedId && !snapshot.current.includes(selectedId) && order.includes(selectedId)) snapshot.current = order;
  }, [selectedId, order]);
  const { previous, next } = queueNeighbors(selectedId, order, snapshot.current);
  const onSelect = (id: TicketId, section?: "media" | "reply", note?: string) => {
    focusSource.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (project) returnPoint.current = { project: project.key, id, scroll: window.scrollY };
    snapshot.current = currentOrder.current;
    withSearch(() => { void nav.openTicket(id, section, undefined, note); });
  };
  const focusFirst = (id: TicketId) => {
    snapshot.current = currentOrder.current;
    nav.changeTicket(id);
  };
  const lastSelection = useRef(ticket);
  useEffect(() => {
    const wasOpen = lastSelection.current;
    lastSelection.current = ticket;
    if (!wasOpen || ticket) return;
    const frame = requestAnimationFrame(() => {
      const results = document.getElementById("staff-ticket-results");
      const point = returnPoint.current;
      returnPoint.current = null;
      const active = document.activeElement;
      const sameProject = point?.project === project?.key;
      const source = sameProject ? focusSource.current : null;
      // A status change can replace the opener while the dialog is up. In that
      // case the dialog may first return focus to a generic Board control.
      const boardFallback = listView === "board" && sameProject && source && !source.isConnected &&
        active && results?.contains(active) && !active.closest("[data-ticket-id]");
      if (!boardFallback && active && active !== results && active !== document.body && active !== document.documentElement && active !== focusSource.current) return;
      const neighbors = point && sameProject ? queueNeighbors(point.id, currentOrder.current, snapshot.current) : {};
      const target = source?.isConnected && source.getClientRects().length ? source
        : ticketTrigger(sameProject ? point?.id : undefined) ?? ticketTrigger(neighbors.next) ?? ticketTrigger(neighbors.previous) ?? results;
      if (point && sameProject) window.scrollTo(0, point.scroll);
      if (target === results) results?.focus({ preventScroll: true });
      else focusQuietly(target);
    });
    return () => cancelAnimationFrame(frame);
  }, [ticket, project?.key, listView]);

  /** Resolves true only once the restore is confirmed, so callers keep the Ticket open otherwise. */
  async function restoreItem(id: TicketId): Promise<boolean> {
    const item = data.items.find(row => row._id === id) ?? (selected?._id === id ? selected : null);
    if (!item || busy.has(id) || inFlight.current.has(id)) return false;
    inFlight.current.add(id);
    setRestoring(new Set(inFlight.current));
    // The fallback below toasts directly, so it needs the same check as the operation's own notice.
    const live = currentNotices();
    try { await operations.restore(item); return true; }
    catch (error) {
      // A conflict or rejection is reported; the row's live subscription carries the latest version.
      if (!(error instanceof TicketOperationFailure) || error.disposition !== "unknown") throw error;
      // Absence from the archive cannot tell restore, purge claim and lost access apart, so read the Ticket by ID.
      const reference = formatTicketNumber(item.ticketNumber, item.projectKey);
      const current = await readTicket(item.projectId, item._id).catch(() => undefined);
      const quiet = !live();
      if (current?.lifecycle === "active") { if (!quiet) toast.success(staffCopy.restoreConfirmed(reference)); return true; }
      if (quiet) return false;
      if (current?.lifecycle === "archived") toast.info(staffCopy.restoreStillArchived(reference));
      else toast.error(staffCopy.restoreUnresolved(reference));
      return false;
    }
    finally { inFlight.current.delete(id); setRestoring(new Set(inFlight.current)); }
  }
  // The rows of a long list keep these, so typing a search or opening a Ticket does not draw every row again.
  const selectFromList = useStableAction(onSelect);
  const moveFromList = useStableAction((item: TicketSummary, status: TicketStatus) => fromList(item._id, () => moveItem(item, status)));
  const restoreFromList = useStableAction((id: TicketId) => { void fromList(id, () => restoreItem(id)).catch(error => toast.error(localizeError(error, t))); });
  async function archiveItem(id: TicketId) {
    if (!selected || selected._id !== id) return;
    const live = currentNotices();
    await operations.archive(await afterHeldReply(selected, true), false, live);
  }
  // A form can close and open again while it sends, and the Project can change meanwhile, so the end asks where the person is now.
  // The form tells its own Project, which the draft no longer has by then.
  const afterSubmit = useRef<(id?: TicketId, draftProject?: typeof composer.project) => void>(() => {});
  afterSubmit.current = (id, draftProject) => {
    composer.complete();
    if (draftProject && draftProject.key !== project?.key) {
      if (project) projectViews.current.set(project.key, nav.listView);
      if (id) nav.openTicket(id, undefined, { key: draftProject.key, view: projectViews.current.get(draftProject.key) ?? otherProjectView });
      else chooseProject(draftProject.key);
    } else if (id) onSelect(id);
  };

  const firstSteps = <div className="flex flex-wrap justify-center gap-2">
    {canCompose && <Button type="button" onClick={composer.show}>{composerLabel}</Button>}
    {owner && <Button type="button" variant="outline" onClick={() => showCustomer()}>{staffCopy.inviteCustomer}</Button>}
  </div>;

  const inlineDetail = listView === "queue" && !onToday;
  const split = inlineDetail && Boolean(ticket);
  const single = nav.view === "focus" && split;
  const skipTarget = split && (!desktop || single) ? "staff-ticket-detail" : project ? "staff-results-heading" : "staff-ticket-results";
  const toolLoading = <Loading />;
  const detail = <StaffTicketDialog ticket={selected} onShowCustomer={showCustomer} ticketId={ticket} onClose={nav.closeTicket} inline={inlineDetail} focusMode={nav.view === "focus"}
    inResults={selectedId && !data.loading ? order.includes(selectedId) : undefined}
    onToggleFocus={nav.view === "focus" ? nav.leaveFocus : nav.enterFocus}
    statusRecovery={selectedId ? moves.recoveryFor(selectedId) : null} statusBusy={Boolean(selected && busy.has(selected._id))}
    onOpenTicket={nav.changeTicket} onPrevious={previous ? () => nav.changeTicket(previous) : undefined} onNext={next ? () => nav.changeTicket(next) : undefined}
    initialSection={nav.section} note={nav.note} onMove={(_id, status) => { if (selected) void moveItem(selected, status); }} onArchive={archiveItem} onRestore={restoreItem}
    onResolve={async words => selected !== null && selected !== undefined && await moveItem(selected, "done", words) !== null}
    onOpenPage={nav.openPage} overlay={selected && nav.page && <Suspense fallback={null}>
      <PageViewer key={nav.page} ticket={selected} staff pageId={nav.page as Id<"ticketPages">} step={nav.step} back={staffCopy.backToTicket} onClose={nav.closePage} />
    </Suspense>} />;

  return <main className="min-h-screen">
    <Suspense><FileDrop /></Suspense>
    <a href={`#${skipTarget}`} className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-background focus:p-3 focus:ring-2" onClick={event => {
      event.preventDefault();
      const target = document.getElementById(skipTarget);
      (target?.querySelector<HTMLElement>("h2") ?? target)?.focus();
    }}>{t("queueSkip")}</a>
    <div className={single ? "mx-auto max-w-4xl max-sm:px-3" : "mx-auto max-w-[100rem] px-3 sm:px-5 xl:px-7"}>
      <div className={single ? "hidden" : "contents"}>
      <StaffWorkspaceNavigation shop={<ShopChip onOpen={() => onShop?.(true)} />} inbox={project && <TicketInbox key={project._id} projectId={project._id} projectKey={project.key} openTicket={onSelect} openNotice={id => { setLateNotice(id); onLineSettings?.(true); }} openReports={() => setTool("reports")} />} projects={projects} current={project} archived={showArchived} hideOnPhone={split}
        search={exactProject && <div className="flex min-w-0 items-center gap-1">
          <TicketSearchInput className="min-w-0 flex-1" label={staffCopy.searchLabel(project.key)} value={searchInput} onChange={typeSearch} onClear={clearSearch} />
          <SavedSearchMenu key={project._id} staffId={viewer.staffId} projectId={project._id} projectKey={project.key} query={searchInput} archived={showArchived} onRestore={saved => {
            clearTimeout(searchTimer.current);
            updateSearchInput(saved.query);
            nav.withQuery(saved.query, () => { if (saved.archived !== showArchived) void nav.setFilter(saved.archived ? "archive" : undefined); }, true);
          }} />
        </div>}
        searchQuery={searchInput} searchRestore={searchRestore}
        newTicket={canCompose && <>
          <Button type="button" id="staff-new-ticket" className="px-2.5 sm:px-3.5" aria-describedby={composer.hasDraft && !composer.open ? "staff-draft-project" : undefined} aria-expanded={composer.open}
            aria-label={composerLabel} hint={composerLabel} onClick={composer.show}>
            <Plus aria-hidden /><span className={composer.foreignDraft ? undefined : "max-sm:sr-only"}>{composerLabel}</span>
          </Button>
        </>}
        legacyToolsEnabled={legacyToolsEnabled} lineEnabled={lineEnabled} t3Available={t3Available}
        onArchive={archived => withSearch(() => { void nav.setFilter(archived ? "archive" : undefined); })} onSelectProject={chooseProject} onTool={openTool} onLogout={signOut} owner={owner} signedInAs={viewer.email} />
      </div>
      <div className="mx-auto w-full min-w-0 py-3 pb-[max(1.5rem,env(safe-area-inset-bottom))] max-sm:pb-24 sm:pt-4">{/* On phones a notice covers the end of the page, so the last action can be scrolled above it. */}
        {composer.hasDraft && !composer.open && composer.owner && composer.project &&
          <DraftStrip id="staff-draft-project" owner={composer.owner} project={composer.project} foreign={composer.foreignDraft} busy={composer.busy}
            onContinue={composer.show} onDiscard={discardDraft} onStartCurrent={composer.startCurrentProject} />}
        {!ticket && moves.recovery}
        {project === null ? <NoProjects headingId="staff-ticket-results" action={owner && legacyToolsEnabled ? <Button onClick={() => setTool("project")}>{t("newProject")}</Button> : undefined} /> :
          project === undefined ? <Loading id="staff-ticket-results" tabIndex={-1} rows={4} className="outline-none focus-visible:ring-2 focus-visible:ring-ring" /> : <>
            <div className={`mb-2 flex-wrap items-center gap-x-3 gap-y-1 sm:mb-3 sm:gap-y-2 ${single ? "hidden" : split ? "hidden lg:flex" : "flex"}`}>
              <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 sm:block">
                <h1 id="staff-results-heading" tabIndex={-1} className="text-lg font-semibold leading-tight tracking-tight sm:text-2xl">{showArchived ? t("archive") : onToday ? staffCopy.today : listView === "queue" ? t("queueTitle") : copy.results}</h1>
                {!showArchived && totals && <p className={cn("text-xs tabular-nums text-muted-foreground sm:text-sm", listView === "board" && "max-sm:sr-only")}>
                  <span className="sr-only">{copy.results}: </span>{staffCopy.totals(totals.open, totals.done)}
                </p>}
              </div>
              {customer && <Suspense><CustomerInList projectId={project._id} value={customer} onOpen={() => showCustomer(customer)} onClear={() => chooseCustomer()} /></Suspense>}
              <div className="ml-auto flex min-w-0 flex-wrap items-center gap-1 lg:gap-1.5">
                {/* Phones reach Archive from More › Show; the h1 names the open list and "Back" returns to it. */}
                {showArchived ? <Button type="button" variant="outline" className="gap-1.5 px-2.5" onClick={() => showList(undefined)}>
                  <ArrowLeft aria-hidden />{t("detailBack")}
                </Button> : <Button type="button" variant="ghost" className="gap-1.5 px-2.5 text-muted-foreground max-lg:hidden" onClick={() => showList("archive")}>
                  <Archive aria-hidden />{staffCopy.showArchived}
                </Button>}
                {/* On a phone the order of the lanes is in the filter panel, so the Tickets start higher. */}
                {listView === "board" && !onToday && <label className="flex items-center gap-1.5 whitespace-nowrap text-xs font-medium text-muted-foreground max-sm:hidden">{staffCopy.sort}{laneSortSelect}</label>}
                {!single && !onToday && (!split || desktop) && <TicketFilterPopover key={project._id} activeCount={filterCount} onClear={clearFilters}>
                  <StaffFilterFields rules={rules} tags={tags}>
                    <Suspense fallback={<div className="h-14" />}><CustomerFilter projectId={project._id} value={customer} onChange={chooseCustomer} /></Suspense>
                    <Suspense fallback={<div className="h-14" />}><KindFilterField value={rules.kind} onChange={rules.setKind} /></Suspense>
                    {!showArchived && <>
                      {listView === "board" && <Field className="sm:hidden" label={staffCopy.sort}>{laneSortSelect}</Field>}
                      <Field label={t("ticketStatus")}>
                        <Select value={filter} onChange={event => {
                          const status = event.target.value;
                          withSearch(() => { void nav.setFilter(status); });
                        }}>
                          <option value="active">{t("activeTickets")}</option><option value="all">{t("allTickets")}</option>
                          {statuses.map(status => <option key={status.value} value={status.value}>{t(status.labelKey)}</option>)}
                        </Select>
                      </Field>
                      <Field label={routingCopy.assignment}>
                        <Select value={nav.assignment ?? ""} onChange={event => {
                          const scope = event.target.value;
                          withSearch(() => { void nav.setAssignment(scope || undefined); });
                        }}>
                          <option value="">{routingCopy.all}</option><option value="mine">{routingCopy.mine}</option>
                          <option value="unassigned">{routingCopy.unassigned}</option>
                          <PersonOptions chosen={nav.assignment} />
                        </Select>
                      </Field>
                    </>}
                  </StaffFilterFields>
                </TicketFilterPopover>}
                <StaffViewSwitcher archived={showArchived} view={onToday ? "today" : listView} onSelect={view => withSearch(() => { void nav.setView(view); })} />
              </div>
            </div>
            <div id="staff-ticket-results" data-dialog-return-focus tabIndex={-1} className={split && !single ? "lg:grid lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] lg:gap-4 lg:[&>*+*]:border-s lg:[&>*+*]:ps-5" : undefined}>
              <div className={single ? "hidden" : split ? "hidden lg:block" : "min-w-0"}>
            {data.invalidSearch ? <Notice>{t("searchLimit")}</Notice> : onToday ? <TodayView fallback={toolLoading} key={project._id} projectId={project._id} busy={busy}
              onSelect={selectFromList} onMove={moveFromList} onOrder={orderChanged} empty={data.noTickets && firstSteps} onPerson={assignment => {
              rules.reset();
              // The Queue of what that person has open, with nothing else narrowing it.
              withSearch(() => { void nav.change(search => ({ ...search, ...closedTicket,
                view: "queue", assignment, filter: undefined, customer: undefined, archived: undefined, lane: undefined })); });
            }} /> : <TicketExplorer
              key={project._id} projectId={project._id} items={showArchived ? emptyTickets : data.items} archivedItems={showArchived ? data.items : emptyTickets}
              tags={tags} search={query} showArchived={showArchived} filters={rules}
              totals={data.totals ?? {}} pages={data.lanes} loading={data.loading}
              searchHasMore={data.searchHasMore} archiveSearchHasMore={data.searchHasMore}
              onSelect={selectFromList} onMove={moveFromList} onRestore={restoreFromList}
              workspace={{ view: nav.view === "focus" && inlineDetail ? "focus" : listView, lane: nav.lane, laneSort, onLaneChange: lane => withSearch(() => { void nav.setLane(lane); }), ticketOpen: Boolean(ticket), visibleStatuses: data.visibleStatuses, selectedId: selectedId, orderKey: `${project.key}/${filter}/${assignmentFilter ?? ""}/${customer ?? ""}/${rules.kind ?? ""}`, onOrder: orderChanged,
                onFocusFirst: focusFirst, hasMore: data.hasMore, loadingMore: data.loadingMore, loadMore: data.loadMore, stopped: data.stopped, need: data.need, busy,
                filterCount, onClearFilters: leaveEmpty(clearFilters), onClearSearch: leaveEmpty(clearSearch), noTickets: data.noTickets,
                arrivals, onArrivalsAfter: setArrivalsAfter, sort: tableSort, onSort: setTableSort, ticks,
                firstSteps }} />}
                {ticks && ticked.size > 0 && <Suspense><TickBar items={tickedItems()} lineEnabled={lineEnabled} hasVersions={hasVersions} closeSheet={closeSheet} ask={ask} prepare={afterHeldReply} onTicks={keepTicks}
                  list={{ rows: data.items, loading: data.loading, complete: !data.hasMore && !data.searchHasMore }} /></Suspense>}
              </div>
              {inlineDetail && <div className="min-w-0 space-y-2">
                {detail}
                {selected && !next && data.hasMore && <Button variant="outline" busy={data.loadingMore} onClick={data.loadMore}>{t("loadOlder")}</Button>}
              </div>}
            </div>
          </>}
      </div>
    </div>

    <Dialog open={composer.open} mobileFullScreen dismissible={composer.closable} initialFocus={() => document.getElementById("title")}
      onOpenChange={composer.setOpen} title={t("newTicket")} description={composer.project ? `${composer.project.name} (${composer.project.key})` : undefined}>
      {composer.owner && <SubmitTicket key={composer.project?._id} draftOwner={composer.owner} active={composer.open} onSubmissionComplete={id => afterSubmit.current(id, composer.project)} onDiscard={composer.discard} />}
    </Dialog>
    {t3Settings && <Dialog open onOpenChange={() => onT3Settings?.(false)} title={t("connectT3")}>
      <Suspense fallback={toolLoading}><ConnectT3Code key={viewer.staffId} requestProof={requestT3Proof} /></Suspense>
    </Dialog>}
    <ShopDialog key={viewer.staffId} open={shop} staffId={viewer.staffId} onClose={() => onShop?.(false)}
      onCreateTicket={canCompose ? () => { onShop?.(false); composer.show(); } : undefined} />
    {legacyToolsEnabled && <Dialog open={nav.health} onOpenChange={nav.setHealth} title={t("healthTitle")} description={t("healthDescription")}>
      {nav.health && <Suspense fallback={toolLoading}><StaffHealth /></Suspense>}
    </Dialog>}
    {lineEnabled && lineSettings && project && <Dialog open onOpenChange={() => onLineSettings?.(false)} title="LINE" mobileFullScreen>
      <Suspense fallback={toolLoading}>
        <LineSettings key={project._id} project={project} selected={lineSettings.bot} notice={lateNotice} owner={viewer.role === "owner"}
          onSelect={bot => onLineSettings?.(true, bot)} />
      </Suspense>
    </Dialog>}
    {tool === "routing" && project && routing !== null && <Dialog open onOpenChange={async () => { if (await (mayCloseRouting.current?.() ?? true)) setTool(null); }} title={routingCopy.routing} mobileFullScreen>
      {routing === undefined ? toolLoading : <Suspense fallback={toolLoading}>
        <RoutingWorkspace key={project._id} projectId={project._id} settings={routing} mayClose={mayCloseRouting} openTicket={id => {
          setTool(null);
          onSelect(id);
        }} />
      </Suspense>}
    </Dialog>}
    {owner && legacyToolsEnabled && <NewProjectDialog open={tool === "project"} onOpenChange={() => setTool(null)} onCreated={chooseProject} />}
    {tool === "answers" && project && <Suspense><ReadyAnswersDialog project={project} close={() => setTool(null)} /></Suspense>}
    {tool === "reports" && project && <Suspense><StaffReports project={project} close={() => setTool(null)} /></Suspense>}
    {tool === "news" && project && <Suspense><NewsPage project={project} close={() => setTool(null)} /></Suspense>}
    {tool === "members" && project && <Suspense><Customers project={project} owner={owner} first={shownCustomer} close={() => setTool(null)}
      showTickets={id => { setTool(null); chooseCustomer(id); }} openTicket={id => { setTool(null); onSelect(id); }} /></Suspense>}
    {owner && tool === "team" && <Dialog open onOpenChange={() => setTool(null)} title={t("teamTitle")} description={t("teamDescription")}>
      <Suspense fallback={toolLoading}><TeamAdministration ownerStaffId={viewer.staffId} /></Suspense>
    </Dialog>}
    {!inlineDetail && detail}
    {composer.prompt}
    {resolvePrompt}
    {closeSheet.sheet}

  </main>;
}
