import { useEffect, useState } from "react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { countSteps, stepTotal } from "../../../../shared/ticket-steps";

export type StepPlan = NonNullable<FunctionReturnType<typeof api.steps.forTicket>>;
export type StepPart = StepPlan["parts"][number];
export type TicketStep = StepPart["steps"][number];
/** The customer still has this step's question, so it waits for them and not for staff. */
export const withCustomer = (step: TicketStep) => step.ask?.state === "open";
export const shownState = (step: TicketStep) => withCustomer(step) ? "asked" as const : step.state;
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

/** A viewing address lasts an hour; the link to open the page elsewhere is renewed before that. */
const RENEW_MS = 25 * 60 * 1000;

/** `frame` never changes while the page is shown, so it does not reload; `fresh` can be opened at any time. Null: nothing to show. */
export function useStepPage(id: Id<"tickets">, pageId: Id<"ticketPages">, path: string) {
  const open = useMutation(api.pages.openStaffPage);
  const [address, setAddress] = useState<{ frame: string; fresh: string } | null | undefined>(undefined);
  useEffect(() => {
    let active = true;
    const load = async () => {
      const result = await settled(open({ id, pageId, path }));
      const url = "value" in result ? result.value : null;
      if (active) setAddress(before => url ? { frame: before?.frame ?? url, fresh: url } : before ?? null);
    };
    void load();
    const timer = setInterval(() => { void load(); }, RENEW_MS);
    return () => { active = false; clearInterval(timer); };
  }, [open, id, pageId, path]);
  return address;
}

export const useStepHistory = (id: Id<"tickets">) => useQuery(api.steps.history, { id });

/** A result instead of a throw, so components stay simple. */
export async function settled<T>(action: Promise<T>): Promise<{ value: T } | { error: unknown }> {
  try { return { value: await action }; } catch (error) { return { error }; }
}
