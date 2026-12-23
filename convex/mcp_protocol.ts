/**
 * A stateless MCP server over Streamable HTTP that offers tools only and always
 * answers with one JSON object. It speaks the 2026-07-28 revision, where every
 * request names its version, and the earlier revisions that start with `initialize`.
 * https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http
 */
const CURRENT = "2026-07-28";
const EARLIER = ["2025-11-25", "2025-06-18", "2025-03-26"];
const SUPPORTED = [CURRENT, ...EARLIER];
const META = "io.modelcontextprotocol/";
/** A tool list depends only on the key's fixed permission. */
const TOOLS_TTL_MS = 300_000;

export type McpServer = {
  info: { name: string; title: string; version: string };
  instructions: string;
  tools(): Promise<object[]>;
  /** Undefined when there is no such tool. */
  call(name: string, input: Record<string, unknown>): Promise<{ text: string; failed: boolean } | undefined>;
};
type McpReply = { status: number; body?: object };

type Json = Record<string, unknown>;
export const isObject = (value: unknown): value is Json => typeof value === "object" && value !== null && !Array.isArray(value);

function failure(status: number, id: unknown, code: number, message: string, data?: object): McpReply {
  return { status, body: { jsonrpc: "2.0", ...(id === undefined ? {} : { id }), error: { code, message, ...(data ? { data } : {}) } } };
}

/** The headers a 2026-07-28 client repeats from the body, so proxies and servers cannot disagree. */
function headerMismatch(headers: Headers, version: string, method: string, name: unknown) {
  const expected: [string, unknown][] = [["MCP-Protocol-Version", version], ["Mcp-Method", method], ...(method === "tools/call" ? [["Mcp-Name", name] as [string, unknown]] : [])];
  return expected.find(([header, value]) => headers.get(header) !== value)?.[0];
}

export async function answerMcp(message: unknown, headers: Headers, server: McpServer): Promise<McpReply> {
  if (!isObject(message) || message.jsonrpc !== "2.0") return failure(400, undefined, -32600, "Send one JSON-RPC 2.0 message.");
  const { id, method } = message;
  // Notifications need no answer, and this server never sends requests that would be answered.
  if (id === undefined || method === undefined) return { status: 202 };
  if (typeof method !== "string" || (typeof id !== "string" && typeof id !== "number")) return failure(400, undefined, -32600, "Invalid JSON-RPC request.");
  const params = isObject(message.params) ? message.params : {};
  const meta = isObject(params._meta) ? params._meta : {};
  const named = meta[`${META}protocolVersion`];
  const header = headers.get("MCP-Protocol-Version");

  const current = named !== undefined || header === CURRENT;
  if (current) {
    if (named !== undefined && named !== CURRENT) return failure(400, id, -32022, "Unsupported protocol version", { supported: SUPPORTED, requested: named });
    const mismatch = named === undefined ? "MCP-Protocol-Version" : headerMismatch(headers, CURRENT, method, params.name);
    if (mismatch) return failure(400, id, -32020, `Header mismatch: ${mismatch} does not match the request body`);
  } else if (header !== null && !EARLIER.includes(header)) {
    return failure(400, id, -32022, "Unsupported protocol version", { supported: SUPPORTED, requested: header });
  }
  const answer = (result: object): McpReply => ({ status: 200, body: { jsonrpc: "2.0", id, result: current ? { resultType: "complete", ...result } : result } });

  if (method === "tools/list") {
    const tools = await server.tools();
    return answer(current ? { tools, ttlMs: TOOLS_TTL_MS, cacheScope: "private" } : { tools });
  }
  if (method === "tools/call") {
    const input = params.arguments ?? {};
    if (typeof params.name !== "string" || !isObject(input)) return failure(current ? 400 : 200, id, -32602, "tools/call needs a tool name and an arguments object.");
    const result = await server.call(params.name, input);
    if (!result) return failure(current ? 400 : 200, id, -32602, `Unknown tool: ${params.name}`);
    return answer({ content: [{ type: "text", text: result.text }], isError: result.failed });
  }
  if (current && method === "server/discover") {
    return answer({ supportedVersions: SUPPORTED, capabilities: { tools: {} }, instructions: server.instructions, _meta: { [`${META}serverInfo`]: server.info }, ttlMs: TOOLS_TTL_MS, cacheScope: "private" });
  }
  if (!current && method === "initialize") {
    const requested = params.protocolVersion;
    return answer({ protocolVersion: typeof requested === "string" && EARLIER.includes(requested) ? requested : EARLIER[0], capabilities: { tools: {} }, serverInfo: server.info, instructions: server.instructions });
  }
  if (!current && method === "ping") return answer({});
  return failure(current ? 404 : 200, id, -32601, "Method not found");
}
