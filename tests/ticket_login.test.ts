// The browser half of `./ticket login`: a loopback listener, driven here by plain
// HTTP requests in place of the browser and the sign-in provider.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { TicketCliError } from "../scripts/ticket/errors";
import { googleLoopbackSignIn } from "../scripts/ticket/google-login";
import { classifyRemoteError } from "../scripts/ticket/run";

const tokens = { accessToken: "access", refreshToken: "refresh", refreshTokenExpiresAt: 1, userId: "user" };

async function freePort() {
  const server = createServer();
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function signIn(options: { returns?: string; start?: () => Promise<{ redirect: string; state: string }>; timeoutMs?: number; port?: number }) {
  const port = options.port ?? await freePort();
  const calls: unknown[] = [];
  const result = await googleLoopbackSignIn({
    startGoogle: async (url, redirectTo) => { calls.push([url, redirectTo]); return options.start ? await options.start() : { redirect: "https://provider.example.com/", state: "state" }; },
    completeGoogle: async (...args) => { calls.push(args); return tokens; },
  }, "https://dev.example.com", {
    port, timeoutMs: options.timeoutMs ?? 5_000,
    open: () => { if (options.returns !== undefined) void fetch(`http://127.0.0.1:${port}/${options.returns}`); },
  });
  return { result, calls, port };
}
const code = (expected: string) => (error: unknown) => error instanceof TicketCliError && error.code === expected && error.exitCode === 4 && Boolean(error.hint);

test("the browser returns a code that completes the sign-in", async () => {
  const { result, calls, port } = await signIn({ returns: "?convexAuthCode=ticket" });
  assert.deepEqual(result, tokens);
  assert.deepEqual(calls, [["https://dev.example.com", `http://127.0.0.1:${port}/`], ["https://dev.example.com", "ticket", "state"]]);
});

test("every way a sign-in stops says what to do next", async () => {
  await assert.rejects(signIn({ returns: "?convexAuthError=denied" }), code("SIGN_IN_FAILED"));
  await assert.rejects(signIn({ timeoutMs: 30 }), code("SIGN_IN_TIMEOUT"));
  await assert.rejects(signIn({ start: async () => { throw new Error('[Request ID: 1] Server Error\nUncaught Error: redirectTo origin "http://127.0.0.1:4271" is not in allowedRedirectOrigins'); } }), code("SIGN_IN_NOT_ENABLED"));
  const waiting = createServer();
  await new Promise<void>(resolve => waiting.listen(0, "127.0.0.1", resolve));
  try {
    await assert.rejects(signIn({ port: (waiting.address() as AddressInfo).port }), code("SIGN_IN_BUSY"));
  } finally { await new Promise(resolve => waiting.close(resolve)); }
});

test("an account nobody invited is sent to an Owner, not back to sign-in", () => {
  const error = classifyRemoteError(new Error("IDENTITY_PENDING"), "dev");
  assert.equal(error.code, "NOT_AUTHORIZED");
  assert.match(error.hint ?? "", /^Ask an Owner to invite this account/);
  assert.match(classifyRemoteError(new Error("LOCAL_FIXTURES_DISABLED"), "local").hint ?? "", /pnpm agent:setup/);
});
