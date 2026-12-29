import { useAction, useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";

export function useLineBots(projectId: Id<"projects">) {
  return useQuery(api.line.listBots, { projectId });
}
export type LineBot = NonNullable<ReturnType<typeof useLineBots>>[number];

export function useLineChats(botId: Id<"lineBots">) {
  return useQuery(api.line.listChats, { botId });
}
export type LineChat = NonNullable<ReturnType<typeof useLineChats>>[number];

/** Who wrote to the bot in this chat, newest first, and whether each is our own team. */
export const useLinePeople = (chatId: LineChat["_id"]) => useQuery(api.line.listPeople, { chatId });
export const useSetTeam = () => useMutation(api.line.setTeam);
export const useReadLineNames = () => useAction(api.line.readNames);

export function useLineActions() {
  return {
    add: useAction(api.line.addBot),
    updateCredentials: useAction(api.line.updateCredentials),
    remove: useAction(api.line.removeChat),
    updateBot: useMutation(api.line.updateBot),
    updateChat: useMutation(api.line.updateChat),
    setChatState: useMutation(api.line.setChatState),
    setAssistantEnabled: useMutation(api.line.setAssistantEnabled),
  };
}

export function useLineAiSettings(projectId: Id<"projects">) {
  return useQuery(api.line_ai_settings.get, { projectId });
}

export function useLineAiSetupActions() {
  return {
    testAndSave: useAction(api.line_ai_settings.testAndSave),
    disable: useMutation(api.line_ai_settings.disable),
    setPaused: useMutation(api.line_ai_settings.setPaused),
    setChoiceModel: useAction(api.line_ai_settings.setChoiceModel),
  };
}

export function useWorkQuestion(projectId: Id<"projects">) {
  return useQuery(api.line_work.get, { projectId });
}
export const useSaveWorkQuestion = () => useMutation(api.line_work.save);

export function useLineAiReviews(projectId: Id<"projects">) {
  return usePaginatedQuery(api.line_ai_reviews.list, { projectId }, { initialNumItems: 25 });
}

export type LineAiDraft = Extract<ReturnType<typeof useLineAiReviews>["results"][number], { state: "review" }>;

export function useLineAiReplies(projectId: Id<"projects">) {
  return usePaginatedQuery(api.line_ai_reviews.listReplies, { projectId }, { initialNumItems: 20 });
}

export function useLineAiReviewActions() {
  return {
    approve: useMutation(api.line_ai_reviews.approve),
    dismiss: useMutation(api.line_ai_reviews.dismiss),
    retryReply: useMutation(api.line_ai_reviews.retryReply),
  };
}

export function useCaptureSettings(projectId: Id<"projects">) {
  return useQuery(api.line_capture.settings, { projectId });
}
export function useCaptureIntakes(projectId: Id<"projects">, view: "open" | "done") {
  return usePaginatedQuery(api.line_capture.list, { projectId, view }, { initialNumItems: 10 });
}
export type CaptureIntake = ReturnType<typeof useCaptureIntakes>["results"][number];

export function useCaptureActions() {
  return {
    setProject: useMutation(api.line_capture.setProjectCapture),
    setChat: useMutation(api.line_capture.setChatCapture),
    finish: useMutation(api.line_capture.finish),
    acknowledge: useMutation(api.line_capture.acknowledgeCorrection),
  };
}

export function useCaptureLinkTarget(projectKey: string, ticketNumber?: number) {
  return useQuery(api.tickets.getTicketByTicketNumber, ticketNumber === undefined ? "skip" : { projectKey, ticketNumber });
}

export function useCaptureMedia(intakeId: Id<"lineCaptureIntakes">) {
  return useQuery(api.line_capture_media.list, { intakeId });
}

export function useLineNotices(projectId: Id<"projects">) {
  return useQuery(api.line_notices.list, { projectId });
}
export type LineNotice = NonNullable<ReturnType<typeof useLineNotices>>["notices"][number];

export function useLineNoticeActions() {
  return {
    count: useAction(api.line_notices.count),
    send: useAction(api.line_notices.send),
    end: useAction(api.line_notices.end),
    retry: useAction(api.line_notices.retry),
    undo: useMutation(api.line_notices.undo),
    takeBack: useMutation(api.line_notices.takeBack),
  };
}
export type NoticeCount = Awaited<ReturnType<ReturnType<typeof useLineNoticeActions>["count"]>>;
