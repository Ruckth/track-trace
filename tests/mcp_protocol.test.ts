import assert from "node:assert/strict";
import test from "node:test";
import { answerMcp, type McpServer } from "../convex/mcp_protocol";

const server: McpServer = {
  info: { name: "t", title: "T", version: "1" }, instructions: "Read me.",
  tools: async () => [{ name: "echo" }],
  call: async (name, input) => name === "echo" ? { text: String(input.say), failed: input.say === "no" } : undefined,
};
const ask = (message: unknown, headers: Record<string, string> = {}) => answerMcp(message, new Headers(headers), server);
const rpc = (method: string, params: object = {}, id: number | undefined = 1) => ({ jsonrpc: "2.0", ...(id === undefined ? {} : { id }), method, params });
const VERSION = "2026-07-28";
const _meta = { "io.modelcontextprotocol/protocolVersion": VERSION, "io.modelcontextprotocol/clientInfo": { name: "c", version: "1" }, "io.modelcontextprotocol/clientCapabilities": {} };
const modern = (method: string, params: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
  ask(rpc(method, { ...params, _meta }), { "MCP-Protocol-Version": VERSION, "Mcp-Method": method, ...(typeof params.name === "string" ? { "Mcp-Name": params.name } : {}), ...headers });

test("clients that start with initialize are served without a session", async () => {
  for (const [requested, answered] of [["2025-06-18", "2025-06-18"], ["2025-11-25", "2025-11-25"], ["2024-11-05", "2025-11-25"]]) {
    assert.deepEqual(await ask(rpc("initialize", { protocolVersion: requested, capabilities: {}, clientInfo: {} })), { status: 200, body: { jsonrpc: "2.0", id: 1, result: {
      protocolVersion: answered, capabilities: { tools: {} }, serverInfo: server.info, instructions: "Read me.",
    } } });
  }
  assert.deepEqual(await ask({ jsonrpc: "2.0", method: "notifications/initialized" }), { status: 202 });
  const later = { "MCP-Protocol-Version": "2025-11-25" };
  assert.deepEqual((await ask(rpc("tools/list"), later)).body, { jsonrpc: "2.0", id: 1, result: { tools: [{ name: "echo" }] } });
  assert.deepEqual((await ask(rpc("tools/call", { name: "echo", arguments: { say: "hi" } }), later)).body, { jsonrpc: "2.0", id: 1, result: { content: [{ type: "text", text: "hi" }], isError: false } });
  assert.deepEqual((await ask(rpc("ping"), later)).body, { jsonrpc: "2.0", id: 1, result: {} });
  assert.equal((await ask(rpc("resources/list"), later)).status, 200);
  assert.equal((await ask(rpc("tools/list"), { "MCP-Protocol-Version": "1999-01-01" })).status, 400);
});

test("2026-07-28 requests carry their version and get typed, cacheable results", async () => {
  assert.deepEqual((await modern("server/discover")).body, { jsonrpc: "2.0", id: 1, result: {
    resultType: "complete", supportedVersions: [VERSION, "2025-11-25", "2025-06-18", "2025-03-26"], capabilities: { tools: {} }, instructions: "Read me.",
    _meta: { "io.modelcontextprotocol/serverInfo": server.info }, ttlMs: 300_000, cacheScope: "private",
  } });
  assert.deepEqual((await modern("tools/list")).body, { jsonrpc: "2.0", id: 1, result: { resultType: "complete", tools: [{ name: "echo" }], ttlMs: 300_000, cacheScope: "private" } });
  assert.deepEqual((await modern("tools/call", { name: "echo", arguments: { say: "no" } })).body, { jsonrpc: "2.0", id: 1, result: { resultType: "complete", content: [{ type: "text", text: "no" }], isError: true } });
  // These left the protocol in this revision.
  for (const method of ["initialize", "ping"]) assert.equal((await modern(method)).status, 404);
});

const errorOf = (reply: { body?: object }) => (reply.body as { error: { code: number; data?: unknown } }).error;
test("disagreeing headers, unknown versions and malformed messages are refused", async () => {
  for (const headers of [{ "MCP-Protocol-Version": "2025-11-25" }, { "Mcp-Method": "tools/list" }, { "Mcp-Name": "other" }] as Record<string, string>[]) {
    const reply = await modern("tools/call", { name: "echo", arguments: {} }, headers);
    assert.equal(reply.status, 400);
    assert.equal(errorOf(reply).code, -32020);
  }
  assert.equal(errorOf(await ask(rpc("tools/list"), { "MCP-Protocol-Version": VERSION })).code, -32020);
  const future = await ask(rpc("tools/list", { _meta: { "io.modelcontextprotocol/protocolVersion": "2030-01-01" } }));
  assert.equal(future.status, 400);
  assert.deepEqual(errorOf(future), { code: -32022, message: "Unsupported protocol version", data: { supported: [VERSION, "2025-11-25", "2025-06-18", "2025-03-26"], requested: "2030-01-01" } });
  for (const wrong of [null, "x", [rpc("tools/list")], { id: 1, method: "tools/list" }, { jsonrpc: "2.0", id: null, method: "tools/list" }, { jsonrpc: "2.0", id: 1, method: 7 }]) {
    assert.equal(errorOf(await ask(wrong)).code, -32600);
  }
  assert.equal(errorOf(await ask(rpc("tools/call", { name: "nope" }))).code, -32602);
  assert.equal(errorOf(await ask(rpc("tools/call", { name: "echo", arguments: "say" }))).code, -32602);
});
