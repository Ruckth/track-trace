import assert from "node:assert/strict";
import test from "node:test";
import { ConvexError } from "convex/values";
import type { Id } from "../convex/_generated/dataModel";
import type { SendArgs } from "../src/features/tickets/adapters/conversation";
import { Outbox } from "../src/features/tickets/chat/outbox";
import type { SendWays } from "../src/features/tickets/deliver-reply";
import { DisposableTicketDraft } from "../src/features/tickets/draft";
import { hasOutgoing } from "../src/features/tickets/kept-outgoing";
import { loadOutgoing, loadReply, saveReply, unsentReplies } from "../src/features/tickets/saved-replies";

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
  return { calls, send, sent: () => calls.map(call => call.args.requestId), ways: { send, ...uploads().ways } };
}
/** A store for files that takes them when told to. */
function uploads() {
  const asked: string[] = [], given: string[] = [], running: { arrive: () => void; lose: () => void }[] = [];
  const ways: Omit<SendWays, "send"> = {
    createUploadIntent: async ({ idempotencyKey, files }) => {
      asked.push(idempotencyKey);
      return { intentId: `intent-${idempotencyKey}` as Id<"uploadIntents">, secret: "secret", resumed: false, files: files.map((file, index) => ({ ...file, key: `${idempotencyKey}-${index}`, grant: "grant" })) };
    },
    cancelUploadIntent: async ({ intentId }) => { given.push(intentId); return { state: "queued" }; },
    uploadMedia: (files, { signal }) => new Promise((resolve, reject) => {
      signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
      running.push({ arrive: () => resolve(files.map(({ target }) => ({ key: target.key, receipt: "receipt" }))), lose: () => reject(new Error("Upload connection lost")) });
    }),
  };
  return { asked, given, running, ways };
}
/** A draft with a photo and a note on it, ready to be sent. */
async function photos(key: string, text = `Photo ${key}`) {
  const freed: string[] = [];
  let id = 0;
  const box = new DisposableTicketDraft("p" as Id<"projects">, { createURL: file => `blob:${file.name}`, revokeURL: url => freed.push(url), requestKey: () => `${key}${id++ || ""}`, now: () => 1 });
  box.setDescription(text);
  box.addFiles([new File([key], `${key}.png`, { type: "image/png" })]);
  await box.addAnnotation({ mediaIndex: 0, kind: "point", x: .5, y: .5, text: "Here" });
  return { box, freed, entry: (extra: Partial<SendArgs> = {}) => { const entry = words(key, "t1", { body: text, ...extra }); return { ...entry, upload: box.split()! }; } };
}
const settled = () => new Promise(resolve => setTimeout(resolve, 5));
const states = (outbox: Outbox) => outbox.getSnapshot().map(entry => [entry.args.requestId, entry.state]);

test("Messages of one issue go one after another, those of another issue do not wait for them", async () => {
  const { calls, ways, sent } = server();
  const outbox = new Outbox("som", ways, storage());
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
  const outbox = new Outbox("som", before.ways, store);
  void outbox.add(words("a", "t1", { answeringRequest: true, answerRequest: null }));
  void outbox.add(words("b"));
  outbox.taken("a");
  const kept = structuredClone(outbox.getSnapshot().map(entry => entry.args));
  outbox.dispose();
  assert.equal(hasOutgoing("som", store), true);
  assert.equal(hasOutgoing("lek", store), false);
  const next = new Outbox("som", after.ways, store);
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
  const { calls, ways } = server();
  const outbox = new Outbox("som", ways, storage());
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
  const { calls, ways, sent } = server();
  const outbox = new Outbox("som", ways, storage());
  const first = outbox.add(words("a"));
  void outbox.add(words("b"));
  assert.equal(outbox.discard("b"), undefined, "one on its way cannot be deleted");
  calls[0].refuse(new ConvexError({ code: "TICKET_RESOLVED" }));
  assert.equal(await first, false);
  assert.deepEqual(sent(), ["a", "b"]);
  const { restore } = outbox.discard("a")!;
  assert.deepEqual(states(outbox), [["b", "waiting"]]);
  restore();
  restore();
  assert.deepEqual(states(outbox), [["a", "failed"], ["b", "waiting"]]);
});

test("Unsent words are told per issue: failed before waiting before typed", async () => {
  const store = storage(), { calls, ways } = server();
  const outbox = new Outbox("som", ways, store);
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

test("Photos upload one at a time, words go past them, and each arrives once", async () => {
  const store = storage(), { calls, send, sent } = server(), files = uploads();
  const outbox = new Outbox("som", { send, ...files.ways }, store);
  const [a, b] = [await photos("photo-a"), await photos("photo-b")];
  const first = outbox.add(a.entry()), second = outbox.add(b.entry());
  void outbox.add(words("c"));
  await settled();
  assert.deepEqual([sent(), files.asked], [["c"], ["photo-a"]], "the second waits for the first, the words do not");
  assert.deepEqual(unsentReplies("som", store).get("t1"), { text: "Photo photo-a", photos: 1, state: "waiting" });
  calls[0].arrive();
  files.running[0].arrive();
  await settled();
  const { media, annotations, uploadIntentId, body } = calls[1].args;
  assert.deepEqual([body, media, uploadIntentId], ["Photo photo-a", [{ key: "photo-a-0", receipt: "receipt" }], "intent-photo-a"]);
  assert.deepEqual(annotations, [{ mediaIndex: 0, kind: "point", x: .5, y: .5, time: undefined, text: "Here" }]);
  assert.equal(outbox.getSnapshot()[0].sent?.media?.[0].key, "photo-a-0", "the chat can tell it from the saved one");
  calls[1].arrive();
  assert.equal(await first, true);
  await settled();
  assert.deepEqual([files.asked, a.freed], [["photo-a", "photo-b"], ["blob:photo-a.png"]]);
  files.running[1].arrive();
  await settled();
  calls[2].arrive();
  assert.equal(await second, true);
  assert.deepEqual([outbox.getSnapshot(), sent()], [[], ["c", "photo-a", "photo-b"]]);
});

test("Cancel puts words, photos and notes back before what is typed since, until the message is being saved", async () => {
  const { calls, send } = server(), files = uploads();
  const outbox = new Outbox("som", { send, ...files.ways }, storage());
  const { box, entry, freed } = await photos("photo-a", "First");
  const arrival = outbox.add(entry());
  box.setDescription("Second");
  await settled();
  outbox.takeBack("photo-a", ({ upload }) => box.merge(upload));
  assert.equal(await arrival, undefined);
  const { description, items, annotations, idempotencyKey } = box.getSnapshot();
  assert.deepEqual([description, items.map(item => item.file.name), annotations.map(note => note.text), outbox.getSnapshot()], ["First\nSecond", ["photo-a.png"], ["Here"], []]);
  assert.notEqual(idempotencyKey, "photo-a", "it is another request now");
  await settled();
  assert.deepEqual([files.given, freed], [["intent-photo-a"], []], "the upload is given back, the preview is still shown");
  const again = outbox.add({ ...words("next", "t1"), upload: box.split()! });
  await settled();
  files.running[1].arrive();
  await settled();
  outbox.takeBack("next", () => assert.fail("it may be saved already"));
  calls[0].arrive();
  assert.equal(await again, true);
  assert.deepEqual(freed, ["blob:photo-a.png"]);
});

test("Photos whose arrival is not known go again as exactly the same request, also after a reload", async () => {
  const store = storage(), { calls, send } = server(), files = uploads();
  const outbox = new Outbox("som", { send, ...files.ways }, store);
  const arrival = outbox.add((await photos("photo-a")).entry());
  await settled();
  files.running[0].arrive();
  await settled();
  for (const call of [0, 1]) { calls[call].refuse(new Error("lost")); await settled(); }
  assert.equal(await arrival, false);
  assert.deepEqual([outbox.getSnapshot()[0].error, outbox.getSnapshot()[0].refused], ["UPLOAD_WRITE_UNKNOWN", undefined]);
  void outbox.retry("photo-a", { version: 9, request: null });
  await settled();
  outbox.takeBack("photo-a", () => assert.fail("the first try may have arrived"));
  assert.equal(outbox.getSnapshot().length, 1);
  files.running[1].arrive();
  await settled();
  assert.deepEqual(calls[2].args, calls[0].args);
  outbox.dispose();
  const after = server(), next = new Outbox("som", after.ways, store);
  const again = next.arrival("photo-a");
  await settled();
  assert.deepEqual(JSON.stringify(after.calls[0].args), JSON.stringify(calls[0].args));
  after.calls[0].arrive();
  assert.equal(await again, true);
});

test("Photos for a question that later words answered are an ordinary message; a new question asks again", async () => {
  const { calls, send } = server(), files = uploads(), conflict = new ConvexError({ code: "VERSION_CONFLICT" });
  const outbox = new Outbox("som", { send, ...files.ways }, storage());
  const question = { answeringRequest: true, answerRequest: "m1" as Id<"ticketMessages"> };
  const first = outbox.add((await photos("photo-a")).entry(question));
  await settled();
  files.running[0].arrive();
  await settled();
  calls[0].refuse(conflict);
  await settled();
  const { answerRequest: _, expectedVersion: _before, ...rest } = calls[0].args;
  assert.deepEqual(calls[1].args, { ...rest, answeringRequest: false });
  calls[1].arrive();
  assert.equal(await first, true);
  assert.equal(files.asked.length, 1, "nothing uploads twice");
  // The team asked something else meanwhile.
  const second = outbox.add((await photos("photo-b")).entry(question));
  await settled();
  files.running[1].arrive();
  await settled();
  for (const call of [2, 3]) { calls[call].refuse(conflict); await settled(); }
  assert.equal(await second, false);
  assert.deepEqual([outbox.getSnapshot()[0].error, outbox.getSnapshot()[0].refused], ["VERSION_CONFLICT", true]);
  const third = outbox.retry("photo-b", { version: 9, request: "m2" as Id<"ticketMessages"> });
  await settled();
  files.running[2].arrive();
  await settled();
  assert.deepEqual([calls[4].args.answerRequest, calls[4].args.expectedVersion, calls[4].args.annotations?.length], ["m2", 9, 1]);
  calls[4].arrive();
  assert.equal(await third, true);
});

test("After a reload photos that had not gone are words in the box again, before what was typed since", () => {
  const store = storage(), { ways } = server();
  const saved = (requestId: string, text: string, count: number) => ({ ...words(requestId), state: "waiting", files: { projectId: "p", text, count } });
  store.setItem("track-ease.replies.som.outgoing", JSON.stringify([saved("a", "First", 2), { ...words("b"), state: "waiting" }, saved("c", "Second", 1)]));
  saveReply("som", "t1", { projectId: "p" as Id<"projects">, text: "Third", selection: { requestReply: false }, files: 0 }, store);
  const outbox = new Outbox("som", ways, store);
  assert.deepEqual(states(outbox), [["b", "waiting"]]);
  const { text, files } = loadReply("som", "t1", store)!;
  assert.deepEqual([text, files], ["First\nSecond\nThird", 3]);
});

test("Photos that did not go can be tried again or deleted, and are freed once Undo is over", async () => {
  const { calls, send } = server(), files = uploads();
  const outbox = new Outbox("som", { send, ...files.ways }, storage());
  const { entry, freed } = await photos("photo-a");
  const arrival = outbox.add(entry());
  await settled();
  files.running[0].lose();
  assert.equal(await arrival, false);
  assert.deepEqual([outbox.getSnapshot()[0].error, files.given], ["PHOTO_UPLOAD_FAILED", []], "what has arrived is still needed");
  void outbox.retry("photo-a");
  await settled();
  assert.deepEqual(files.asked, ["photo-a", "photo-a"]);
  files.running[1].lose();
  await settled();
  const once = outbox.discard("photo-a")!;
  once.restore();
  once.forget();
  assert.deepEqual([states(outbox), freed], [[["photo-a", "failed"]], []]);
  outbox.discard("photo-a")!.forget();
  assert.deepEqual([outbox.getSnapshot(), freed, calls], [[], ["blob:photo-a.png"], []]);
});
