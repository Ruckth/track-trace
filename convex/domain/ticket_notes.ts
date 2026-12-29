/**
 * Notes only the team sees. No function that a customer, a LINE chat, a shared page, the monthly report
 * or an AI prompt uses may import this file.
 */
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { findMentions, MAX_NOTE_LENGTH } from "../../shared/ticket-notes";
import { projectInDeployment } from "../pilot_access";
import { normalizeRequestId } from "../ticket_requests";
import { keyNameReader } from "./key_audit";
import { requireRoutingStaff, routingStaffDirectory, routingStaffReader } from "./routing_identity";
import { notifyMention } from "./staff_inbox";

/** How many of a Ticket's notes are read, newest first. */
const MAX_NOTES = 200;
const DIRECTORY_LIMIT = 200;
/** How long Undo can bring a deleted note back before its words are erased. */
export const NOTE_UNDO_MS = 10 * 60_000;

type Session = { session: Doc<"sessionAdmissions"> };

async function noteTicket(ctx: QueryCtx | MutationCtx, id: Id<"tickets">, writing = false) {
  const ticket = await ctx.db.get(id);
  if (!ticket || ticket.lifecycle === "purging" || (writing && ticket.lifecycle !== "active")
    || !await projectInDeployment(ctx, ticket.projectId)) throw new Error("TICKET_UNAVAILABLE");
  return ticket;
}

function words(value: string) {
  const body = value.trim();
  if (!body) throw new Error("REQUIRED_NOTE");
  if (body.length > MAX_NOTE_LENGTH) throw new Error("NOTE_TOO_LONG");
  return body;
}

/** The notes of a Ticket, oldest first. The caller has checked that the reader is staff. */
export async function teamNotes(ctx: QueryCtx | MutationCtx, ticketId: Id<"tickets">, limit = MAX_NOTES) {
  const rows = await ctx.db.query("ticketNotes").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).order("desc").take(MAX_NOTES);
  const staffById = routingStaffReader(ctx);
  const keyName = keyNameReader(ctx);
  return await Promise.all(rows.filter(row => row.deletedAt === undefined).slice(0, limit).reverse().map(async row => ({
    id: row._id, at: row._creationTime, body: row.body, staffId: row.staffId,
    by: (await staffById(row.staffId))?.name ?? "",
    key: row.sessionId && await keyName(row.sessionId),
    ...(row.editedAt === undefined ? {} : { editedAt: row.editedAt }),
  })));
}

export async function listNotes(ctx: QueryCtx & Session, ticketId: Id<"tickets">) {
  const me = await requireRoutingStaff(ctx, ctx.session);
  await noteTicket(ctx, ticketId);
  return (await teamNotes(ctx, ticketId)).map(({ staffId, ...note }) => ({ ...note, mine: staffId === me.staffId }));
}

/** Everybody who can be named: staff use every active Project. */
export async function notePeople(ctx: QueryCtx & Session) {
  const me = await requireRoutingStaff(ctx, ctx.session);
  return (await routingStaffDirectory(ctx, DIRECTORY_LIMIT)).map(person => ({ staffId: person.staffId, name: person.name, me: person.staffId === me.staffId }));
}

/** Who the words name, and one alert for each of them who had none yet. The writer alerts nobody else twice, and never themselves. */
async function mention(ctx: MutationCtx, ticket: Doc<"tickets">, noteId: Id<"ticketNotes">, body: string, writer: string, alerted: string[]) {
  const directory = await routingStaffDirectory(ctx, DIRECTORY_LIMIT);
  const mentions = [...new Set(findMentions(body, directory).map(found => found.person.staffId))].filter(staffId => staffId !== writer);
  const fresh = mentions.filter(staffId => !alerted.includes(staffId));
  for (const staffId of fresh) await notifyMention(ctx, ticket, staffId, noteId);
  return { mentions, alerted: [...alerted, ...fresh] };
}

export async function addNote(ctx: MutationCtx & Session, ticketId: Id<"tickets">, value: string, givenRequestId: string) {
  const me = await requireRoutingStaff(ctx, ctx.session);
  const ticket = await noteTicket(ctx, ticketId, true);
  const body = words(value);
  const requestId = normalizeRequestId(givenRequestId);
  const before = await ctx.db.query("ticketNotes").withIndex("by_request", q => q.eq("ticketId", ticketId).eq("requestId", requestId)).first();
  if (before) {
    if (before.staffId !== me.staffId || (before.before?.body ?? before.body) !== body) throw new Error("REQUEST_ID_REUSED");
    return { id: before._id, created: false };
  }
  const id = await ctx.db.insert("ticketNotes", { ticketId, staffId: me.staffId, body, mentions: [], alerted: [], sessionId: ctx.session._id, requestId });
  await ctx.db.patch(id, await mention(ctx, ticket, id, body, me.staffId, []));
  return { id, created: true };
}

/** Only the writer changes or deletes a note. */
async function ownNote(ctx: MutationCtx & Session, noteId: Id<"ticketNotes">) {
  const me = await requireRoutingStaff(ctx, ctx.session);
  const note = await ctx.db.get(noteId);
  if (!note || note.staffId !== me.staffId) throw new Error("NOTE_UNAVAILABLE");
  return { note, ticket: await noteTicket(ctx, note.ticketId, true) };
}

export async function editNote(ctx: MutationCtx & Session, noteId: Id<"ticketNotes">, value: string) {
  const { note, ticket } = await ownNote(ctx, noteId);
  const body = words(value);
  if (note.deletedAt !== undefined) throw new Error("NOTE_UNAVAILABLE");
  if (body === note.body) return false;
  await ctx.db.patch(noteId, {
    body, editedAt: Date.now(), before: { body: note.body, editedAt: note.editedAt },
    ...await mention(ctx, ticket, noteId, body, note.staffId, note.alerted),
  });
  return true;
}

export async function undoNoteEdit(ctx: MutationCtx & Session, noteId: Id<"ticketNotes">) {
  const { note, ticket } = await ownNote(ctx, noteId);
  if (note.deletedAt !== undefined || !note.before) return;
  const { body, editedAt } = note.before;
  await ctx.db.patch(noteId, { body, editedAt, before: undefined, ...await mention(ctx, ticket, noteId, body, note.staffId, note.alerted) });
}

export async function removeNote(ctx: MutationCtx & Session, noteId: Id<"ticketNotes">) {
  const { note } = await ownNote(ctx, noteId);
  if (note.deletedAt !== undefined) return;
  const deletedAt = Date.now();
  await ctx.db.patch(noteId, { deletedAt });
  await ctx.scheduler.runAfter(NOTE_UNDO_MS, internal.ticket_notes.erase, { noteId, deletedAt });
}

export async function restoreNote(ctx: MutationCtx & Session, noteId: Id<"ticketNotes">) {
  const { note } = await ownNote(ctx, noteId);
  if (note.deletedAt !== undefined) await ctx.db.patch(noteId, { deletedAt: undefined });
}

/** The end of Undo. A note deleted again since has its own time. */
export async function eraseNote(ctx: MutationCtx, noteId: Id<"ticketNotes">, deletedAt: number) {
  if ((await ctx.db.get(noteId))?.deletedAt === deletedAt) await ctx.db.delete(noteId);
}
