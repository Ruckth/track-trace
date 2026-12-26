/** Whether this tab holds a sign-in (src/app/convex-provider.tsx keeps it per tab). The server still decides whether it is any good. */
export function hasSavedSession() {
  try { return Object.keys(window.sessionStorage).some(key => key.startsWith("__convexAuthJWT")); }
  catch { return false; }
}
