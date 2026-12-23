import { useCallback, useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";

export type OpenedPage = NonNullable<FunctionReturnType<typeof api.pages.openPage>>;

/** An address lasts an hour. While the page is on the screen it is asked for again well before that. */
const RENEW_MS = 20 * 60 * 1000;
/** `…/p/{key}.{pass}.{signature}/index.html`: with the same key it is still the same address. */
const keyOf = (page: OpenedPage) => new URL(page.url).pathname.split("/")[2]?.split(".")[0];

type State = { page?: OpenedPage | null; error?: unknown };
const settled = (opening: Promise<OpenedPage | null>): Promise<State> => opening.then(page => ({ page }), (error: unknown) => ({ error }));

/** The page on the screen stays while its address works and it is the newest version, and while a new try fails. */
function next(before: State, now: State): State {
  if (!before.page) return now;
  if (now.page === undefined) return before;
  return now.page && now.page.version === before.page.version && keyOf(now.page) === keyOf(before.page) ? before : now;
}

/**
 * The address of the page that `PageAhead` loaded, for as long as its Ticket is on
 * the screen. Opening the page then needs no trip to the server first, and the
 * browser finds the pictures it already has under the same address.
 */
let ahead: { pageId: Id<"ticketPages">; page: OpenedPage; at: number } | undefined;
const loadedAhead = (pageId: Id<"ticketPages">) => ahead?.pageId === pageId && Date.now() - ahead.at < RENEW_MS ? ahead.page : undefined;

/**
 * Opens a template page. The first address stays for as long as it works, so the
 * page does not load again and the browser can use the pictures it already has.
 * `version`: the newest one there is, where that is known. The page changes to it.
 */
export function usePage(id: Id<"tickets">, pageId: Id<"ticketPages">, version?: number) {
  const open = useMutation(api.pages.openPage);
  const [state, setState] = useState<State>(() => ({ page: loadedAhead(pageId) }));
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let active = true, askedAt = 0;
    const load = async () => {
      askedAt = Date.now();
      const now = await settled(open({ id, pageId }));
      if (active) setState(before => next(before, now));
    };
    void load();
    const timer = setInterval(() => void load(), RENEW_MS);
    // A phone in a pocket stops the timer, so look again when somebody comes back.
    const back = () => { if (document.visibilityState === "visible" && Date.now() - askedAt > RENEW_MS) void load(); };
    document.addEventListener("visibilitychange", back);
    return () => { active = false; clearInterval(timer); document.removeEventListener("visibilitychange", back); };
  }, [open, id, pageId, tries]);
  /** More time for the address that is open, before a picture is asked for again. */
  const renew = useCallback(async () => {
    const now = await settled(open({ id, pageId }));
    setState(before => next(before, now));
  }, [open, id, pageId]);
  const shown = state.page?.version, old = shown !== undefined && version !== undefined && version > shown;
  useEffect(() => { if (old) void renew(); }, [old, renew]);
  return { ...state, renew, retry: () => setTries(count => count + 1) };
}

export const useSharePage = () => useMutation(api.pages.sharePage);

/** The newest template page this person may open on the Ticket. */
export function useNewestPage(id: Id<"tickets">, enabled: boolean) {
  return useQuery(api.pages.newestPage, enabled ? { id } : "skip") ?? undefined;
}

/** The Ticket's own requests and pictures come first. */
const QUIET_MS = 1500;
const savesData = () => Boolean((navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData);

/** The address to load out of sight once the Ticket has been open for a moment. Never with data saving. */
export function usePageAhead(id: Id<"tickets">, pageId: Id<"ticketPages">) {
  const open = useMutation(api.pages.openPage);
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (savesData()) return;
    let active = true;
    const timer = setTimeout(() => {
      if (document.visibilityState !== "visible") return;
      void settled(open({ id, pageId })).then(({ page }) => {
        if (!active || !page) return;
        ahead = { pageId, page, at: Date.now() };
        setUrl(page.url);
      });
    }, QUIET_MS);
    return () => { active = false; clearTimeout(timer); ahead = undefined; };
  }, [open, id, pageId]);
  return url;
}
