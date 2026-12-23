import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { FileConfigStore, loadOrCreateConfig } from "../scripts/ticket/config";
import { deploymentUrl, normalizeDeploymentUrl } from "../scripts/ticket/deployment";
import { defaultDeps } from "../scripts/ticket/environment";
import { TicketCliError } from "../scripts/ticket/errors";
import { MacOsKeychainCredentialStore, type ProcessResult } from "../scripts/ticket/keychain";

test("file configuration persists only non-secret data with restrictive permissions", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ticket-config-"));
  try {
    const path = join(directory, "nested", "ticket.json");
    const store = new FileConfigStore(path);
    const config = await loadOrCreateConfig(store, () => "stable-machine-client-id");
    config.deployments.dev = { url: "https://dev.example.com" };
    await store.save(config);

    assert.deepEqual(await store.load(), config);
    assert.equal((await stat(path)).mode & 0o777, 0o600);
    assert.equal((await stat(join(directory, "nested"))).mode & 0o777, 0o700);
    const raw = await readFile(path, "utf8");
    assert.match(raw, /stable-machine-client-id/);
    assert.doesNotMatch(raw, /token|password|secret/i);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("missing configuration reads as absent while unrecognized content fails closed", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ticket-config-invalid-"));
  try {
    const path = join(directory, "ticket.json");
    const store = new FileConfigStore(path);
    assert.equal(await store.load(), null);
    const rejected = [
      "not json",
      "null",
      "[]",
      '{"version":2,"clientId":"client","deployments":{}}',
      '{"version":1,"deployments":{}}',
      '{"version":1,"clientId":"client"}',
    ];
    for (const raw of rejected) {
      await writeFile(path, raw, "utf8");
      await assert.rejects(
        () => store.load(),
        (error: unknown) => error instanceof TicketCliError && error.code === "CONFIG_INVALID",
        raw,
      );
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("deployment selection prefers explicit and saved URLs while production remains separate", () => {
  const config = { version: 1 as const, clientId: "client", deployments: { dev: { url: "https://saved-dev.example.com" } } };
  assert.equal(deploymentUrl(config, "dev", undefined, { VITE_CONVEX_URL: "https://env-dev.example.com" }), "https://saved-dev.example.com");
  assert.equal(deploymentUrl(config, "dev", "https://explicit.example.com/", {}), "https://explicit.example.com");
  assert.throws(() => deploymentUrl(config, "prod", undefined, { CONVEX_URL: "https://must-not-be-prod.example.com" }), (error: unknown) => error instanceof TicketCliError && error.code === "DEPLOYMENT_NOT_CONFIGURED");
  assert.equal(deploymentUrl(config, "prod", undefined, { TICKET_CONVEX_PROD_URL: "https://prod.example.com" }), "https://prod.example.com");
});

test("a new machine uses the recorded development deployment, never the app's own backend variables", () => {
  const unsaved = { version: 1 as const, clientId: "client", deployments: {} };
  // What `pnpm dev` writes while the disposable backend runs.
  const environment = { CONVEX_URL: "http://127.0.0.1:4030", VITE_CONVEX_URL: "http://127.0.0.1:4030" };
  const saved = { ...process.env };
  try {
    for (const override of ["", "https://ticket.example.com"]) {
      Object.assign(process.env, environment, { TICKET_CONVEX_URL: override });
      assert.match(deploymentUrl(unsaved, "dev", undefined, defaultDeps("dev").env), override ? /^https:\/\/ticket\.example\.com$/ : /^https:\/\/[a-z]+-[a-z]+-\d+\.convex\.cloud$/);
    }
  } finally { for (const key of ["CONVEX_URL", "VITE_CONVEX_URL", "TICKET_CONVEX_URL"]) if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; }
  assert.throws(() => deploymentUrl(unsaved, "prod", undefined, environment), (error: unknown) => error instanceof TicketCliError && error.code === "DEPLOYMENT_NOT_CONFIGURED");
});

test("deployment URLs refuse embedded credentials and non-http protocols", () => {
  assert.equal(normalizeDeploymentUrl(" https://dev.example.com/ "), "https://dev.example.com");
  for (const value of ["file:///tmp/convex", "https://user:pass@example.com", "https://example.com?q=secret"]) {
    assert.throws(() => normalizeDeploymentUrl(value), (error: unknown) => error instanceof TicketCliError && error.code === "INVALID_DEPLOYMENT_URL");
  }
});

test("macOS Keychain adapter never places session material in process arguments", async () => {
  const calls: Array<{ command: string; args: string[]; stdin?: string }> = [];
  const encodedCredential = Buffer.from('{"token":"secret-token","expiresAt":20000,"url":"https://dev.example.com"}').toString("base64");
  const run = async (command: string, args: string[], stdin?: string): Promise<ProcessResult> => {
    calls.push({ command, args, stdin });
    if (args[0] === "find-generic-password") return { exitCode: 0, stdout: `${encodedCredential}\n`, stderr: "" };
    return { exitCode: 0, stdout: "", stderr: "" };
  };
  const store = new MacOsKeychainCredentialStore(run, "darwin");
  await store.set("dev", { token: "secret-token", expiresAt: 20_000, url: "https://dev.example.com" });
  assert.equal(calls[0].command, "/usr/bin/security");
  assert.deepEqual(calls[0].args, ["-i"]);
  assert.equal(calls[0].args.includes("secret-token"), false);
  assert.doesNotMatch(calls[0].stdin ?? "", /secret-token/);
  assert.match(calls[0].stdin ?? "", /^add-generic-password .* -w [A-Za-z0-9+/]+=*\n$/);
  assert.equal((await store.get("dev"))?.token, "secret-token");
  await store.delete("dev");
  assert.equal(calls.at(-1)?.args[0], "delete-generic-password");
});

test("Keychain adapter rejects superseded plaintext credentials", async () => {
  const legacy = new MacOsKeychainCredentialStore(async () => ({
    exitCode: 0,
    stdout: '{"token":"legacy-token","expiresAt":20000,"url":"https://dev.example.com"}\n',
    stderr: "",
  }), "darwin");
  await assert.rejects(() => legacy.get("dev"), (error: unknown) => error instanceof TicketCliError && error.code === "CREDENTIAL_INVALID");
});

test("Keychain not-found, invalid content, and non-macOS access have stable behavior", async () => {
  const missing = new MacOsKeychainCredentialStore(async () => ({ exitCode: 44, stdout: "", stderr: "not found" }), "darwin");
  assert.equal(await missing.get("dev"), null);

  const invalid = new MacOsKeychainCredentialStore(async () => ({ exitCode: 0, stdout: "not-json", stderr: "" }), "darwin");
  await assert.rejects(() => invalid.get("dev"), (error: unknown) => error instanceof TicketCliError && error.code === "CREDENTIAL_INVALID");

  const unsupported = new MacOsKeychainCredentialStore(async () => ({ exitCode: 0, stdout: "", stderr: "" }), "linux");
  await assert.rejects(() => unsupported.get("dev"), (error: unknown) => error instanceof TicketCliError && error.code === "KEYCHAIN_UNAVAILABLE");
  await assert.rejects(
    () => unsupported.exclusive(async () => assert.fail("ran without the session lock")),
    (error: unknown) => error instanceof TicketCliError && error.code === "KEYCHAIN_UNAVAILABLE",
  );
});
