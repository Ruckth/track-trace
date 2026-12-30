# Ticket explorer

Staff can switch between Board and Table without losing search or filters. Both consume the same filtered set. Each filter is ANDed with search and other filters; within one tags/status filter, any selected value matches. Separate tag filters can express “has A AND has B”. Chip menus support removal, duplication and negation. Open the funnel beside search to change filters. One applied condition shows an orange dot, and two or more show the count. Each complete rule counts once, including a rule with several values. Changing the default status scope or assignment, or enabling High or critical, also counts. Clear filters restores the current view’s defaults and preserves the search text.

Created/updated ranges include both entire dates in the browser's local timezone, using next-day calendar arithmetic (including daylight-saving changes). Incomplete editor drafts do not filter. Urgency is read-only: existing 1–100 scores can be filtered inclusively; Unset matches absent scores and sorts last in either direction. This change does not calculate or edit urgency.

Table columns sort before pagination, with deterministic ID tie-breaking. Rows per page are 10/25/50. Criteria changes reset the page; live data shrinkage clamps it. Table pagination never feeds the Board: all matching active Tickets remain available for status counts and drag operations. Board preserves its existing status/workflow order. Its Resolved lane shows the Tickets that still wait for the customer's check and those just resolved on this Board; finished ones are folded under “Finished”, and a search or a status filter shows them in place. The archive lists only archived Tickets, as a list or a table and never on the Board; a restored Ticket leaves it.

## Workspace links

The code-based TanStack Router in `src/app/router.tsx` keeps the existing staff and customer URLs. A signed-out visitor who opens a Ticket link returns to that workspace after signing in with the matching role.

Both workspaces accept `project` and `ticket`. For example, `/staff?project=POS&q=printer` opens the POS search. Staff links also support `archived=true`, the mobile board's `lane`, and `panel=health`. Customer links support `filter=active`, `waiting`, or `done`. Opening a Ticket adds a history entry so Back returns to the list. Changing Projects clears the selected Ticket.

Ticket links use the opaque Ticket ID. The workspace reads the Ticket through `getWorkspaceTicket`, which checks the signed-in actor and the selected Project before returning its contents. Consider human-readable Ticket paths when an external integration needs to build links directly from Project keys and Ticket numbers.

## Scale and authorization

The explorer consumes Project-scoped, bounded `api.tickets.pageTickets` summaries. The server applies the filters and, without a search, the order. `TicketExplorer` shows what the workspace passes it, and a count ends in “+” while older Tickets can still be loaded. Board lanes retain their independent server pages and totals. Tag labels are joined on bounded reads, and tag management APIs require staff access.

Text search runs on the indexed server query before summaries reach the browser, so full descriptions remain searchable even when the displayed excerpt is truncated. Search returns at most 50 matches per lifecycle and indicates when more exist. Project access and [who may read a Ticket](identity.md) are enforced by domain operations: a customer searches the Tickets of their own business through the index's `businessId`, and a colleague's Restricted Ticket is dropped before anything is counted. Staff can narrow a search to one customer, and the filter is part of the index too.

### What search looks at and how it matches

Search reads a Ticket's title, its description, and the problem, changed and to-do lines of its last closing while the Ticket stays resolved. Reopening, Undo and editing keep this up to date. Replies are not searched: a message taken back in LINE would have to leave the search too.

A Ticket matches when it holds every word of the query. An English word or number must be whole, except that the last one typed may be the beginning of a longer one. A Thai word matches anywhere in a sentence, from one letter up. Case, the two ways to type sara am, and tone marks typed or left out make no difference, so `ยา` also finds `ย้าย`. When no Ticket holds every word, the list shows the ones that hold the most of them.

Thai has no spaces, so the index (`searchPieces`) holds each Thai run as overlapping pieces of one, two and three letters (`shared/search-pieces.ts`). The database takes 16 terms per query and returns at most 1,024 candidates, which are then checked against the real words in `searchText`. A search that stops at that bound, or at its 8 MiB read budget, says that more may exist. The field holds at most 12,000 pieces (about 110 KB of random Thai letters at the longest description, under half of that for ordinary text).

Tickets saved before this field are missing from search until an operator runs the paged, repeatable backfill once: `pnpm convex:local run ticket_search:backfill '{}'` (on a shared deployment, the same function from its dashboard).

## Registry provenance

- `@reui/c-table-14`: semantic shadcn Table, Ticket ID/title/tag/status composition, adapted to required columns and sorting.
- `@reui/c-filters-6`: Filters/query primitives with custom date and numeric range editors; urgency edits a draft and applies explicitly, as in the example. Demo data and IconPlaceholder imports are removed.
- `@reui/c-pagination-15`: page summary, numbered pages with ellipsis and per-page select, adapted to Button controls with disabled boundaries and localized accessible names. Its `native-select` registry dependency is unavailable for `new-york`, so this uses a native select styled consistently with the app.

The CLI's generated filter source expects Base UI while new-york dependencies resolved to Radix. New popover/menu/tooltip primitives use the shadcn Base UI source (base-nova); existing customized primitives are retained. Tailwind 4 spellings are adapted to Tailwind 3, and the existing popover CSS variables are registered as theme colors. Unused demo dependencies are removed.

## Verification

`pnpm test` covers combined filters/search, inclusive dates, negation, sorting, pagination/clamping, and unset urgency. `pnpm typecheck` and `pnpm run build` cover integration. The browser fixture uses only local sample Tickets and makes no backend writes (its optional base URL is `BROWSER_BASE_URL`):

1. `pnpm exec vite --host 127.0.0.1 --port 5193`
2. `pnpm exec tsx tests/browser/explorer-check.mjs` (failure evidence goes to `test-results/browser`; see [browser-verification.md](browser-verification.md))

The browser checks table/board switching, tags and status filters, dates and urgency, page sizes, live shrinking, sorting, archives, details callback, Thai, keyboard controls, and mobile overflow.
