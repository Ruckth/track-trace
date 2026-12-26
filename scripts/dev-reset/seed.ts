import assert from "node:assert/strict";
import type { ConvexHttpClient } from "convex/browser";
import { api } from "../../convex/_generated/api";

type Client = Pick<ConvexHttpClient, "query" | "mutation" | "action">;

/**
 * Fresh installation only, as the named Owner's live session (bootstrapped and
 * signed in beforehand). Customers sign in with Clerk and join by invitation, so
 * none are made here. All writes use registered commands, including totals and audit.
 */
export async function seedDevelopment(owner: Client) {
  assert.equal((await owner.query(api.identity.viewer, {}))?.kind, "staff", "seed requires a signed-in Owner");
  assert.equal((await owner.query(api.projects.listProjects, {})).length, 0, "seed requires empty Projects");
  const projects = [];
  for (const [key, name] of [["POS", "Point of Sale"], ["APP", "Customer App"]]) {
    projects.push(await owner.mutation(api.projects.createProject, { key, name }));
  }
  for (const project of projects) {
    for (const [index, title] of ["Printer calibration", "Receipt alignment", "Payment confirmation"].entries()) {
      const result = await owner.mutation(api.tickets.createTextTicket, {
        projectKey: project.key, requestId: `dev-seed-${project.key}-${index}`,
        title, description: "Disposable development example",
      });
      assert.equal(result.ticket.ticketNumber, index + 1);
      if (index) await owner.mutation(api.tickets.updateTicketStatus, {
        id: result.ticket._id, expectedVersion: 0, status: index === 1 ? "acknowledged" : "in_progress",
      });
    }
  }
  // Verification returns the example dataset to the deterministic starting state.
  for (const project of projects) {
    const page = await owner.query(api.tickets.pageTickets, { projectId: project._id, lifecycle: "active", paginationOpts: { numItems: 50, cursor: null } });
    assert.deepEqual(page.page.map(ticket => ticket.ticketNumber), [3, 2, 1]);
    const totals = await owner.query(api.tickets.laneTotals, { projectId: project._id });
    assert.equal(totals.new, 1); assert.equal(totals.acknowledged, 1); assert.equal(totals.in_progress, 1);
    const search = await owner.query(api.tickets.searchTickets, { projectId: project._id, lifecycle: "active", search: `${project.key}-0001` });
    assert.equal(search.matches[0]?._id, page.page[2]._id);
    const id = page.page[1]._id;
    const edit = await owner.mutation(api.tickets.editTicket, { id, title: "Receipt alignment updated", description: "Disposable development example", expectedVersion: 1 });
    assert.ok(edit.eventId);
    const undo = await owner.mutation(api.tickets.undoTicketEdit, { eventId: edit.eventId, expectedVersion: edit.version });
    const archived = await owner.mutation(api.tickets.archiveTicket, { id, expectedVersion: undo.version });
    await owner.mutation(api.tickets.restoreTicket, { id, expectedVersion: archived.version });
    assert.deepEqual(await owner.query(api.tickets.laneTotals, { projectId: project._id }), totals);
  }
  return { ok: true, checks: ["named Owner session", "two Projects", "six numbered Tickets", "workflow totals", "reference search", "edit/undo", "archive/restore"] };
}
