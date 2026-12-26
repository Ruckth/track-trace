import assert from "node:assert/strict";
import test from "node:test";
import { createLine } from "../convex/adapters/line";

test("leaving an absent LINE chat succeeds without accepting other provider failures", async () => {
  const missing = createLine("test-token", async () => new Response(null, { status: 404 }));
  await missing.leave("group", "group-id");
  await missing.leave("room", "room-id");
  await assert.rejects(() => missing.count("group", "group-id"), /LINE_API_REQUEST_FAILED/);

  const unavailable = createLine("test-token", async () => new Response(null, { status: 503 }));
  await assert.rejects(() => unavailable.leave("group", "group-id"), /LINE_API_REQUEST_FAILED/);
});

test("push records provider acceptance, including a retry of an accepted request", async () => {
  const responses = [
    new Response(null, { status: 200 }),
    new Response(null, { status: 409, headers: { "x-line-accepted-request-id": "accepted" } }),
    new Response(null, { status: 409 }),
    new Response(null, { status: 503 }),
    new Response(null, { status: 429 }),
  ];
  const line = createLine("test-token", async (url, options) => {
    assert.equal(url, "https://api.line.me/v2/bot/message/push");
    assert.equal(options?.redirect, "error");
    assert.equal(new Headers(options?.headers).get("X-Line-Retry-Key"), "stable-key");
    assert.deepEqual(JSON.parse(String(options?.body)), {
      to: "group-id", messages: [{ type: "text", text: "Ticket is ready" }],
    });
    return responses.shift()!;
  });
  for (const expected of ["accepted", "accepted", "rejected", "unknown", "limited"]) {
    assert.equal(await line.push("group-id", "Ticket is ready", "stable-key"), expected);
  }
});

test("LINE content uses its dedicated host and rejects an oversized stream", async () => {
  const line = createLine("test-token", async (url, options) => {
    assert.equal(url, "https://api-data.line.me/v2/bot/message/file%2Fid/content");
    assert.equal(options?.redirect, "error");
    assert.equal(new Headers(options?.headers).get("Authorization"), "Bearer test-token");
    return new Response(new Uint8Array([1, 2, 3]), { headers: { "Content-Type": "image/png" } });
  });
  assert.deepEqual(await line.getContent("file/id"), { bytes: new Uint8Array([1, 2, 3]), mimeType: "image/png" });
  const oversized = createLine("test-token", async () => new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(8 * 1024 * 1024));
      controller.enqueue(new Uint8Array(1));
      controller.close();
    },
  })));
  await assert.rejects(() => oversized.getContent("oversized"), /LINE_CONTENT_TOO_LARGE/);
  const expired = createLine("test-token", async () => new Response(null, { status: 410 }));
  await assert.rejects(() => expired.getContent("expired"), /LINE_CONTENT_EXPIRED/);
});

test("an answer uses the reply token, and names and the monthly count come from LINE", async () => {
  const calls: [string, unknown][] = [];
  const line = createLine("test-token", async (url, options) => {
    const path = new URL(String(url)).pathname.replace("/v2/bot/", "");
    calls.push([path, options?.body && JSON.parse(String(options.body))]);
    assert.equal(new Headers(options?.headers).has("X-Line-Retry-Key"), false);
    if (path === "message/reply") return Response.json({ message: "Invalid reply token" }, { status: 400 });
    if (path === "message/quota") return Response.json({ type: "limited", value: 300 });
    if (path === "message/quota/consumption") return Response.json({ totalUsage: 41 });
    return Response.json({ displayName: "Som" });
  });
  const messages = [{ type: "text" as const, text: "Saved" }];
  assert.equal(await line.replyMessages("used-token", messages), "rejected");
  assert.deepEqual(await line.quota(), { limit: 300, used: 41 });
  for (const kind of ["group", "room", "user"] as const) assert.equal((await line.member(kind, "chat/id", "user/id")).displayName, "Som");
  assert.deepEqual(calls, [
    ["message/reply", { replyToken: "used-token", messages }], ["message/quota", undefined], ["message/quota/consumption", undefined],
    ["group/chat%2Fid/member/user%2Fid", undefined], ["room/chat%2Fid/member/user%2Fid", undefined], ["profile/user%2Fid", undefined],
  ]);
  const unlimited = createLine("test-token", async url => Response.json(String(url).endsWith("/quota") ? { type: "none" } : { totalUsage: 5 }));
  assert.deepEqual(await unlimited.quota(), { used: 5 });
});

test("the IDs LINE gives the messages come back, in order, or not at all", async () => {
  const messages = [{ type: "text" as const, text: "One" }, { type: "text" as const, text: "Two" }];
  const both = { sentMessages: [{ id: "461230966842064897", quoteToken: "q" }, { id: "461230966842064898" }] };
  const responses = [
    Response.json(both), Response.json(both, { status: 409, headers: { "x-line-accepted-request-id": "accepted" } }),
    // Without every ID there is nothing to tell which message is which.
    Response.json({ sentMessages: [{ id: "461230966842064897" }, {}] }), Response.json({}),
  ];
  // An accepted answer stays accepted whatever it holds, and IDs that are not one for each message are none.
  const odd = [{ sentMessages: {} }, { sentMessages: [null, null] }, { sentMessages: "two" }, { sentMessages: [{ id: "1" }] },
    { sentMessages: [{ id: "1" }, { id: "2" }, { id: "3" }] }, null, "taken"];
  const line = createLine("test-token", async () => responses.shift()!);
  const ids = { ids: ["461230966842064897", "461230966842064898"] };
  assert.deepEqual(await line.replyMessages("token", messages), ids);
  assert.deepEqual(await line.pushMessages("group-id", messages, "key"), ids);
  assert.equal(await line.pushMessages("group-id", messages, "key"), "accepted");
  assert.equal(await line.replyMessages("token", messages), "accepted");
  for (const body of odd) {
    responses.push(Response.json(body));
    assert.equal(await line.pushMessages("group-id", messages, "key"), "accepted", JSON.stringify(body));
  }
});
