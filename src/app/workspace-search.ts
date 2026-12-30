export const MAX_WORKSPACE_QUERY_LENGTH = 200;
export const DEFAULT_STAFF_LANE = "new";
export const workspaceStatuses = ["new", "acknowledged", "in_progress", "waiting", "done"] as const;
const listViews = ["today", "queue", "board", "table"] as const;
const staffFilters = ["active", "all", ...workspaceStatuses, "archive"] as const;
export type ListView = typeof listViews[number];
export type WorkspaceView = ListView | "focus";

export type WorkspaceSearch = {
  project?: string;
  ticket?: string;
  q?: string;
  section?: "media" | "reply" | "details";
  view?: WorkspaceView;
  filter?: typeof staffFilters[number];
  /** "mine", "unassigned" or a member of staff. */
  assignment?: string;
  /** Staff only: the customer whose Tickets a list shows. */
  customer?: string;
  archived?: true;
  lane?: typeof workspaceStatuses[number];
  panel?: "health";
  /** Staff only: the team note an alert points at. */
  note?: string;
  /** Customer only: the open question set, answered over its issue. */
  ask?: string;
  /** The page shown over its Ticket. */
  page?: string;
  /** The step a link to a page names. The page itself remembers where a reader was. */
  step?: string;
};

// Every page load reads the address first, so these stay plain functions: a
// schema library here would be downloaded before anyone can sign in.
type Reader<Value> = (value: unknown) => Value | undefined;
const oneOf = <const Values extends readonly unknown[]>(...values: Values): Reader<Values[number]> => value => values.includes(value) ? value : undefined;
const id: Reader<string> = value => typeof value === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : undefined;

const commonSearch = {
  project: value => {
    const key = typeof value === "string" ? value.trim().toUpperCase() : "";
    return /^[A-Z][A-Z0-9]{1,9}$/.test(key) ? key : undefined;
  },
  // The scoped Convex read resolves external references and enforces access.
  ticket: id,
  q: value => typeof value === "string" && value.length > 0 && value.length <= MAX_WORKSPACE_QUERY_LENGTH ? value : undefined,
  section: oneOf("media", "reply", "details"),
  page: id,
  step: value => typeof value === "string" && /^[1-9]\d{0,2}$/.test(value) ? value : undefined,
} satisfies { [Key in keyof WorkspaceSearch]: Reader<WorkspaceSearch[Key]> };

const staffSearch = {
  ...commonSearch,
  view: oneOf(...listViews, "focus"),
  filter: oneOf(...staffFilters),
  assignment: id,
  customer: id,
  archived: value => value === "true" || value === true ? true : undefined,
  lane: oneOf(...workspaceStatuses),
  panel: oneOf("health"),
  note: id,
} satisfies { [Key in keyof WorkspaceSearch]: Reader<WorkspaceSearch[Key]> };
// Old `?filter=` links still open the home list; the parameter is dropped.
const customerSearch = { ...commonSearch, ask: id } satisfies { [Key in keyof WorkspaceSearch]: Reader<WorkspaceSearch[Key]> };

/** Keeps known parameters. An unusable value stays present as undefined, so it overrides the raw one in the router. */
function readSearch(readers: Record<string, Reader<unknown>>, search: Record<string, unknown>): WorkspaceSearch {
  return Object.fromEntries(Object.entries(readers).filter(([key]) => key in search).map(([key, read]) => [key, read(search[key])]));
}

export function staffWorkspaceSearch(search: Record<string, unknown>): WorkspaceSearch {
  return readSearch(staffSearch, search);
}

export function customerWorkspaceSearch(search: Record<string, unknown>): WorkspaceSearch {
  return readSearch(customerSearch, search);
}

/** The list an address opens, with the defaults for the parts it leaves out. */
export function workspaceList(role: "staff" | "customer", search: WorkspaceSearch, defaultView: ListView, focusOrigin: ListView = "queue") {
  // Staff who have not chosen a view start at Today. An address that narrows a list opens the list it means.
  const narrowed = search.q || search.filter || search.archived || search.assignment || search.customer || search.lane;
  const view = search.view ?? (role === "staff" && !narrowed ? "today" : defaultView);
  const listView = view === "focus" ? focusOrigin : view;
  const defaultFilter = role === "staff" && listView === "board" ? "all" as const : "active" as const;
  return { view, listView, defaultFilter, filter: search.filter ?? (search.archived ? "archive" as const : defaultFilter) };
}

/** A different Project starts with its own view and a fresh result set. */
export function projectWorkspaceSearch(search: WorkspaceSearch, project: string, view?: ListView): WorkspaceSearch {
  return {
    project,
    view: view ?? (search.view === "focus" ? undefined : search.view),
    panel: search.panel,
  };
}

/**
 * Clear filters: the view's default status, every assignment and every customer, in one history entry.
 * Search, view and lane stay; Archive is a page rather than a filter, so it stays too.
 * A status change closes the open Ticket, as choosing a status does.
 */
export function resetWorkspaceFilters(search: WorkspaceSearch, defaultFilter: "active" | "all"): WorkspaceSearch {
  const current = search.filter ?? (search.archived ? "archive" : defaultFilter);
  if (current === "archive") return search.customer ? { ...search, customer: undefined } : search;
  if (!search.filter && !search.assignment && !search.customer) return search;
  const ticket = current === defaultFilter ? {} : { ticket: undefined, section: undefined, page: undefined, step: undefined };
  return { ...search, ...ticket, archived: undefined, filter: undefined, assignment: undefined, customer: undefined };
}

// Search parameters are scalars. Keep text such as "null", "007" and quoted
// phrases intact instead of interpreting them as JSON values.
export function parseWorkspaceSearch(search: string): Record<string, string> {
  return Object.fromEntries(new URLSearchParams(search));
}

export function stringifyWorkspaceSearch(search: Record<string, unknown>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(search)) {
    if (typeof value === "string" || typeof value === "boolean") params.set(key, String(value));
  }
  const encoded = params.toString();
  return encoded ? `?${encoded}` : "";
}
