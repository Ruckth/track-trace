import { useCallback, useEffect, useRef, useState } from "react";
import type { Id } from "@convex/_generated/dataModel";
import { lazyWithPreload } from "@/lib/lazy-with-preload";
import type { Closing } from "../../../shared/ticket-closing";

export type ClosingDraft = { problem: string; changed: string; todo: string; pictures?: string[]; fixedIn?: string };
/** `versionOnly`: nobody outside reads it, so only the version is asked. */
export type CloseRequest = {
  ticketId: Id<"tickets">; reference: string; unanswered: number; left: number; hasCustomer: boolean; versionOnly?: boolean;
  /** One sheet for several Tickets: where what was typed for them is kept, and who reads when the usual words do not fit. */
  many?: { key: string; readers?: string };
};
type Answer = { closing?: Closing; fixedIn?: string };

const CloseSheet = lazyWithPreload(() => import("./close-sheet").then(module => module.CloseSheet));
export const preloadCloseSheet = () => CloseSheet.preload();

/** What was typed stays while this tab's session does, so a sheet closed by accident loses nothing. */
const drafts = new Map<string, ClosingDraft>();
/** Words typed for all, by shared problem. They stay and go as the closing words do. */
export const sameDrafts = new Map<string, { body?: string; date?: string; why?: string }>();
export const clearClosingDrafts = () => { drafts.clear(); sameDrafts.clear(); };

/** Asks what goes with a close and waits for the answer. Null keeps the Ticket open. Render `sheet` once. */
export function useCloseSheet() {
  /** A new number for every time it is asked, so no answer is left standing in the fields. */
  const [request, setRequest] = useState<(CloseRequest & { turn: number }) | null>(null);
  const turns = useRef(0);
  const [open, setOpen] = useState(false);
  const pending = useRef<((answer: Answer | null) => void) | null>(null);
  const settle = useCallback((answer: Answer | null) => {
    pending.current?.(answer);
    pending.current = null;
    setOpen(false);
  }, []);
  useEffect(() => () => { pending.current?.(null); pending.current = null; }, []);
  const ask = useCallback((next: CloseRequest) => new Promise<Answer | null>(resolve => {
    pending.current?.(null);
    pending.current = resolve;
    setRequest({ ...next, turn: ++turns.current });
    setOpen(true);
  }), []);
  /** The Ticket is resolved, so its draft has done its work. */
  const resolved = useCallback((ticketId: string) => { drafts.delete(ticketId); }, []);
  const sheet = request && <CloseSheet fallback={null} key={request.turn} open={open} request={request} initial={drafts.get(request.many?.key ?? request.ticketId) ?? { problem: "", changed: "", todo: "" }}
    onDraft={draft => { drafts.set(request.many?.key ?? request.ticketId, draft); }} onAnswer={(closing, fixedIn) => settle({ closing, fixedIn })} onCancel={() => settle(null)} />;
  return { ask, resolved, sheet };
}
