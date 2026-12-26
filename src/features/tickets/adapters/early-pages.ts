import { useEffect, useState } from "react";
import {
  usePaginatedQuery as useConvexPages, useQuery, type ConvexReactClient, type PaginatedQueryArgs, type PaginatedQueryItem, type PaginatedQueryReference,
  type UsePaginatedQueryReturnType,
} from "convex/react";
import { getFunctionName, type FunctionArgs, type FunctionReference, type PaginationResult } from "convex/server";

/** How many messages an issue opens with. */
export const FIRST_MESSAGES = 10;
/** The server gives no more of them at once. */
export const MOST_MESSAGES = 30;

const firstPage = <Query extends PaginatedQueryReference>(args: PaginatedQueryArgs<Query>, numItems: number) =>
  ({ ...args, paginationOpts: { numItems, cursor: null } }) as FunctionArgs<Query>;
const listKey = (query: PaginatedQueryReference, args: object) => JSON.stringify([getFunctionName(query),
  Object.entries(args).filter(([, value]) => value !== undefined).sort(([a], [b]) => a < b ? -1 : 1)]);
/** The lists whose first page was asked for before the code that shows them arrived, with the size of that page. */
const startedEarly = new Map<string, number>();

/** A first page to ask for ahead of time. The list that shows it then reads this answer instead of asking again. */
export function earlyPage<Query extends PaginatedQueryReference>(query: Query, args: PaginatedQueryArgs<Query>, numItems: number) {
  startedEarly.set(listKey(query, args), numItems);
  return { query, args: firstPage(args, numItems) };
}

/** Asks for a first page ahead of time and keeps it for `keepMs`, or for as long as something shows it. */
export function askFirstPage<Query extends PaginatedQueryReference>(client: ConvexReactClient, query: Query, args: PaginatedQueryArgs<Query>, numItems: number, keepMs: number) {
  client.prewarmQuery({ ...earlyPage(query, args, numItems), extendSubscriptionFor: keepMs });
}

/**
 * Convex's `usePaginatedQuery`, for a list whose first page may have been asked
 * for early. Convex marks each page with the ID of its hook, so the hook cannot
 * pick up an earlier one. An early page is therefore read as a plain query, still
 * as the only subscription, and Convex's hook takes over once more rows are needed.
 */
export function usePaginatedQuery<Query extends PaginatedQueryReference>(
  query: Query, args: PaginatedQueryArgs<Query> | "skip", { initialNumItems, mostItems = 50 }: { initialNumItems: number; /** What the server gives at once. */ mostItems?: number },
): UsePaginatedQueryReturnType<Query> {
  const key = args === "skip" ? "" : listKey(query, args);
  const size = startedEarly.get(key) ?? 0;
  const [grown, setGrown] = useState({ key: "", rows: 0 });
  const more = grown.key === key ? grown.rows : 0;
  const pages = useConvexPages(query, size && !more ? "skip" : args, { initialNumItems: size + more || initialNumItems });
  const waiting = size > 0 && args !== "skip" && pages.status === "LoadingFirstPage";
  const first = useQuery(query as FunctionReference<"query">, waiting ? firstPage(args, size) : "skip") as PaginationResult<PaginatedQueryItem<Query>> | undefined;
  // New rows join the first page. Past this length Convex splits a page, which only its own hook can do.
  const overgrown = first !== undefined && first.page.length > size * 2;
  useEffect(() => { if (overgrown) setGrown({ key, rows: size }); }, [overgrown, key, size]);

  if (!first) return pages;
  // The early page grows into one larger page, which has a limit too.
  const loadMore = (rows: number) => { if (!first.isDone && !more) setGrown({ key, rows: Math.min(rows, mostItems - size) }); };
  if (first.isDone) return { results: first.page, status: "Exhausted", isLoading: false, loadMore };
  return more ? { results: first.page, status: "LoadingMore", isLoading: true, loadMore }
    : { results: first.page, status: "CanLoadMore", isLoading: false, loadMore };
}
