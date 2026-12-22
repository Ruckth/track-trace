import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";

export function useStaffInbox(projectId: Id<"projects">) {
  const args = { projectId };
  return {
    items: usePaginatedQuery(api.staff_inbox.page, args, { initialNumItems: 20 }),
    settings: useQuery(api.staff_inbox.settings, args),
    setPreference: useMutation(api.staff_inbox.setPreference),
    markRead: useMutation(api.staff_inbox.markRead),
  };
}

/** Unread staff items in this Project, counted up to 10. */
export function useStaffUnread(projectId: Id<"projects">) {
  return useQuery(api.staff_inbox.unreadCount, { projectId }) ?? 0;
}

export function useStaffMarkTicketRead() {
  return useMutation(api.staff_inbox.markTicketRead);
}
