import { useMutation, usePaginatedQuery, useQueries, useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";

export const useOfferedVersions = (ticketId: Id<"tickets">) => useQuery(api.versions.offered, { ticketId });
export const useVersions = (projectId: Id<"projects">) => useQuery(api.versions.list, { projectId });
export type Version = NonNullable<ReturnType<typeof useVersions>>["versions"][number];
export const useVersionFixes = (versionId: Id<"projectVersions">) => usePaginatedQuery(api.versions.fixes, { versionId }, { initialNumItems: 50 });
export type VersionFix = ReturnType<typeof useVersionFixes>["results"][number];
export const useAddVersion = () => useMutation(api.versions.add);
export const useChangeVersion = () => useMutation(api.versions.change);
/** Whether a close in this Project can name a version. A backend one release behind answers no. */
export function useHasVersions(projectId: Id<"projects"> | undefined) {
  const { used } = useQueries(projectId ? { used: { query: api.versions.used, args: { projectId } } } : {}) as { used?: boolean | Error };
  return used === true;
}

export const useNewsCustomers = (projectId: Id<"projects">, wanted: boolean) => useQuery(api.news.customers, wanted ? { projectId } : "skip");
export const useTakeBackNews = () => useMutation(api.line_notices.takeBack);

export const useMyNews = (projectId: Id<"projects"> | undefined) => useQuery(api.news.mine, projectId ? { projectId } : "skip");
export type News = NonNullable<ReturnType<typeof useMyNews>>[number];
export const useSeeNews = () => useMutation(api.news.seen);
