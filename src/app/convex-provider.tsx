import { ConvexReactClient } from "convex/react";
import { ConvexAuthProvider, useAuthToken } from "@convex-dev/auth/react";
import { useEffect, type ReactNode } from "react";
import { api } from "@convex/_generated/api";
import { isWorkspacePath } from "./workspace-preload";

const url = import.meta.env.VITE_CONVEX_URL;
const client = url ? new ConvexReactClient(url) : null;
// Per-tab storage: closing the tab on a shared device ends the browser session.
const storage = typeof window === "undefined" ? undefined : window.sessionStorage;
const authApi = { refreshSession: api.auth.refreshSession, signOut: api.auth.signOut, isAuthenticated: api.auth.isAuthenticated };

/** Convex Auth 2.0.0: the verified JWT is the only browser credential. */
export function BackendProvider({ children }: { children: ReactNode }) {
  return client ? <ConvexAuthProvider client={client} api={authApi} storage={storage}><WarmProjects />{children}</ConvexAuthProvider> : null;
}

/**
 * A workspace first asks who is signed in and then for their Projects. Asking
 * both together opens it one round trip sooner. The server applies the same
 * access checks, and nothing reads this result until the viewer is settled.
 */
function WarmProjects() {
  const signedIn = useAuthToken() !== null;
  useEffect(() => {
    if (signedIn && isWorkspacePath(window.location.pathname)) client?.prewarmQuery({ query: api.projects.listProjects, args: {} });
  }, [signedIn]);
  return null;
}
