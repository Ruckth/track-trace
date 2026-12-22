import { useMutation, useQuery } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { countSteps, stepTotal } from "../../../../shared/ticket-steps";

export type StepPlan = NonNullable<FunctionReturnType<typeof api.steps.forTicket>>;
export type StepPart = StepPlan["parts"][number];
export type TicketStep = StepPart["steps"][number];
export type StepDecision = FunctionArgs<typeof api.steps.decide>["decision"];
export type StepLink = FunctionReturnType<typeof api.steps.links>[number];
export type StepEvent = FunctionReturnType<typeof api.steps.history>[number];

export function useTicketSteps(id: Id<"tickets">) {
  // Skipping is one tap on a square, so the square answers at once. Everything else waits for the server.
  const edit = useMutation(api.steps.edit).withOptimisticUpdate((store, { id: ticket, edit: change }) => {
    const plan = store.getQuery(api.steps.forTicket, { id: ticket });
    if (!plan || change.kind !== "skip") return;
    const parts = plan.parts.map(part => part.key !== change.part ? part : { ...part, steps: part.steps.map(step =>
      step.key === change.step && (step.state === "todo" || step.state === "skip") ? { ...step, state: change.skip ? "skip" as const : "todo" as const } : step) });
    const counts = countSteps(parts.flatMap(part => part.steps));
    store.setQuery(api.steps.forTicket, { id: ticket }, { ...plan, parts, counts, total: stepTotal(counts) });
  });
  return {
    plan: useQuery(api.steps.forTicket, { id }),
    approve: useMutation(api.steps.approve),
    edit,
    decide: useMutation(api.steps.decide),
    undo: useMutation(api.steps.undo),
  };
}

export const useStepLinks = (id: Id<"tickets">, cell: { part: string; step: string }) => useQuery(api.steps.links, { id, ...cell });

export const useStepHistory = (id: Id<"tickets">) => useQuery(api.steps.history, { id });

/** A result instead of a throw, so components stay simple. */
export async function settled<T>(action: Promise<T>): Promise<{ value: T } | { error: unknown }> {
  try { return { value: await action }; } catch (error) { return { error }; }
}
