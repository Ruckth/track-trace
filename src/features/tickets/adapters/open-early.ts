import { useEffect, useRef } from "react";
import { useConvex, type ConvexReactClient } from "convex/react";
import type { FunctionReference } from "convex/server";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import type { TicketSummary } from "../../../../shared/ticket-contracts";
import { expectsPlainAnswer } from "../../../../shared/ticket-state";
import { openAsksInOrder } from "../customer-queue";
import { earlyPage, FIRST_MESSAGES } from "./early-pages";

/** About what a phone shows at once. The others are asked for as they are touched. */
const READY_ROWS = 6;
/** Long enough to open the touched issue, also on a slow line. */
const KEEP_MS = 30_000;

type Row = Pick<TicketSummary, "_id" | "projectId" | "status" | "openAsks" | "latestReply">;
type Opening = { projectId: Id<"projects">; ticket: Id<"tickets">; ask?: string; request?: boolean };

/** What a row opens: its first question, or its messages with the written request that waits. */
export function opening(row: Row): Opening {
  const ask = openAsksInOrder(row.openAsks).at(0)?.id;
  return { projectId: row.projectId, ticket: row._id, ...(ask ? { ask } : expectsPlainAnswer(row) && row.latestReply?.awaitingCustomer ? { request: true } : {}) };
}

function reads({ projectId, ticket, ask, request }: Opening): { query: FunctionReference<"query">; args: Record<string, unknown> }[] {
  return [
    { query: api.tickets.getWorkspaceTicket, args: { ticket, projectId } },
    ...ask ? [{ query: api.asks.get, args: { id: ask } }] : [earlyPage(api.conversations.page, { id: ticket }, FIRST_MESSAGES), { query: api.conversations.progress, args: { id: ticket } }],
    ...request ? [{ query: api.conversations.openRequest, args: { id: ticket } }] : [],
  ];
}

/** Keeps the answers there and fresh until the returned function runs. A failed one is for the opened issue to report. */
function hold(client: ConvexReactClient, openings: Opening[]) {
  const stops = openings.flatMap(reads).map(({ query, args }) => client.watchQuery(query, args).onUpdate(() => {}));
  return () => stops.forEach(stop => stop());
}

/**
 * Has the first issues of a list ready, so a tap shows them at once. They stay
 * live while the list does, once it is `ready`, so they never hold up the list
 * itself. The returned function asks for one more issue as soon as a finger or
 * the mouse is on it.
 */
export function useOpenEarly(rows: Row[], ready: boolean) {
  const client = useConvex();
  const held = ready ? rows.slice(0, READY_ROWS) : [];
  // Rows change with all news of an issue; what they open with seldom does.
  const first = JSON.stringify(held.map(opening));
  useEffect(() => {
    const stop = hold(client, JSON.parse(first) as Opening[]);
    // The next rows are held before these are let go, so what both share is not asked again.
    return () => { setTimeout(stop); };
  }, [client, first]);
  const touched = useRef(new Map<string, () => void>());
  useEffect(() => () => { touched.current.forEach(stop => stop()); touched.current.clear(); }, [client]);
  return (id: string | undefined) => {
    if (!ready || !id || held.some(item => item._id === id) || touched.current.has(id)) return;
    const row = rows.find(item => item._id === id);
    if (!row) return;
    const stop = hold(client, [opening(row)]);
    const timer = setTimeout(() => { touched.current.delete(id); stop(); }, KEEP_MS);
    touched.current.set(id, () => { clearTimeout(timer); stop(); });
  };
}
