import { useCallback } from "react";
import { useConvex } from "convex/react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { useAccessToken } from "@/app/adapter";

/** After an ambiguous write, a one-off HTTP read avoids returning a cached subscription value. */
export function useFreshTicketStatus() {
  const read = useFreshTicket();
  return useCallback(async (projectId: Id<"projects">, id: Id<"tickets">) => (await read(projectId, id))?.status ?? null, [read]);
}

async function loadConvexHttpClient() {
  return (await import("convex/browser")).ConvexHttpClient;
}

/** The authorized current status, lifecycle, version and open work by ID, or null when the Ticket is unavailable to this session. */
export function useFreshTicket() {
  const client = useConvex();
  // The one-off client carries the live session's access token as its auth header.
  const accessToken = useAccessToken();
  return useCallback(async (projectId: Id<"projects">, id: Id<"tickets">) => {
    const ConvexHttpClient = await loadConvexHttpClient();
    const reader = new ConvexHttpClient(client.url, {
      fetch: (input, options) => fetch(input, { ...options, cache: "no-store", signal: AbortSignal.timeout(15_000) }),
    });
    if (accessToken) reader.setAuth(accessToken);
    const result = await reader.query(api.tickets.getWorkspaceTicket, { projectId, ticket: id });
    return result ? { status: result.status, lifecycle: result.lifecycle, version: result.version, steps: result.steps, openAsks: result.openAsks } : null;
  }, [client, accessToken]);
}
