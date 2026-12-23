/**
 * Persistent staff-session policy behind three operations. Callers do not need
 * to know config creation order, deployment binding, expiry cleanup, or role
 * validation rules.
 */

import { loadOrCreateConfig, type ConfigStore } from "./config";
import { authHint, deploymentUrl, inviteHint, type Deployment } from "./deployment";
import { authError, type TicketCliError } from "./errors";
import type { CredentialStore } from "./keychain";
import type { CurrentSession, SessionTokens, TicketRemote } from "./remote";

/** Setup seeds the backend, which needs it to itself. */
export const LOCAL_SETUP_HINT = "Stop `pnpm dev`, run `pnpm agent:setup` once to add the sample data, then start it again.";

/** An auth failure a fresh login can fix, hinted for the deployment in play. */
export function credentialError(code: string, message: string, target: Deployment) {
  return authError(code, message, authHint(target));
}

type SessionAccessDeps = {
  remote: Pick<TicketRemote, "refresh" | "currentSession" | "logout">;
  /** Interactive named sign-in (Clerk, or the local test provider). */
  signIn: (url: string) => Promise<SessionTokens | null>;
  config: ConfigStore;
  credentials: CredentialStore;
  now: () => number;
  env: NodeJS.ProcessEnv;
};

export type StaffAccess = {
  url: string;
  /** The short-lived access JWT for this run. */
  token: string;
  /** When the saved session itself ends. */
  expiresAt: number;
};
type StaffSession = StaffAccess & { session: CurrentSession & { role: "staff"; expiresAt: number } };

/**
 * How much longer a reused access token must last. Commands send several calls
 * with one token, for example around an upload; tokens live about a minute.
 */
const COMMAND_MARGIN_MS = 45_000;
const CALL_MARGIN_MS = 5_000;
type AccessOptions = {
  /** An access token the deployment refused, to be replaced. */
  rejected?: string;
  /** The caller checks again before its next call, so a token about to expire will do. */
  singleCall?: boolean;
};

/** The JWT's own expiry; null for anything else, which is then never reused. */
function accessExpiry(token: string) {
  try {
    const { exp } = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8")) as { exp?: unknown };
    return typeof exp === "number" ? exp * 1000 : null;
  } catch { return null; }
}

export class TicketSessions {
  constructor(private readonly deps: SessionAccessDeps) {}

  /**
   * Binds the deployment URL and the machine client id before authenticating, so
   * a failed sign-in still leaves the deployment configured for a retry. The
   * interactive sign-in runs outside the session lock so other runs are not held
   * up for its duration.
   */
  async login(target: Deployment, urlOverride: string | undefined) {
    const { config, credentials } = this.deps;
    // The local URL follows this checkout's ports and must not be saved for others.
    if (target === "local") {
      const { url, expiresAt } = await credentials.exclusive(() => this.signInLocal(deploymentUrl(null, target, urlOverride, this.deps.env)));
      return { url, expiresAt };
    }
    const url = await credentials.exclusive(async () => {
      const saved = await loadOrCreateConfig(config);
      const url = deploymentUrl(saved, target, urlOverride, this.deps.env);
      saved.deployments[target] = { url };
      await config.save(saved);
      return url;
    });
    const tokens = await this.deps.signIn(url);
    if (!tokens) throw credentialError("SIGN_IN_FAILED", "The named sign-in did not complete.", target);
    return await credentials.exclusive(async () => {
      await this.save(target, url, tokens);
      const session = await this.deps.remote.currentSession(url, tokens.accessToken);
      if (session?.role !== "staff") {
        await this.revoke(target);
        throw authError("NOT_AUTHORIZED", "The signed-in account is not an active staff member.", inviteHint(target));
      }
      return { url, expiresAt: tokens.refreshTokenExpiresAt };
    });
  }

  /**
   * Revokes the session server-side, then drops the local record either way, so
   * an already-invalid session can still be cleaned up.
   */
  async logout(target: Deployment) {
    return await this.deps.credentials.exclusive(() => this.revoke(target));
  }

  /**
   * The credential every live Ticket operation uses: the saved access token
   * while it lasts, otherwise a rotation. The deployment authorizes each call,
   * so no separate identity read is needed. The read-rotate-write runs under the
   * session lock: concurrent runs share the first run's rotation instead of
   * spending the same single-use token.
   */
  async access(target: Deployment, options?: AccessOptions): Promise<StaffAccess> {
    return await this.deps.credentials.exclusive(() => this.currentAccess(target, options));
  }

  /** `access`, plus the account behind it, checked to be active staff. */
  async describe(target: Deployment): Promise<StaffSession> {
    return await this.deps.credentials.exclusive(async () => {
      const access = await this.currentAccess(target);
      const session = await this.deps.remote.currentSession(access.url, access.token);
      if (!session) {
        throw await this.forget(target, credentialError("SESSION_INVALID", "The saved Ticket session is no longer valid.", target));
      }
      if (session.role !== "staff") {
        await this.revoke(target);
        throw authError("NOT_AUTHORIZED", "The saved session is not a staff session.", inviteHint(target));
      }
      return { ...access, session: { ...session, role: "staff", expiresAt: access.expiresAt } };
    });
  }

  /** Caller holds the session lock. */
  private async currentAccess(target: Deployment, { rejected, singleCall }: AccessOptions = {}): Promise<StaffAccess> {
    const { config, credentials, now, env, remote } = this.deps;
    const url = deploymentUrl(target === "local" ? null : await config.load(), target, undefined, env);
    const saved = await credentials.get(target);
    if (target === "local" && (!saved || saved.url !== url)) return await this.signInLocal(url);
    if (!saved) throw credentialError("NOT_LOGGED_IN", "No saved Ticket session was found.", target);
    if (saved.url !== url) {
      throw credentialError("SESSION_DEPLOYMENT_MISMATCH", "The saved Ticket session belongs to a different deployment URL.", target);
    }
    const { access } = saved;
    const margin = singleCall ? CALL_MARGIN_MS : COMMAND_MARGIN_MS;
    if (access && access.token !== rejected && access.expiresAt - margin > now()) return { url, token: access.token, expiresAt: saved.expiresAt };
    const expired = saved.expiresAt <= now();
    const rotated = expired ? null : await remote.refresh(url, saved.token);
    if (rotated) return await this.save(target, url, rotated);
    // The disposable backend is often reset; its fixture Owner signs in again.
    if (target === "local") return await this.signInLocal(url);
    throw await this.forget(target, expired
      ? credentialError("SESSION_EXPIRED", "The saved Ticket session has expired.", target)
      : credentialError("SESSION_INVALID", "The saved Ticket session is no longer valid.", target));
  }

  private async signInLocal(url: string) {
    const tokens = await this.deps.signIn(url);
    if (!tokens) throw authError("SIGN_IN_FAILED", "The local backend has no fixture Owner.", LOCAL_SETUP_HINT);
    return await this.save("local", url, tokens);
  }

  private async save(target: Deployment, url: string, tokens: SessionTokens): Promise<StaffAccess> {
    const expiresAt = tokens.refreshTokenExpiresAt;
    const accessExpiresAt = accessExpiry(tokens.accessToken);
    await this.deps.credentials.set(target, { token: tokens.refreshToken, expiresAt, url,
      ...(accessExpiresAt === null ? {} : { access: { token: tokens.accessToken, expiresAt: accessExpiresAt } }) });
    return { url, token: tokens.accessToken, expiresAt };
  }

  /** Caller holds the session lock. */
  private async revoke(target: Deployment) {
    const credential = await this.deps.credentials.get(target);
    if (!credential) return false;
    try {
      await this.deps.remote.logout(credential.url, credential.token);
    } finally {
      await this.deps.credentials.delete(target);
    }
    return true;
  }

  /** Drops a credential the deployment or the clock has already invalidated. Caller holds the session lock. */
  private async forget(target: Deployment, error: TicketCliError) {
    await this.deps.credentials.delete(target);
    return error;
  }
}
