import { useMutation, useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";

/** The customer's sent reports of one Project. */
export function useMyReports(projectId: Id<"projects"> | undefined) {
  return useQuery(api.customer_reports.mine, projectId ? { projectId } : "skip");
}

export const useMyReport = (id: string) => useQuery(api.customer_reports.get, { id });
export type MyReport = NonNullable<ReturnType<typeof useMyReport>>;

export const useStaffReports = (projectId: Id<"projects">) => useQuery(api.customer_reports.list, { projectId });
export type StaffReport = NonNullable<ReturnType<typeof useStaffReports>>[number];

export function useStaffReportActions() {
  return {
    edit: useMutation(api.customer_reports.edit),
    send: useMutation(api.customer_reports.send),
    sendAll: useMutation(api.customer_reports.sendAll),
    undo: useMutation(api.customer_reports.undo),
    skip: useMutation(api.customer_reports.skip),
    restore: useMutation(api.customer_reports.restore),
    remake: useMutation(api.customer_reports.remake),
  };
}
