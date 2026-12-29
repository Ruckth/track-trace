import type { ConvexReactClient } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { isCustomerPath, isPhone, isWorkspacePath } from "@/app/workspace-plan";
import { lastSeen } from "@/lib/last-seen";
import { firstReads } from "../list-reads";
import { bangkokDay } from "../../../../shared/bangkok-day";
import { askFirstPage, FIRST_MESSAGES } from "./early-pages";

/** Keeps early answers until the code that shows them has arrived, on a slow line too. */
const KEEP_MS = 30_000;
/** Links made by the app hold the ID of an issue. Ones typed by hand can hold its number, which the server has to look up. */
const TICKET_ID = /^[a-z0-9]{32}$/;

/**
 * Asks what a workspace address needs while its code is still downloading: the
 * Projects, then the linked Ticket with its messages or its question, or else
 * the lists. A linked Ticket goes alone, because on a slow line the lists would
 * hold up its code. A customer who comes back has their Projects from before,
 * so nothing waits for them.
 *
 * The server applies the same access checks, and nothing here shows an answer:
 * the workspace asks the same questions and waits for the viewer first.
 */
export function askFirstQuestions(client: ConvexReactClient, { pathname, search }: Location) {
  if (!isWorkspacePath(pathname)) return;
  const keep = { extendSubscriptionFor: KEEP_MS };
  const ask = (projects: FunctionReturnType<typeof api.projects.listProjects>) => {
    const reads = firstReads(pathname, search, isPhone(), projects);
    if (!reads) return;
    if (reads.ticket) {
      client.prewarmQuery({ query: api.tickets.getWorkspaceTicket, args: reads.ticket, ...keep });
      const messagesOf = (id: Id<"tickets">) => {
        askFirstPage(client, api.conversations.page, { id }, FIRST_MESSAGES, KEEP_MS);
        client.prewarmQuery({ query: api.conversations.progress, args: { id }, ...keep });
      };
      if (reads.ask) client.prewarmQuery({ query: api.asks.get, args: { id: reads.ask }, ...keep });
      else if (TICKET_ID.test(reads.ticket.ticket)) messagesOf(reads.ticket.ticket as Id<"tickets">);
      else whenAnswered(client.watchQuery(api.tickets.getWorkspaceTicket, reads.ticket), ticket => {
        if (ticket.hasCustomerOwner && ticket.lifecycle === "active") messagesOf(ticket._id);
      });
      return;
    }
    for (const args of reads.lists) askFirstPage(client, api.tickets.pageTickets, args, 20, KEEP_MS);
    for (const args of reads.staffLists) askFirstPage(client, api.tickets.pageStaffTickets, args, 20, KEEP_MS);
    if (reads.today) client.prewarmQuery({ query: api.tickets.needsToday, args: { projectId: reads.projectId, person: "me", day: bangkokDay(Date.now()) }, ...keep });
    if (reads.showTotals) client.prewarmQuery({ query: api.tickets.laneTotals, args: { projectId: reads.projectId }, ...keep });
  };
  client.prewarmQuery({ query: api.projects.listProjects, args: {}, ...keep });
  const before = isCustomerPath(pathname) ? lastSeen<Parameters<typeof ask>[0]>("projects") : undefined;
  const requested = new URLSearchParams(search).get("project")?.trim().toUpperCase();
  if (before?.length && (!requested || before.some(project => project.key === requested))) { ask(before); return; }
  whenAnswered(client.watchQuery(api.identity.viewer, {}), viewer => {
    // Someone at the other role's address is about to be sent home, and a customer without a recovery code saves one first.
    if (viewer.kind !== (isCustomerPath(pathname) ? "customer" : "staff") || (viewer.kind === "customer" && viewer.recoveryEnrollmentRequired)) return;
    whenAnswered(client.watchQuery(api.projects.listProjects, {}), ask);
  });
}

/** Runs once, with the first answer there is. A failed one is the workspace's to report. */
function whenAnswered<Value>(watch: { onUpdate(look: () => void): () => void; localQueryResult(): Value | undefined }, then: (value: NonNullable<Value>) => void) {
  const stop = watch.onUpdate(look);
  const giveUp = setTimeout(stop, KEEP_MS);
  function look() {
    let value: Value | undefined;
    try { value = watch.localQueryResult(); } catch { return; }
    if (value === undefined || value === null) return;
    clearTimeout(giveUp);
    stop();
    then(value);
  }
  look();
}
