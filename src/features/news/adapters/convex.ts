import { useMutation, useQuery } from "convex/react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";

export const useOfferedVersions = (ticketId: Id<"tickets">) => useQuery(api.versions.offered, { ticketId });
export const useVersions = (projectId: Id<"projects">) => useQuery(api.versions.list, { projectId });
export type Version = NonNullable<ReturnType<typeof useVersions>>["versions"][number];
export const useSaveVersion = () => useMutation(api.versions.save);

export const useNewsCustomers = (projectId: Id<"projects">, wanted: boolean) => useQuery(api.news.customers, wanted ? { projectId } : "skip");
export const useTakeBackNews = () => useMutation(api.line_notices.takeBack);

export const useMyNews = (projectId: Id<"projects"> | undefined) => useQuery(api.news.mine, projectId ? { projectId } : "skip");
export type News = NonNullable<ReturnType<typeof useMyNews>>[number];
export const useSeeNews = () => useMutation(api.news.seen);
