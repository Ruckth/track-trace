import { ConvexReactClient } from "convex/react";
import { ConvexAuthProvider, useAuthToken } from "@convex-dev/auth/react";
import { useEffect, type ReactNode } from "react";
import { api } from "@convex/_generated/api";
import { isWorkspacePath, linkedTicket } from "./workspace-plan";

const url = import.meta.env.VITE_CONVEX_URL;
const client = url ? new ConvexReactClient(url) : null;
// Per-tab storage: closing the tab on a shared device ends the browser session.
const storage = typeof window === "undefined" ? undefined : window.sessionStorage;
const authApi = { refreshSession: api.auth.refreshSession, signOut: api.auth.signOut, isAuthenticated: api.auth.isAuthenticated };

/** Keeps early answers until the app that reads them has arrived, on a slow line too. */
const WARM_MS = 30_000;

/** Convex Auth 2.0.0: the verified JWT is the only browser credential. */
export function BackendProvider({ children }: { children: ReactNode }) {
  return client ? <ConvexAuthProvider client={client} api={authApi} storage={storage}><WarmSession client={client} />{children}</ConvexAuthProvider> : children;
}

/**
 * Asks what the address will need while the app code is still downloading: who is
 * signed in, their Projects and the linked Ticket. The server applies the same
 * access checks, and nothing here reads or shows an answer to the wrong person:
 * the app asks the same questions again and waits for the viewer first.
 */
function WarmSession({ client }: { client: ConvexReactClient }) {
  const signedIn = useAuthToken() !== null;
  useEffect(() => client.prewarmQuery({ query: api.identity.viewer, args: {}, extendSubscriptionFor: WARM_MS }), [client]);
  useEffect(() => {
    const { pathname, search } = window.location;
    if (!signedIn || !isWorkspacePath(pathname)) return;
    client.prewarmQuery({ query: api.projects.listProjects, args: {}, extendSubscriptionFor: WARM_MS });
    const link = linkedTicket(pathname, search);
    if (!link) return;
    // Asked on its own, the Ticket also doesn't wait for the slower list answers.
    const projects = client.watchQuery(api.projects.listProjects, {});
    const stop = projects.onUpdate(() => {
      const project = readOnce(projects)?.find(item => item.key === link.project);
      if (!project) return;
      stop();
      client.prewarmQuery({ query: api.tickets.getWorkspaceTicket, args: { ticket: link.ticket, projectId: project._id }, extendSubscriptionFor: WARM_MS });
    });
    return stop;
  }, [client, signedIn]);
  return null;
}

/** A failed answer is the workspace's to report. */
function readOnce<Value>(watch: { localQueryResult(): Value | undefined }) {
  try { return watch.localQueryResult(); } catch { return undefined; }
}
