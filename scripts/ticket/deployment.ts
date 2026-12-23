/**
 * Which deployment a command talks to, and how that choice is phrased back to
 * the caller.
 *
 * Development is the default everywhere, and its URL is the one this repository
 * records, so a new machine needs no configuration. Production is only ever
 * reached when `--prod` was passed, and this checkout's disposable backend with
 * `--local`. Every URL source, hint and Keychain item is keyed by this target
 * rather than inferred from another one.
 */

import { authError, EXIT, TicketCliError } from "./errors";
import type { TicketConfig } from "./config";

export type Deployment = "dev" | "prod" | "local";

/**
 * A malformed or unsafe URL is a usage error with no hint: the caller has to
 * supply a different value, not run a different command.
 */
function invalidUrlError(message: string) {
  return new TicketCliError("INVALID_DEPLOYMENT_URL", message, EXIT.usage);
}

/** The `--prod` or `--local` suffix a caller must repeat to stay on the same deployment. */
function deploymentFlag(target: Deployment) {
  return target === "dev" ? "" : ` --${target}`;
}

function deploymentLabel(target: Deployment) {
  return { dev: "development", prod: "production", local: "local" }[target];
}

/** A copy-and-paste `./ticket …` command for the deployment in play. */
export function ticketCommand(command: string, target: Deployment) {
  return `./ticket ${command}${deploymentFlag(target)}`;
}

/** How long `login` waits for the browser. */
export const SIGN_IN_MINUTES = 5;

/** Says that a person is needed, so an agent asks for one instead of retrying. */
export function authHint(target: Deployment) {
  return `Run \`${ticketCommand("login", target)}\`. It opens the browser and waits up to ${SIGN_IN_MINUTES} minutes for a person to sign in.`;
}

/** Signing in again cannot help an account that nobody has invited. */
export function inviteHint(target: Deployment) {
  return `Ask an Owner to invite this account under Team in the app, accept the invitation, then run \`${ticketCommand("login", target)}\`.`;
}

export function normalizeDeploymentUrl(value: string) {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw invalidUrlError("The deployment URL is not a valid URL.");
  }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw invalidUrlError("The deployment URL must be an http(s) origin without credentials, a query, or a fragment.");
  }
  return url.toString().replace(/\/$/, "");
}

/**
 * The variable that overrides each deployment's URL. The app's own CONVEX_URL and
 * VITE_CONVEX_URL are not used: `pnpm dev` points them at the disposable backend,
 * and a first login would save that as development for every checkout.
 */
const URL_ENVIRONMENT_KEY: Record<Deployment, string> = {
  // The entry point fills this with the deployment the repository records.
  dev: "TICKET_CONVEX_URL",
  prod: "TICKET_CONVEX_PROD_URL",
  // Set by the entry point from this checkout's port block; never saved.
  local: "TICKET_LOCAL_CONVEX_URL",
};

/**
 * Resolves the deployment URL from the explicit override, then saved
 * configuration, then the environment. Production never falls back to a
 * development value.
 */
export function deploymentUrl(
  config: TicketConfig | null,
  target: Deployment,
  override: string | undefined,
  env: NodeJS.ProcessEnv,
) {
  const value = override ?? config?.deployments[target]?.url ?? env[URL_ENVIRONMENT_KEY[target]];
  if (!value) {
    throw authError(
      "DEPLOYMENT_NOT_CONFIGURED",
      `No ${deploymentLabel(target)} deployment URL is configured.`,
      `Run \`${ticketCommand("login", target)} --url <deployment-url>\`.`,
    );
  }
  return normalizeDeploymentUrl(value);
}
