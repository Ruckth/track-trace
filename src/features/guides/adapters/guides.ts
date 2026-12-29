import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";

export type Guide = FunctionReturnType<typeof api.guides.list>[number];

export const useGuides = (projectId: Id<"projects">) => useQuery(api.guides.list, { projectId });
/** The answers that fit the words so far. Without words nothing is asked. */
export const useFittingGuides = (projectId: Id<"projects">, text: string | undefined) =>
  useQuery(api.guides.fitting, text === undefined ? "skip" : { projectId, text });
export const useGuide = (id: string | undefined) => useQuery(api.guides.read, id === undefined ? "skip" : { id });

export function useGuideActions() {
  return {
    openPage: useMutation(api.guides.openPage),
    count: useMutation(api.guides.count),
    missed: useMutation(api.guides.missed),
  };
}
