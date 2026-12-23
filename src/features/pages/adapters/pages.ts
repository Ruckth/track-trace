import { useEffect, useState } from "react";
import { useMutation } from "convex/react";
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

/** The page on the screen stays while its address works, and while a new try fails. */
function next(before: State, now: State): State {
  if (!before.page) return now;
  if (now.page === undefined) return before;
  return now.page && keyOf(now.page) === keyOf(before.page) ? before : now;
}

/**
 * Opens a template page. The first address stays for as long as it works, so the
 * page does not load again and the browser can use the pictures it already has.
 */
export function usePage(id: Id<"tickets">, pageId: Id<"ticketPages">) {
  const open = useMutation(api.pages.openPage);
  const [state, setState] = useState<State>({});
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
  return { ...state, retry: () => setTries(count => count + 1) };
}
