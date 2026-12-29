import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";

export function useReadyAnswers(projectId: Id<"projects">) {
  return useQuery(api.line_ready.list, { projectId });
}
export type ReadyList = NonNullable<ReturnType<typeof useReadyAnswers>>;
export type ReadyAnswer = ReadyList["answers"][number];

export function useLineQuestion(id: string) {
  return useQuery(api.line_ready.question, { id });
}

export function useAnswerPages(projectId: Id<"projects">) {
  return useQuery(api.line_ready.pages, { projectId });
}

export function useReadyActions() {
  return {
    save: useMutation(api.line_ready.save),
    setOn: useMutation(api.line_ready.setOn),
    setInApp: useMutation(api.line_ready.setInApp),
    remove: useMutation(api.line_ready.remove),
    restore: useMutation(api.line_ready.restore),
    send: useMutation(api.line_ready.send),
    fromPage: useAction(api.line_ready.fromPage),
  };
}
