import type { ConvexReactClient } from "convex/react";
import { api } from "@convex/_generated/api";
import { isCustomerPath, isPhone, isWorkspacePath } from "@/app/workspace-plan";
import { firstReads } from "../list-reads";
import { askFirstPage } from "./early-pages";

/** Keeps early answers until the code that shows them has arrived, on a slow line too. */
const KEEP_MS = 30_000;

/**
 * Asks what a workspace address needs while its code is still downloading: the
 * Projects, then the linked Ticket with its messages, or else the lists. A linked
 * Ticket goes alone, because on a slow line the lists would hold up its code.
 *
 * The server applies the same access checks, and nothing here shows an answer:
 * the workspace asks the same questions and waits for the viewer first.
 */
export function askFirstQuestions(client: ConvexReactClient, { pathname, search }: Location) {
  if (!isWorkspacePath(pathname)) return;
  const keep = { extendSubscriptionFor: KEEP_MS };
  client.prewarmQuery({ query: api.projects.listProjects, args: {}, ...keep });
  whenAnswered(client.watchQuery(api.identity.viewer, {}), viewer => {
    // Someone at the other role's address is about to be sent home, and a customer without a recovery code saves one first.
    if (viewer.kind !== (isCustomerPath(pathname) ? "customer" : "staff") || (viewer.kind === "customer" && viewer.recoveryEnrollmentRequired)) return;
    whenAnswered(client.watchQuery(api.projects.listProjects, {}), projects => {
      const reads = firstReads(pathname, search, isPhone(), projects);
      if (!reads) return;
      if (reads.ticket) {
        client.prewarmQuery({ query: api.tickets.getWorkspaceTicket, args: reads.ticket, ...keep });
        whenAnswered(client.watchQuery(api.tickets.getWorkspaceTicket, reads.ticket), ticket => {
          if (ticket.hasCustomerOwner && ticket.lifecycle === "active") askFirstPage(client, api.conversations.page, { id: ticket._id }, 10, KEEP_MS);
        });
        return;
      }
      for (const args of reads.lists) askFirstPage(client, api.tickets.pageTickets, args, 20, KEEP_MS);
      if (reads.showTotals) client.prewarmQuery({ query: api.tickets.laneTotals, args: { projectId: reads.projectId }, ...keep });
    });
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
