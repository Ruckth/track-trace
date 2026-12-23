// An agent without a browser or a Keychain: every command signs in with TICKET_KEY.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test, { type TestContext } from "node:test";
import { EXIT } from "../scripts/ticket/errors";
import { ticketMain } from "../scripts/ticket/main";
import { ConvexTicketRemote } from "../scripts/ticket/remote";
import { runTicketCli, type TicketCliDeps } from "../scripts/ticket/run";
import { TicketClient } from "../scripts/ticket/sdk";

const KEY = `ted1_${"a".repeat(32)}.${"b".repeat(64)}`;
type Seen = { method?: string; url?: string; headers: IncomingHttpHeaders; body: string };
type Reply = { status: number; body?: unknown; headers?: Record<string, string> };

async function site(t: TestContext, reply: (call: { op: string; input: Record<string, unknown> }) => Reply) {
  const seen: Seen[] = [];
  const server: Server = createServer((request, response) => {
    let body = "";
    request.on("data", chunk => { body += chunk; }).on("end", () => {
      seen.push({ method: request.method, url: request.url, headers: request.headers, body });
      const answer = reply(JSON.parse(body || "{}"));
      response.writeHead(answer.status, { "content-type": "application/json", ...answer.headers }).end(answer.body === undefined ? "" : JSON.stringify(answer.body));
    });
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  return { seen, origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

/** Anything a person's sign-in would touch fails the test. */
function keyed(origin: string, env: NodeJS.ProcessEnv = {}, target: "local" | "dev" = "local", url = "https://quiet-owl-1.convex.cloud") {
  const forbidden = (what: string) => async () => { throw new Error(`touched ${what}`); };
  const deps: TicketCliDeps = {
    remote: new ConvexTicketRemote(), config: { load: async () => ({ version: 1, clientId: "c", deployments: { dev: { url } } }), save: forbidden("the config") },
    credentials: { get: forbidden("the Keychain"), set: forbidden("the Keychain"), delete: forbidden("the Keychain"), exclusive: forbidden("the Keychain") },
    signIn: forbidden("the browser"), newRequestId: () => "generated-id", now: () => 0, images: { prepare: async () => [], upload: forbidden("uploads") },
    env: { TICKET_KEY: KEY, TICKET_LOCAL_CONVEX_URL: "http://127.0.0.1:1", TICKET_LOCAL_CONVEX_SITE_URL: origin, ...env },
  };
  const client = new TicketClient(target, deps);
  return { client, run: (...argv: string[]) => ticketMain(argv, { connect: () => client, stdin: async () => "" }), contract: (...argv: string[]) => runTicketCli([...argv, "--local"], deps) };
}
const found = { value: { tickets: [], hasMore: false } };

test("a key signs in on its own and travels only in the Authorization header", async t => {
  const { seen, origin } = await site(t, () => ({ status: 200, body: found }));
  const outcome = await keyed(origin).run("find", "printer");
  assert.equal(outcome.exitCode, EXIT.ok, outcome.stderr);
  assert.deepEqual(seen.map(({ method, url, headers }) => ({ method, url, authorization: headers.authorization })), [{ method: "POST", url: "/v1/agent", authorization: `Bearer ${KEY}` }]);
  assert.deepEqual(JSON.parse(seen[0].body), { op: "find", input: { text: "printer" } });
});

test("a retried create keeps its request id", async t => {
  const { seen, origin } = await site(t, () => ({ status: 200, body: { value: { created: true, ticket: { projectKey: "POS", ticketNumber: 4, title: "Till", description: "", version: 0, status: "new" } } } }));
  await keyed(origin).client.create({ title: "Till", project: "pos", requestId: "till-1" });
  assert.deepEqual(JSON.parse(seen[0].body), { op: "create", input: { title: "Till", description: "", projectKey: "POS", requestId: "till-1" } });
});

test("each refusal has its own code, exit status and next step, and never repeats the key", async t => {
  let answer: Reply = { status: 401, body: { code: "KEY_REJECTED" } };
  const { origin } = await site(t, () => answer);
  for (const [reply, code, exit] of [
    [{ status: 401, body: { code: "KEY_REJECTED" } }, "KEY_REJECTED", EXIT.auth],
    [{ status: 403, body: { code: "KEY_READ_ONLY" } }, "KEY_READ_ONLY", EXIT.auth],
    [{ status: 404, body: { code: "NOT_FOUND" } }, "KEYS_UNAVAILABLE", EXIT.remote],
    [{ status: 404 }, "KEYS_UNAVAILABLE", EXIT.remote],
    // A gateway in between says nothing about keys, and the change may have been made.
    [{ status: 502, body: "<html>" }, "REMOTE_CALL_FAILED", EXIT.remote],
    [{ status: 502 }, "REMOTE_CALL_FAILED", EXIT.remote],
  ] as [Reply, string, number][]) {
    answer = reply;
    const outcome = await keyed(origin).run("update", "POS-1", "--status", "in_progress");
    assert.equal(outcome.exitCode, exit, code);
    assert.match(outcome.stderr, new RegExp(`^error ${code}: `));
    assert.equal(`${outcome.stdout}${outcome.stderr}`.includes("b".repeat(16)), false);
  }
});

test("a key that is malformed or would leave HTTPS is refused before any call", async t => {
  const { seen, origin } = await site(t, () => ({ status: 200, body: found }));
  const wrong = await keyed(origin, { TICKET_KEY: "secret-pasted-by-mistake" }).run("find");
  assert.match(wrong.stderr, /^error KEY_INVALID: /);
  assert.equal(wrong.stderr.includes("pasted"), false);
  for (const url of ["http://tickets.example.com", "https://tickets.example.com"]) {
    const outcome = await keyed(origin, {}, "dev", url).run("find");
    assert.equal(outcome.exitCode, EXIT.auth, outcome.stderr);
  }
  const plain = await keyed("http://tickets.example.com").run("find");
  assert.match(plain.stderr, /^error KEY_UNSUPPORTED: .*HTTPS/);
  assert.equal(seen.length, 0);
});

test("a redirect never carries the key to another address", async t => {
  const other = await site(t, () => ({ status: 200, body: found }));
  const { origin } = await site(t, () => ({ status: 307, headers: { location: `${other.origin}/v1/agent` } }));
  const outcome = await keyed(origin).run("find");
  assert.notEqual(outcome.exitCode, EXIT.ok);
  assert.equal(other.seen.length, 0);
});

test("commands a key does not cover say so instead of using a saved sign-in", async t => {
  const { seen, origin } = await site(t, () => ({ status: 200, body: found }));
  for (const argv of [["whoami"], ["steps", "POS-0001"], ["page", "list", "POS-0001"], ["create", "--title", "Till", "--image", "a.png"]]) {
    const outcome = await keyed(origin).contract(...argv);
    assert.equal(outcome.exitCode, EXIT.auth, argv.join(" "));
    assert.equal(JSON.parse(outcome.stderr).code, "KEY_UNSUPPORTED");
  }
  assert.equal(seen.length, 0);
});

test("the real command needs only the key: no Keychain, saved settings or home folder", t => {
  const home = mkdtempSync(join(tmpdir(), "ticket-key-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  // Answers in place of the network, and shows what would have been sent.
  const stub = `data:text/javascript,${encodeURIComponent(`globalThis.fetch = async (url, init) => {
    process.stderr.write(JSON.stringify({ url: String(url), authorization: init.headers.authorization }));
    return Response.json({ value: { tickets: [], hasMore: false } });
  }`)}`;
  const run = (...args: string[]) => spawnSync(process.execPath, [resolve(import.meta.dirname, "../scripts/ticket.mjs"), ...args], {
    encoding: "utf8", env: { PATH: process.env.PATH, HOME: home, TICKET_KEY: KEY, TICKET_CONVEX_URL: "https://ticket-key-test.convex.cloud", NODE_OPTIONS: `--import ${stub}` },
  });
  const found = run("find", "printer");
  assert.equal(found.status, EXIT.ok, found.stderr);
  assert.deepEqual(JSON.parse(found.stderr), { url: "https://ticket-key-test.convex.site/v1/agent", authorization: `Bearer ${KEY}` });
  assert.equal(found.stdout.includes(KEY), false);
  const whoami = run("whoami");
  assert.equal(whoami.status, EXIT.auth);
  assert.match(whoami.stderr, /^error KEY_UNSUPPORTED: /);
  assert.deepEqual(readdirSync(home), []);
});
