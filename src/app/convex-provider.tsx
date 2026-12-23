import { ConvexReactClient } from "convex/react";
import { ConvexAuthProvider, useAuthToken } from "@convex-dev/auth/react";
import { useEffect, type ReactNode } from "react";
import { api } from "@convex/_generated/api";
import { askFirstQuestions } from "@/features/tickets/adapters/first-questions";

const url = import.meta.env.VITE_CONVEX_URL;
const client = url ? new ConvexReactClient(url) : null;
// Per-tab storage: closing the tab on a shared device ends the browser session.
const storage = typeof window === "undefined" ? undefined : window.sessionStorage;
const authApi = { refreshSession: api.auth.refreshSession, signOut: api.auth.signOut, isAuthenticated: api.auth.isAuthenticated };

/** Convex Auth 2.0.0: the verified JWT is the only browser credential. */
export function BackendProvider({ children }: { children: ReactNode }) {
  return client ? <ConvexAuthProvider client={client} api={authApi} storage={storage}><WarmSession client={client} />{children}</ConvexAuthProvider> : children;
}

/** Asks who is signed in, and what their workspace opens with, while the app code is still downloading. */
function WarmSession({ client }: { client: ConvexReactClient }) {
  const signedIn = useAuthToken() !== null;
  useEffect(() => client.prewarmQuery({ query: api.identity.viewer, args: {}, extendSubscriptionFor: 30_000 }), [client]);
  useEffect(() => { if (signedIn) askFirstQuestions(client, window.location); }, [client, signedIn]);
  return null;
}
