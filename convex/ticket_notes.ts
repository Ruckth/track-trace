/** Notes only the team sees: every function here is for staff. */
import { v } from "convex/values";
import { internalJobMutation, staffMutation, staffQuery } from "./functions";
import { addNote, editNote, eraseNote, listNotes, notePeople, removeNote, restoreNote, undoNoteEdit } from "./domain/ticket_notes";

const noteId = v.id("ticketNotes");

export const list = staffQuery({ name: "ticket_notes:list", args: { ticketId: v.id("tickets") }, handler: (ctx, { ticketId }) => listNotes(ctx, ticketId) });
export const people = staffQuery({ name: "ticket_notes:people", args: {}, handler: ctx => notePeople(ctx) });
export const add = staffMutation({
  name: "ticket_notes:add", args: { ticketId: v.id("tickets"), body: v.string(), requestId: v.string() },
  handler: (ctx, { ticketId, body, requestId }) => addNote(ctx, ticketId, body, requestId),
});
export const edit = staffMutation({ name: "ticket_notes:edit", args: { noteId, body: v.string() }, handler: (ctx, args) => editNote(ctx, args.noteId, args.body) });
export const undoEdit = staffMutation({ name: "ticket_notes:undoEdit", args: { noteId, editedAt: v.number() }, handler: (ctx, args) => undoNoteEdit(ctx, args.noteId, args.editedAt) });
export const remove = staffMutation({ name: "ticket_notes:remove", args: { noteId }, handler: (ctx, args) => removeNote(ctx, args.noteId) });
export const restore = staffMutation({ name: "ticket_notes:restore", args: { noteId }, handler: (ctx, args) => restoreNote(ctx, args.noteId) });
export const erase = internalJobMutation({
  name: "ticket_notes:erase", args: { noteId, deletedAt: v.number() },
  handler: (ctx, args) => eraseNote(ctx, args.noteId, args.deletedAt),
});
