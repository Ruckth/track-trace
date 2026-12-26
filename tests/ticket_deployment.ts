// A deployment that exists only as a table of answers, reached through the real
// client, session policy and HTTP transport.
import type { TicketConfig } from "../scripts/ticket/config";
import type { CredentialStore, StoredCredential } from "../scripts/ticket/keychain";
import { ticketMain } from "../scripts/ticket/main";
import { ConvexTicketRemote } from "../scripts/ticket/remote";
import type { TicketCliDeps } from "../scripts/ticket/run";
import { TicketClient } from "../scripts/ticket/sdk";

export const NOW = Date.UTC(2026, 11, 20, 12);
const URL = "https://dev.example.com";
export const jwt = (expiresAt: number, name = "a") => `${name}.${Buffer.from(JSON.stringify({ exp: expiresAt / 1000 })).toString("base64url")}.sig`;
export const row = (ref: string, extra: object = {}) => ({ id: `id-${ref}`, ref, title: `Printer, "till" ${ref}`, status: "waiting", version: 3, createdAt: NOW - 90_000_000, updatedAt: NOW - 7_200_000, ...extra });

type Answer = (args: Record<string, unknown>, bearer: string) => unknown;
export class Refusal { constructor(readonly data?: object, readonly message = "Server Error") {} }

/** A client whose deployment is the given table of function answers. */
export function deployment(answers: Record<string, Answer>, saved: Partial<StoredCredential> = {}, extra: Partial<TicketCliDeps> = {}) {
  const calls: Array<{ path: string; args: Record<string, unknown>; bearer: string }> = [];
  let refreshed = 0;
  const all: Record<string, Answer> = {
    "auth:refreshSession": () => ({ kind: "rotated", tokens: { accessToken: jwt(NOW + 60_000, `fresh${++refreshed}`), refreshToken: `refresh-${refreshed}`, refreshTokenExpiresAt: NOW + 1e9, userId: "u" } }),
    ...answers,
  };
  globalThis.fetch = async (_url, init) => {
    const { path, args: [args] } = JSON.parse(String(init?.body)) as { path: string; args: [Record<string, unknown>] };
    const bearer = new Headers(init?.headers).get("authorization")?.replace("Bearer ", "") ?? "";
    calls.push({ path, args, bearer });
    const value = all[path]?.(args, bearer);
    if (value instanceof Refusal) return Response.json({ status: "error", errorMessage: value.message, ...(value.data ? { errorData: value.data } : {}), logLines: [] }, { status: 560 });
    return Response.json({ status: "success", value: value ?? null, logLines: [] });
  };
  let credential: StoredCredential | null = { token: "refresh-0", expiresAt: NOW + 1e9, url: URL, ...saved };
  const credentials: CredentialStore = { get: async () => credential, set: async (_target, value) => { credential = value; }, delete: async () => { credential = null; }, exclusive: fn => fn() };
  const config: TicketConfig = { version: 1, clientId: "client", deployments: { dev: { url: URL } } };
  const deps: TicketCliDeps = {
    remote: new ConvexTicketRemote(), config: { load: async () => config, save: async () => {} }, credentials, signIn: async () => null,
    newRequestId: () => "generated-id", now: () => NOW, env: {}, images: { prepare: async () => [], upload: async () => [] }, ...extra,
  };
  const client = new TicketClient("dev", deps);
  const run = (argv: string[], stdin = "") => ticketMain(argv, { connect: () => client, stdin: async () => stdin });
  return { calls, client, run, saved: () => credential, paths: () => calls.map(call => call.path) };
}
