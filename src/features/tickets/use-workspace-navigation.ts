import { useCallback, useRef } from "react";
import { useRouter, useRouterState } from "@tanstack/react-router";
import type { HistoryState } from "@tanstack/react-router";
import type { Id } from "@convex/_generated/dataModel";
import { APP_PATHS } from "@/lib/app-routes";
import {
  customerWorkspaceSearch, projectWorkspaceSearch, resetWorkspaceFilters, staffWorkspaceSearch, workspaceList,
  type ListView, type WorkspaceSearch, type WorkspaceView,
} from "@/app/workspace-search";

export type { ListView } from "@/app/workspace-search";
/** What a customer can open over the chat of an issue. */
export type DetailSection = "details" | "media";

declare module "@tanstack/react-router" {
  interface HistoryState {
    workspaceFocusOrigin?: ListView;
    workspaceTicketFromList?: string;
    workspaceAskPushed?: boolean;
    /** The issue whose page is one step back, when a question was opened from it. */
    workspaceAskFromTicket?: string;
    workspaceStaffQueryId?: string;
    workspacePagePushed?: boolean;
    workspaceSectionPushed?: boolean;
    /** The monthly report was opened from the list, so Back returns there. */
    workspaceReportPushed?: boolean;
  }
}

const closedTicket = { ticket: undefined, section: undefined, ask: undefined, page: undefined, step: undefined, note: undefined };

function workspaceSearch(role: "staff" | "customer", search: Record<string, unknown>): WorkspaceSearch {
  return role === "staff" ? staffWorkspaceSearch(search) : customerWorkspaceSearch(search);
}

export function useWorkspaceNavigation(role: "staff" | "customer", defaultView: ListView = "queue") {
  const router = useRouter();
  const location = useRouterState({ select: state => state.location });
  const search = workspaceSearch(role, location.search);
  // History retains only a key. The mounted staff workspace owns the query text,
  // so reload, sign-out or a different principal cannot recover private searches.
  const privateSearches = useRef(new Map<string, { project: string; query: string }>());
  const readPrivateQuery = (project: string | undefined, id: string | undefined) => {
    const saved = id ? privateSearches.current.get(id) : undefined;
    return saved?.project === project ? saved?.query ?? "" : "";
  };
  const query = search.q ?? (role === "staff" ? readPrivateQuery(search.project, location.state.workspaceStaffQueryId) : "");
  // Preserve a nonempty invalid address long enough for the Project chooser to
  // explain its fallback. Only validated Projects can select a backend scope.
  const requestedProject = search.project ?? new URLSearchParams(location.searchStr).get("project")?.trim().slice(0, 64);
  const { view, listView, defaultFilter, filter } = workspaceList(role, search, defaultView, location.state.workspaceFocusOrigin);
  const ticket = search.ticket ?? null;

  const update = useCallback((change: (search: WorkspaceSearch) => WorkspaceSearch, options?: {
    replace?: boolean;
    focusOrigin?: ListView;
    openedFromList?: boolean;
    askPushed?: boolean;
    askFromTicket?: string;
    pagePushed?: boolean;
    sectionPushed?: boolean;
    privateQuery?: string;
  }) => {
    const current = router.state.location;
    const to = role === "customer" ? APP_PATHS.customerHome :
      current.pathname === APP_PATHS.staffLineSettings ? APP_PATHS.staffLineSettings :
      current.pathname === APP_PATHS.staffT3Settings ? APP_PATHS.staffT3Settings :
      current.pathname === APP_PATHS.staffShop ? APP_PATHS.staffShop : APP_PATHS.staffHome;
    const previous = workspaceSearch(role, current.search);
    const next = change(previous);
    if (next === previous && options?.privateQuery === undefined) return;
    let privateQueryId = role === "staff" && previous.project === next.project ? current.state.workspaceStaffQueryId : undefined;
    if (role === "staff" && options?.privateQuery !== undefined) {
      privateQueryId = undefined;
      if (next.project && options.privateQuery) {
        privateQueryId = crypto.randomUUID();
        privateSearches.current.set(privateQueryId, { project: next.project, query: options.privateQuery });
      }
    }
    const state = (previous: HistoryState) => ({
      ...previous,
      workspaceStaffQueryId: privateQueryId,
      workspaceFocusOrigin: next.view === "focus" ? options?.focusOrigin ?? previous.workspaceFocusOrigin : undefined,
      workspaceTicketFromList: next.ticket ? options?.openedFromList ? to :
        options?.replace ? previous.workspaceTicketFromList : undefined : undefined,
      workspaceAskPushed: next.ask ? options?.askPushed || (options?.replace ? previous.workspaceAskPushed : undefined) : undefined,
      workspaceAskFromTicket: next.ask ? options?.askFromTicket ?? (options?.replace ? previous.workspaceAskFromTicket : undefined) : undefined,
      workspaceSectionPushed: next.section ? options?.sectionPushed || (options?.replace ? previous.workspaceSectionPushed : undefined) : undefined,
      workspaceLayer: undefined,
      workspacePagePushed: next.page ? options?.pagePushed || (options?.replace ? previous.workspacePagePushed : undefined) : undefined,
    });
    return router.navigate({ to, search: to === APP_PATHS.staffLineSettings && previous.project === next.project
      ? { ...next, bot: current.search.bot } : next, state, replace: options?.replace, resetScroll: false });
  }, [role, router]);

  const selectProject = useCallback((key: string, replace: boolean, nextView?: ListView) => {
    update(search => {
      if (replace && !search.project && !new URLSearchParams(router.state.location.searchStr).get("project")?.trim()) {
        if (role === "staff" && search.q) return projectWorkspaceSearch(search, key, nextView);
        return { ...search, project: key };
      }
      return projectWorkspaceSearch(search, key, nextView);
    }, { replace });
  }, [role, router, update]);

  const setQuery = useCallback((next: string, fromHistoryKey?: string) => {
    if (fromHistoryKey && fromHistoryKey !== router.history.location.state.__TSR_key) return;
    if (role === "staff") return update(search => ({
      ...search, ...closedTicket, q: undefined, lane: undefined,
    }), { replace: true, privateQuery: next });
    return update(search => search.q === (next || undefined) ? search : {
      ...search, ...closedTicket, q: next || undefined, lane: undefined,
    }, { replace: true });
  }, [role, router, update]);

  const withQuery = (value: string, action: () => void, makePrivate = false) => {
    if (value === query && !(makePrivate && search.q)) {
      action();
      return;
    }
    const { pathname, state } = router.history.location;
    const project = search.project;
    // Commit pending input before a control pushes its destination. Keep the
    // current Ticket so assignment, lane and selection can decide how to handle it.
    const commit = role === "staff"
      ? update(search => ({ ...search, q: undefined, lane: undefined }), { replace: true, privateQuery: value })
      : update(search => ({ ...search, q: value || undefined, lane: undefined }), { replace: true });
    if (!commit) {
      action();
      return;
    }
    void commit.then(() => {
      const current = router.history.location;
      const currentSearch = new URLSearchParams(current.search);
      if (current.pathname === pathname && current.state.__TSR_index === state.__TSR_index &&
          (currentSearch.get("project") ?? undefined) === project &&
          (role === "staff" ? readPrivateQuery(project, current.state.workspaceStaffQueryId) : (currentSearch.get("q") ?? "")) === value) action();
    });
  };

  return {
    withQuery, locationKey: location.state.__TSR_key, project: requestedProject, selectProject, view, listView, filter, query, ticket,
    section: ticket ? search.section ?? null : null,
    assignment: search.assignment, customer: search.customer, lane: search.lane, health: search.panel === "health",
    setHealth: (open: boolean) => update(search => ({ ...search, panel: open ? "health" : undefined }), { replace: !open }),
    /** The Queue of what one person has open, with nothing else narrowing it. */
    showPerson: (assignment: string) => update(search => ({ ...search, ...closedTicket, view: "queue" as const, assignment, filter: undefined, customer: undefined, archived: undefined, lane: undefined })),
    setView: (next: WorkspaceView) => update(search => ({ ...search, ...closedTicket, view: next, lane: undefined })),
    setFilter: (next: string | undefined, clearQuery = false) => update(search => workspaceSearch(role, {
      ...search, ...closedTicket, archived: undefined, filter: next,
      ...(clearQuery ? { q: undefined } : {}),
    }), role === "staff" && clearQuery ? { privateQuery: "" } : undefined),
    setQuery,
    defaultFilter,
    resetFilters: () => update(search => resetWorkspaceFilters(search, defaultFilter)),
    // Assignment narrows the list while allowing staff to keep working on the open Ticket.
    setAssignment: (next: WorkspaceSearch["assignment"]) => update(search => ({ ...search, assignment: next })),
    /** Another customer is another list, so an open Ticket closes. */
    // Today is about who has to act, not about one customer, so choosing one leaves it.
    setCustomer: (next: string | undefined) => update(search => ({ ...search, ...closedTicket, customer: next, lane: undefined, view: next && search.view === "today" ? undefined : search.view })),
    setLane: (next: NonNullable<WorkspaceSearch["lane"]>) => update(search => ({ ...search, lane: next }), { replace: true }),
    enterFocus: () => update(search => ({ ...search, view: "focus" }), { replace: true, focusOrigin: listView }),
    leaveFocus: () => update(search => ({ ...search, view: listView }), { replace: true }),
    openTicket: (id: Id<"tickets">, section?: WorkspaceSearch["section"], newProject?: { key: string; view?: ListView }, note?: string) =>
      update(search => ({
        ...(newProject ? projectWorkspaceSearch(search, newProject.key, newProject.view) : search), ticket: id, section, ask: undefined, page: undefined, step: undefined, note,
      }), { replace: Boolean(ticket && !newProject), openedFromList: !ticket && !newProject }),
    changeTicket: (id: Id<"tickets">) => update(search => ({ ...search, ticket: id, section: undefined, ask: undefined, page: undefined, step: undefined, note: undefined }), { replace: true }),
    /** Opens the details or a photo over the chat, so Back closes it first. From the details to a photo is no second step. */
    openSection: (section: DetailSection) => update(search => search.section === section ? search : { ...search, section }, { sectionPushed: !search.section || location.state.workspaceSectionPushed, replace: Boolean(search.section) }),
    closeSection: () => {
      if (location.state.workspaceSectionPushed) router.history.back();
      else update(search => ({ ...search, section: undefined }), { replace: true });
    },
    /** Back from what lies over the chat, so that another Ticket takes the place of this one and Back then goes to the list. False when it stays open. */
    leaveLayer: () => new Promise<boolean>(resolve => {
      const { history } = router, { workspaceSectionPushed, workspaceAskFromTicket, workspaceLayer, __TSR_index: here } = history.location.state;
      if (!workspaceSectionPushed && !workspaceAskFromTicket && !workspaceLayer) { resolve(true); return; }
      const stop = history.subscribe(() => { stop(); resolve(history.location.state.__TSR_index < here); });
      history.back();
    }),
    page: ticket ? search.page : undefined,
    /** The step of the page that a link named. */
    step: search.step,
    openPage: (page: Id<"ticketPages">) => update(search => ({ ...search, page, step: undefined, ask: undefined }), { pagePushed: true }),
    /** Back to the Ticket; an address that named the page lands there too. */
    closePage: () => {
      if (location.state.workspacePagePushed) router.history.back();
      else update(search => ({ ...search, page: undefined, step: undefined }), { replace: true });
    },
    note: ticket ? search.note : undefined,
    ask: ticket ? search.ask : undefined,
    /** Opens one question set; `replace` moves on to the next one without a new history entry. */
    openAsk: (id: Id<"tickets">, ask: string, options?: { replace?: boolean }) =>
      update(search => ({ ...search, ticket: id, section: undefined, page: undefined, step: undefined, ask }),
        { replace: options?.replace, askPushed: !options?.replace, openedFromList: !ticket, askFromTicket: !options?.replace && ticket === id ? id : undefined }),
    /** From a question to the messages of its issue, without a second history entry for that issue. */
    openConversation: (id: Id<"tickets">) => {
      if (location.state.workspaceAskFromTicket === id) router.history.back();
      else update(search => ({ ...search, ticket: id, section: undefined, ask: undefined }), { replace: true });
    },
    /** Back to where the answering started; a direct link lands on the issue. */
    closeAsk: () => {
      if (location.state.workspaceAskPushed) router.history.back();
      else update(search => ({ ...search, ask: undefined }), { replace: true });
    },
    closeTicket: () => {
      if (location.state.workspaceTicketFromList === location.pathname) router.history.back();
      else update(search => ({ ...search, ...closedTicket, ...(view === "focus" ? { view: listView } : {}) }), { replace: true });
    },
  };
}
