import assert from "node:assert/strict";
import test from "node:test";
import { ConvexError } from "convex/values";
import type { Id } from "../convex/_generated/dataModel";
import type { SendArgs } from "../src/features/tickets/adapters/conversation";
import { Outbox } from "../src/features/tickets/chat/outbox";
import { hasOutgoing } from "../src/features/tickets/kept-outgoing";
import { loadOutgoing, saveReply, unsentReplies } from "../src/features/tickets/saved-replies";

function storage() {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; }, key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (name: string) => values.get(name) ?? null,
    setItem: (name: string, value: string) => { values.set(name, value); },
    removeItem: (name: string) => { values.delete(name); },
  };
}
const words = (requestId: string, ticket = "t1", extra: Partial<SendArgs> = {}) => ({
  at: 1, number: "POS-0001", args: { id: ticket as Id<"tickets">, requestId, body: `Words ${requestId}`, expectedVersion: 3, answeringRequest: false, ...extra },
});
/** A server that answers when told to. */
function server() {
  const calls: { args: SendArgs; arrive: () => void; refuse: (error: unknown) => void }[] = [];
  const send = (args: SendArgs) => new Promise<void>((resolve, reject) => { calls.push({ args, arrive: resolve, refuse: reject }); });
  return { calls, send, sent: () => calls.map(call => call.args.requestId) };
}
const settled = () => new Promise(resolve => setTimeout(resolve, 5));
const states = (outbox: Outbox) => outbox.getSnapshot().map(entry => [entry.args.requestId, entry.state]);

test("Messages of one issue go one after another, those of another issue do not wait for them", async () => {
  const { calls, send, sent } = server();
  const outbox = new Outbox("som", send, storage());
  const first = outbox.add(words("a")), second = outbox.add(words("b"));
  void outbox.add(words("c", "t2"));
  assert.deepEqual(sent(), ["a", "c"]);
  outbox.taken("a");
  assert.deepEqual(states(outbox), [["a", "sending"], ["b", "waiting"], ["c", "waiting"]]);
  calls[0].arrive();
  assert.equal(await first, true);
  await settled();
  assert.deepEqual(sent(), ["a", "c", "b"]);
  calls[2].arrive();
  assert.equal(await second, true);
  assert.deepEqual(states(outbox), [["c", "waiting"]]);
});

test("After a reload everything goes out again with the same words and ids, in order", async () => {
  const store = storage(), before = server(), after = server();
  const outbox = new Outbox("som", before.send, store);
  void outbox.add(words("a", "t1", { answeringRequest: true, answerRequest: null }));
  void outbox.add(words("b"));
  outbox.taken("a");
  const kept = structuredClone(outbox.getSnapshot().map(entry => entry.args));
  outbox.dispose();
  assert.equal(hasOutgoing("som", store), true);
  assert.equal(hasOutgoing("lek", store), false);
  const next = new Outbox("som", after.send, store);
  const arrival = next.arrival("b");
  await settled();
  after.calls[0].arrive();
  await settled();
  after.calls[1].arrive();
  assert.equal(await arrival, true);
  assert.deepEqual(after.calls.map(call => JSON.stringify(call.args)), kept.map(args => JSON.stringify(args)));
  assert.equal(hasOutgoing("som", store), false);
});

test("Without an answer from the server the same request goes again; after a refusal it answers what is asked now", async () => {
  const { calls, send } = server();
  const outbox = new Outbox("som", send, storage());
  const unknown = outbox.add(words("a"));
  calls[0].refuse(new Error("lost"));
  await settled();
  calls[1].refuse(new Error("lost"));
  assert.equal(await unknown, false);
  assert.deepEqual([outbox.getSnapshot()[0].state, outbox.getSnapshot()[0].error], ["failed", "UPLOAD_WRITE_UNKNOWN"]);
  const answer = { version: 9, request: "m1" as Id<"ticketMessages"> };
  const again = outbox.retry("a", answer);
  assert.deepEqual(calls[2].args, calls[0].args);
  calls[2].refuse(new ConvexError({ code: "VERSION_CONFLICT" }));
  assert.equal(await again, false);
  assert.equal(outbox.getSnapshot()[0].error, "VERSION_CONFLICT");
  const bound = outbox.retry("a", answer);
  assert.deepEqual(calls[3].args, { ...calls[0].args, answeringRequest: true, answerRequest: "m1", expectedVersion: 9 });
  calls[3].arrive();
  assert.equal(await bound, true);
});

test("One that failed holds up nothing, and deleting it can be undone in its place", async () => {
  const { calls, send, sent } = server();
  const outbox = new Outbox("som", send, storage());
  const first = outbox.add(words("a"));
  void outbox.add(words("b"));
  assert.equal(outbox.discard("b"), undefined, "one on its way cannot be deleted");
  calls[0].refuse(new ConvexError({ code: "TICKET_RESOLVED" }));
  assert.equal(await first, false);
  assert.deepEqual(sent(), ["a", "b"]);
  const restore = outbox.discard("a")!;
  assert.deepEqual(states(outbox), [["b", "waiting"]]);
  restore();
  restore();
  assert.deepEqual(states(outbox), [["a", "failed"], ["b", "waiting"]]);
});

test("Unsent words are told per issue: failed before waiting before typed", async () => {
  const store = storage(), { calls, send } = server();
  const outbox = new Outbox("som", send, store);
  const reply = (text: string, files = 0) => ({ projectId: "p" as Id<"projects">, text, selection: { requestReply: false }, files });
  saveReply("som", "t1", reply("typed"), store);
  saveReply("som", "t2", reply("", 2), store);
  saveReply("lek", "t3", reply("not Som's"), store);
  const first = outbox.add(words("a"));
  void outbox.add(words("b"));
  assert.deepEqual([...unsentReplies("som", store)], [["t1", { text: "Words a", photos: 0, state: "waiting" }], ["t2", { text: "", photos: 2, state: "typed" }]]);
  calls[0].refuse(new ConvexError({ code: "TICKET_RESOLVED" }));
  await first;
  assert.equal(unsentReplies("som", store).get("t1")!.state, "failed");
  store.setItem("track-ease.replies.som.outgoing", "[1,{},{\"args\":3}]");
  assert.deepEqual(loadOutgoing("som", store), []);
});
