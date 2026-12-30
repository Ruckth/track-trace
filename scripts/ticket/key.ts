/**
 * Ticket keys: how an agent without a browser or a Keychain (Linux, CI, cloud)
 * signs in. The key is read from TICKET_KEY for each call and goes only into the
 * Authorization header; it is never printed, saved or placed in a URL.
 */
import { ConvexError } from "convex/values";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import type { api } from "../../convex/_generated/api";
import { isLoopbackOrigin } from "../../shared/pilot-settings";
import { t3BearerPattern, TICKET_KEY_PATH } from "../../shared/t3-doctor";
import type { ConfigStore } from "./config";
import { deploymentUrl, type Deployment } from "./deployment";
import { authError, EXIT, remoteError, TicketCliError } from "./errors";

type Calls = typeof api.agent & { create: typeof api.tickets.createTextTicket };

const NEW_KEY_HINT = "Create one in the app under More, Connect an agent, and set it as TICKET_KEY.";

export function ticketKey(env: NodeJS.ProcessEnv) {
  const key = env.TICKET_KEY?.trim();
  if (!key) return undefined;
  if (!t3BearerPattern.test(key)) throw authError("KEY_INVALID", "TICKET_KEY is set but is not a Ticket key.", NEW_KEY_HINT);
  return key;
}

/** The commands a key covers go through one HTTP route; the others need a person's sign-in. */
export function keyUnsupported(command: string) {
  return authError("KEY_UNSUPPORTED", `\`${command}\` needs a staff sign-in, not a Ticket key.`,
    "A key covers home, today, find, get, update, reply and create without images. Unset TICKET_KEY to use the saved sign-in.");
}

/** The deployment's HTTP origin. Convex serves it beside the function URL. */
function siteUrl(url: string, target: Deployment, env: NodeJS.ProcessEnv) {
  const site = target === "local" ? env.TICKET_LOCAL_CONVEX_SITE_URL : url.replace(/\.convex\.cloud$/, ".convex.site");
  if (!site || (target !== "local" && site === url)) throw authError("KEY_UNSUPPORTED", "Ticket keys work with a *.convex.cloud deployment URL.");
  if (!site.startsWith("https:") && !isLoopbackOrigin(site)) throw authError("KEY_UNSUPPORTED", "A Ticket key is only sent over HTTPS.");
  return site;
}

export async function callWithKey<K extends keyof Calls>(
  deps: { config: ConfigStore; env: NodeJS.ProcessEnv }, target: Deployment, key: string, op: K, input: FunctionArgs<Calls[K]>,
): Promise<FunctionReturnType<Calls[K]>> {
  const url = deploymentUrl(target === "local" ? null : await deps.config.load(), target, undefined, deps.env);
  const response = await fetch(`${siteUrl(url, target, deps.env)}${TICKET_KEY_PATH}`, {
    method: "POST", redirect: "error",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ op, input }),
  });
  const body = await response.json().catch(() => null) as { value?: FunctionReturnType<Calls[K]>; code?: string } | null;
  if (response.ok && body && "value" in body) return body.value!;
  // A deployment without this route answers 404 in plain text.
  switch (body?.code ?? (response.status === 404 ? "NOT_FOUND" : undefined)) {
    case undefined: throw remoteError(`The deployment did not finish the call (HTTP ${response.status}).`);
    case "NOT_FOUND":
      throw new TicketCliError("KEYS_UNAVAILABLE", "This deployment does not accept Ticket keys.", EXIT.remote,
        "An operator has to deploy the current functions and set TICKET_KEYS_ENABLED.");
    case "KEY_REJECTED": throw authError("KEY_REJECTED", "The Ticket key is wrong, expired or revoked.", NEW_KEY_HINT);
    case "KEY_READ_ONLY": throw authError("KEY_READ_ONLY", "This Ticket key can read but not change Tickets.", "Ask its owner for a key that can change Tickets.");
    // The same codes and explanations as a signed-in call.
    default: throw new ConvexError(body as { code: string });
  }
}
