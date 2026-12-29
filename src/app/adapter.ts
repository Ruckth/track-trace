import { useEffect } from "react";
import { useAction, useConvex, useConvexAuth, useMutation, useQuery } from "convex/react";
import { useAuthActions, useAuthToken } from "@convex-dev/auth/react";
import { useOauth } from "@convex-dev/auth/methods/oauth/react";
import { useOauthSignIn } from "@convex-dev/auth/methods/oauth/react";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";
import { forgetLastSeen, useLastSeen } from "@/lib/last-seen";
import { isCustomerPath, isWorkspacePath } from "./workspace-plan";

type TokenResult = { status: "complete"; tokens: { accessToken: string; refreshToken: string; refreshTokenExpiresAt: number; userId: string } }
  | { status: "error"; userError: { error: string; retryAfterMs?: number } };

/** Only customers get their last screen back; it holds nothing for staff. */
const onCustomerPage = (name: string) => isCustomerPath(window.location.pathname) && isWorkspacePath(window.location.pathname) ? name : undefined;

/**
 * The live session's principal, or null when signed out, stale or disabled.
 * Without a saved session the server can only answer null, so a visitor sees
 * the sign-in form without waiting for it. A customer who comes back is who
 * they were a moment ago until the server says otherwise: that opens only what
 * this tab showed last, and every read and change is still checked there.
 */
export function useViewer() {
  const viewer = useQuery(api.identity.viewer, {});
  const { isLoading } = useConvexAuth();
  const token = useAuthToken();
  // Queries wait for the token once it is read, so nothing is asked without it.
  const last = useLastSeen(token === null ? undefined : onCustomerPage("viewer"),
    viewer?.kind === "customer" && !viewer.recoveryEnrollmentRequired ? viewer : undefined);
  const ended = viewer !== undefined && (viewer?.kind !== "customer" || viewer.recoveryEnrollmentRequired);
  useEffect(() => { if (ended) forgetLastSeen(); }, [ended]);
  if (viewer !== undefined) return viewer;
  return !isLoading && token === null ? null : last;
}

export function useSessionActions() {
  const { signOut } = useAuthActions();
  return { signOut };
}

/** The access token of this session, for a request that goes to a Worker. */
export function useAccessToken() { return useAuthToken(); }

/** Sign-in results are stored only after the server committed admission. */
function useSessionResult() {
  const { setSession } = useAuthActions();
  return async (result: TokenResult) => {
    if (result.status === "complete") await setSession(result.tokens);
    return result;
  };
}

export function usePasswordSignIn() {
  const signIn = useAction(api.auth.signInWithPassword);
  const store = useSessionResult();
  return async (username: string, password: string) => await store(await signIn({ username, password }));
}

export function useInvitationSignUp() {
  const signUp = useMutation(api.auth.signUpWithInvitation);
  const store = useSessionResult();
  return async (input: { invitation: string; username: string; displayName: string; password: string }) =>
    await store(await signUp(input) as TokenResult);
}

export function useGoogleSignIn() {
  const { signIn } = useOauthSignIn({ providerName: "clerk", startSignIn: api.auth.startSignInWithClerk, completeSignIn: api.auth.completeSignInWithClerk });
  const { flowError } = useOauth();
  return { signIn, flowError };
}

/** Disposable local backend only: stands in for Google with a seeded staff member. */
export function useLocalFixtureSignIn() {
  const signIn = useMutation(api.auth.signInLocalFixture);
  const store = useSessionResult();
  return async (email: string) => await store(await signIn({ email }) as TokenResult);
}

export function useRecovery() { return useMutation(api.auth.recoverWithCode); }
export function useChangePassword() { return useMutation(api.auth.changePassword); }
export function useConfirmRecoveryEnrollment() { return useMutation(api.identity.confirmRecoveryEnrollment); }
export function useCreateRecoveryCode() { return useMutation(api.identity.createRecoveryCode); }

export function useCustomerInvitation(invitation: string) {
  return {
    preview: useQuery(api.identity.previewCustomerInvitation, invitation ? { invitation } : "skip"),
    join: useMutation(api.identity.joinWithInvitation),
    enroll: useMutation(api.identity.enrollClerkCustomer),
  };
}

export function useStaffInvitation(invitation: string) {
  return {
    preview: useQuery(api.identity.previewStaffInvitation, invitation ? { invitation } : "skip"),
    sendCode: useAction(api.identity.sendChallengeCode),
    accept: useMutation(api.identity.acceptStaffInvitation),
  };
}

export function useTeamAdministration(open: boolean) {
  return {
    team: useQuery(api.identity.listTeam, open ? {} : "skip"),
    invite: useMutation(api.identity.inviteStaff),
    reissue: useMutation(api.identity.reissueStaffInvitation),
    revoke: useMutation(api.identity.revokeStaffInvitation),
    sendCode: useAction(api.identity.sendChallengeCode),
    setRole: useMutation(api.identity.setStaffRole),
    setAccess: useMutation(api.identity.setStaffAccess),
    changeGoogleBinding: useMutation(api.identity_staff_recovery.changeBinding),
  };
}

export function useProjects() { return useLastSeen(onCustomerPage("projects"), useQuery(api.projects.listProjects, {})); }
export function useCreateProject() { return useMutation(api.projects.createProject); }
export function useProjectMembers(projectId: Id<"projects">, open: boolean, owner: boolean) {
  return {
    members: useQuery(api.projects.listProjectMembers, open ? { projectId } : "skip"),
    invitations: useQuery(api.identity.listCustomerInvitations, open && owner ? { projectId } : "skip"),
    createInvitation: useMutation(api.identity.createCustomerInvitation),
    revokeInvitation: useMutation(api.identity.revokeCustomerInvitation),
    removeMember: useMutation(api.projects.removeProjectMember),
    setAccess: useMutation(api.identity.setCustomerAccess),
  };
}

/** For a mutation that is sent from outside a component's own hooks, as the one at sign-out is. */
export const useBackendClient = useConvex;
export type BackendClient = ReturnType<typeof useConvex>;
