import assert from "node:assert/strict";
import test from "node:test";
import type { Id } from "../convex/_generated/dataModel";
import { TicketReplyDraft } from "../src/features/tickets/reply-draft";
import { loadReply, saveReply, type SavedReply } from "../src/features/tickets/saved-replies";
import { forgetReplies, repliesAreOver } from "../src/lib/kept-words";

const project = "project" as Id<"projects">;
function storage() {
  const values = new Map<string, string>();
  return {
    values, get length() { return values.size; }, key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (name: string) => values.get(name) ?? null,
    setItem: (name: string, value: string) => { values.set(name, value); },
    removeItem: (name: string) => { values.delete(name); },
  };
}
const words = (text: string): SavedReply => ({ projectId: project, text, selection: { requestReply: false }, files: 0 });

test("Words are kept per person and Ticket", () => {
  const store = storage();
  saveReply("som", "t1", words("The printer stops"), store);
  saveReply("som", "t2", words("Another"), store);
  assert.equal(loadReply("som", "t1", store)?.text, "The printer stops");
  assert.equal(loadReply("lek", "t1", store), undefined);
  saveReply("som", "t1", undefined, store);
  assert.equal(loadReply("som", "t1", store), undefined);
  assert.equal(loadReply("som", "t2", store)?.text, "Another");
});

test("Another person's sign-in deletes the words of others, and signing out deletes all and saves nothing more", () => {
  const store = storage();
  store.setItem("track-ease.answers.som.a1", "kept");
  saveReply("som", "t1", words("Som's"), store);
  saveReply("lek", "t1", words("Lek's"), store);
  forgetReplies("lek", store);
  assert.deepEqual([...store.values.keys()], ["track-ease.answers.som.a1", "track-ease.replies.lek.t1"]);
  assert.equal(repliesAreOver(), false);
  forgetReplies(undefined, store);
  saveReply("lek", "t1", words("Too late"), store);
  assert.deepEqual([...store.values.keys()], ["track-ease.answers.som.a1"]);
  assert.equal(repliesAreOver(), true);
  forgetReplies("lek", store);
  assert.equal(repliesAreOver(), false);
});

test("Full, blocked or damaged storage gives no error", () => {
  const blocked = { length: 1, key() { throw new Error("blocked"); }, getItem() { throw new Error("blocked"); }, setItem() { throw new Error("full"); }, removeItem() { throw new Error("blocked"); } };
  assert.doesNotThrow(() => saveReply("som", "t1", words("x"), blocked));
  assert.equal(loadReply("som", "t1", blocked), undefined);
  assert.doesNotThrow(() => forgetReplies("som", blocked));
  const damaged = storage();
  for (const value of ["{", "3", "{\"text\":3}", "null"]) {
    damaged.setItem("track-ease.replies.som.t1", value);
    assert.equal(loadReply("som", "t1", damaged), undefined);
  }
});

test("A draft saves every change, and an emptied or sent one removes itself", async () => {
  let saved: SavedReply | undefined;
  const draft = new TicketReplyDraft(project, undefined, reply => { saved = reply; });
  draft.owner.setDescription("Half a sen");
  assert.equal(saved?.text, "Half a sen");
  assert.equal(saved?.requestId, undefined);
  draft.update({ link: { kind: "external", url: "https://example.com" } });
  draft.owner.setDescription("");
  assert.equal(saved?.selection.link?.kind, "external");
  draft.update({ link: undefined });
  assert.equal(saved, undefined);

  draft.owner.setDescription("Send this");
  let requestId = "";
  await draft.owner.submit({
    mediaEnabled: false, createUploadIntent: async () => { throw new Error("no files"); }, cancelUploadIntent: async () => ({ state: "completed" }),
    createTicket: async args => { requestId = args.requestId; assert.equal(saved?.requestId, requestId); assert.equal(saved?.text, "Send this"); },
  });
  draft.clear();
  assert.equal(saved, undefined);
  draft.dispose();
  draft.owner.setDescription("after");
  assert.equal(saved, undefined);
});

test("Words that were on their way at a reload go again as the same request", async () => {
  const draft = new TicketReplyDraft(project, { ...words("Did this go?"), requestId: "first-try" });
  assert.deepEqual([draft.owner.getSnapshot().description, draft.owner.getSnapshot().retryLocked], ["Did this go?", true]);
  draft.owner.setDescription("Changed");
  assert.equal(draft.owner.getSnapshot().description, "Did this go?");
  let sent: unknown;
  assert.equal(await draft.owner.submit({
    mediaEnabled: false, createUploadIntent: async () => { throw new Error("no files"); }, cancelUploadIntent: async () => ({ state: "completed" }),
    createTicket: async ({ requestId, description }) => { sent = [requestId, description]; },
  }), true);
  assert.deepEqual(sent, ["first-try", "Did this go?"]);
  assert.equal(draft.owner.getSnapshot().description, "");
});

test("Files are not kept, only how many there were, and words with files are a new request", () => {
  const draft = new TicketReplyDraft(project, { ...words("With photos"), files: 2 });
  assert.equal(draft.getSelection().lostFiles, 2);
  assert.equal(draft.owner.getSnapshot().retryLocked, false);
  draft.clear();
  assert.equal(draft.getSelection().lostFiles, undefined);
});
