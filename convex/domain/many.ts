/**
 * Several ticked Tickets at once: one person, status or tag for all, with one Undo. It is the rule of
 * `./ticket update` for many Tickets (domain/agent.ts): every one changes or none does, and each change is
 * made by the operation that changes one Ticket, so alerts, LINE news and audit events are those.
 */
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import { errorCode } from "../../shared/errors";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { requireCurrentVersion } from "../../shared/ticket-state";
import { closingValidator } from "../closing_schema";
import { hasCustomer } from "../authz";
import { ticketStatus } from "../schema";
import { cleanClosing } from "../../shared/ticket-closing";
import { declined } from "../../shared/request";
import { chatLink, lineTalkOn } from "./line_news";
import { mutationOperation } from "./operation";
import { changeStatus, undoTicketStatus } from "./operations";
import { countLoadOnce } from "./staff_load";
import { setTicketTags } from "./tags";
import { assign, undoAssign } from "./ticket_assignment";

/** The most Tickets changed in one press. */
export const MAX_TICKED = 25;

/** How to take back the change of one Ticket. It holds while the Ticket is as the change left it. */
const undoValidator = v.union(
  v.object({ kind: v.literal("status"), eventId: v.id("ticketEvents"), version: v.number() }),
  v.object({ kind: v.literal("person"), eventId: v.id("ticketAssignmentEvents") }),
  v.object({ kind: v.literal("tags"), id: v.id("tickets"), tagIds: v.array(v.id("ticketTags")), version: v.number() }),
);

export const changeMany = mutationOperation({
  args: {
    /**
     * The Tickets, each as the person saw it: its version, and for a resolve the questions that were open on it.
     * Whatever a colleague did since refuses the whole change, as it would for one Ticket.
     */
    tickets: v.array(v.object({ id: v.id("tickets"), version: v.number(), asks: v.optional(v.array(v.id("customerAsks"))) })),
    /** Null takes the Tickets from whoever has them. */
    assignee: v.optional(v.union(v.string(), v.null())),
    status: v.optional(ticketStatus),
    /** The lines every customer of these Tickets reads; only with status done. */
    closing: v.optional(closingValidator),
    /** The version that fixed them all, by name; only with status done. */
    fixedIn: v.optional(v.string()),
    addTag: v.optional(v.id("ticketTags")),
  },
  handler: async (ctx, args) => {
    const { tickets, status, assignee, addTag } = args;
    const fields = [assignee !== undefined, status !== undefined, addTag !== undefined].filter(Boolean).length;
    if (fields !== 1 || tickets.length < 1 || tickets.length > MAX_TICKED || new Set(tickets.map(seen => seen.id)).size !== tickets.length
      || (args.closing || args.fixedIn !== undefined) && status !== "done") throw new Error("INVALID_INPUT");
    const closing = args.closing && cleanClosing(args.closing);
    const undo: (typeof undoValidator.type)[] = [];
    const changeOne = async ({ id, version: seen, asks }: (typeof tickets)[number], doc: Doc<"tickets">) => {
      requireCurrentVersion(doc, seen);
      if (status !== undefined) {
        // They say what was fixed. A Request its customer said no to is only closed: there the lines would be the reason.
        const fixes = doc.status !== status && !declined(doc);
        // The lines are for whoever reads them: a Ticket nobody outside sees is only resolved.
        const read = closing && fixes && (hasCustomer(doc) || lineTalkOn() && !!await chatLink(ctx, id));
        const { eventId, version } = await changeStatus(ctx, { id, status, expectedVersion: seen, ...(asks ? { seenAsks: asks } : {}), ...(read ? { closing } : {}),
          ...(fixes && args.fixedIn !== undefined ? { fixedIn: args.fixedIn } : {}) }, "staff");
        if (eventId) undo.push({ kind: "status", eventId, version });
      } else if (assignee !== undefined) {
        const person = assignee ?? undefined;
        if (doc.assigneeStaffId === person) return;
        const { eventId } = await assign.handler(ctx, {
          ticketId: id, expectedVersion: seen, area: doc.assignment?.area, assignee: person, held: doc.assignment?.held ?? false,
        });
        undo.push({ kind: "person", eventId });
      } else {
        const tagIds = doc.tagIds ?? [];
        if (tagIds.includes(addTag!)) return;
        const { version } = await setTicketTags.handler(ctx, { id, tagIds: [...tagIds, addTag!], expectedVersion: seen });
        undo.push({ kind: "tags", id, tagIds, version });
      }
    };
    await countLoadOnce(ctx, async () => { for (const picked of tickets) {
      const doc = await ctx.db.get(picked.id);
      if (!doc || doc.lifecycle !== "active") throw new Error("TICKET_UNAVAILABLE");
      try { await changeOne(picked, doc); }
      catch (error) {
        // Which Ticket it was, so the person knows what to look at. Nothing has changed: the whole press is undone.
        const code = errorCode(error);
        throw code ? new ConvexError({ code, ref: formatTicketNumber(doc.ticketNumber, doc.projectKey) }) : error;
      }
    } });
    return { undo };
  },
});

export const undoMany = mutationOperation({
  args: { undo: v.array(undoValidator) },
  handler: async (ctx, { undo }) => {
    if (undo.length > MAX_TICKED) throw new Error("INVALID_INPUT");
    await countLoadOnce(ctx, async () => { for (const step of undo) {
      if (step.kind === "status") await undoTicketStatus.handler(ctx, { eventId: step.eventId, expectedVersion: step.version });
      else if (step.kind === "person") await undoAssign.handler(ctx, { eventId: step.eventId });
      else await setTicketTags.handler(ctx, { id: step.id as Id<"tickets">, tagIds: step.tagIds, expectedVersion: step.version });
    } });
    return null;
  },
});
