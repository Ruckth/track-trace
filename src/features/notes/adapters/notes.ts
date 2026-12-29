import { useMutation, useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";

export const useNotes = (ticketId: Id<"tickets">) => useQuery(api.ticket_notes.list, { ticketId });
export type Note = NonNullable<ReturnType<typeof useNotes>>["notes"][number];

export const useNotePeople = () => useQuery(api.ticket_notes.people, {});
export type NotePerson = NonNullable<ReturnType<typeof useNotePeople>>[number];

export const useAddNote = () => useMutation(api.ticket_notes.add);
export function useNoteActions() {
  return {
    edit: useMutation(api.ticket_notes.edit),
    undoEdit: useMutation(api.ticket_notes.undoEdit),
    remove: useMutation(api.ticket_notes.remove),
    restore: useMutation(api.ticket_notes.restore),
  };
}
