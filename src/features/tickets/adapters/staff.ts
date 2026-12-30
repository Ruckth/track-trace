/** What only staff screens ask. A file of its own, so that customers never download it. */
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useMutation, useQuery } from "convex/react";
import { bangkokDay } from "../../../../shared/bangkok-day";

export function useToday(projectId: Id<"projects">, team: boolean) {
  // Your own view asks without `team`, as the question the first screen asks early does.
  return useQuery(api.tickets.needsToday, { projectId, day: bangkokDay(Date.now()), ...(team ? { team } : {}) });
}

/** Everybody a Ticket can be given to. */
export function useStaffNames() {
  return useQuery(api.tickets.staffNames, {});
}

/** Several ticked Tickets at once: all change or none does. */
export function useManyAdapter() {
  return { change: useMutation(api.tickets.changeMany), undo: useMutation(api.tickets.undoMany) };
}

/** New Tickets after the one with this number, also the ones further down than a list reaches. */
export function useArrivals(projectId: Id<"projects"> | undefined, after: number | undefined) {
  return useQuery(api.tickets.arrivals, projectId ? { projectId, after } : "skip");
}
