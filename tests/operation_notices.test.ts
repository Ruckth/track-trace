import assert from "node:assert/strict";
import test from "node:test";
import type { ExternalToast } from "sonner";
import type { Id } from "../convex/_generated/dataModel";
import type { StatusReward } from "../shared/shop-contracts";
import { rewardCopy } from "../src/features/shop/reward-copy";
import { createOperationNotices, currentNotices, dismissNotices, type Toaster } from "../src/features/tickets/operation-notices";
import { lastChange, onLastChange, rememberChange } from "../src/features/tickets/last-change";
import { ticketOperations, type StatusDetail, type TicketAdapter } from "../src/features/tickets/operations";

const ticketId = "ticket-1" as Id<"tickets">;
const item = { _id: ticketId, version: 4, ticketNumber: 12, projectKey: "POS" };
const award = (levelAfter = 2): StatusReward => ({ kind: "award", exp: 10, bolts: 10, levelBefore: 2, levelAfter });
const reversal: StatusReward = { kind: "reversal", exp: -10, bolts: -10, levelBefore: 2, levelAfter: 2 };
const settle = () => new Promise(resolve => setImmediate(resolve));
const press = (button: ExternalToast["action"]) => (button as unknown as { onClick: () => void }).onClick();

/** Status writes return version 5 and undo returns 6. Reward reads wait until the test answers them. */
function harness({ undoFails = false } = {}) {
  const toasts: { title: string; options?: ExternalToast }[] = [];
  const dismissed: (string | number)[] = [];
  // Like sonner, a toast keeps the id it was given, or gets one.
  const toaster: Toaster = {
    success: (title, options) => { const at = toasts.push({ title, options }); return options?.id ?? at; },
    error: title => toasts.push({ title }), dismiss: id => dismissed.push(id),
  };
  const asked: StatusDetail[] = [];
  const answers = new Map<number, (reward: StatusReward | null) => void>();
  let shopOpened = 0;
  let undos = 0;
  const adapter = {
    status: async () => ({ version: 5, eventId: "event-5" }),
    undoStatus: async () => { undos++; if (undoFails) throw new Error("offline"); return { version: 6 }; },
    edit: async () => ({ version: 5, eventId: "event-edit" }),
  } as unknown as TicketAdapter;
  const notices = createOperationNotices(toaster, { message: message => message, undo: "Undo", failure: () => "Failed" }, {
    copy: rewardCopy.en,
    openShop: () => { shopOpened++; },
    read: detail => { asked.push(detail); return new Promise(resolve => answers.set(detail.version, resolve)); },
  });
  const answer = async (version: number, reward: StatusReward | null) => { answers.get(version)!(reward); await settle(); };
  return { toasts, dismissed, notices, asked, answer, operations: ticketOperations(adapter, notices), shopOpened: () => shopOpened, undos: () => undos };
}

test("the reward is read for the version each write returned and joins that change's toast", async () => {
  const h = harness();
  await h.operations.status(item, "done");
  assert.deepEqual(h.asked, [{ ticketId, version: 5 }]);
  assert.deepEqual(h.toasts.map(toast => toast.options?.id), ["ticket-status-ticket-1-5"]);
  await h.answer(5, award());
  assert.equal(h.toasts.length, 2);
  const [shown, updated] = h.toasts;
  assert.deepEqual([updated.title, updated.options?.id, updated.options?.description], ["POS-0012 · statusUpdated", "ticket-status-ticket-1-5", "+10 EXP · +10 Bolts"]);
  // The update keeps Undo and offers no shop link without a level-up.
  assert.equal(updated.options?.action, shown.options?.action);
  assert.equal(updated.options?.cancel, undefined);

  press(updated.options?.action);
  await settle();
  assert.deepEqual(h.asked.at(-1), { ticketId, version: 6 });
  await h.answer(6, reversal);
  const undone = h.toasts.at(-1)!;
  assert.deepEqual([undone.title, undone.options?.id, undone.options?.description], ["POS-0012 · Status undone", "ticket-status-ticket-1-6", "−10 EXP · −10 Bolts"]);
  assert.equal(h.toasts.length, 3);
});

test("a status notice names the status, and other notices keep their words", () => {
  const titles: string[] = [];
  const notices = createOperationNotices({ success: title => titles.push(title), error: () => {}, dismiss: () => {} },
    { message: (message, status) => status ?? message, undo: "Undo", failure: () => "Failed" });
  notices.success("statusUpdated", "POS-0012", undefined, { ticketId, version: 5, status: "done" });
  notices.success("ticketUpdated", "POS-0012");
  assert.deepEqual(titles, ["POS-0012 · done", "POS-0012 · ticketUpdated"]);
});

test("a newer change takes the older notice of the same Ticket away, with its useless Undo", async t => {
  dismissNotices({ dismiss: () => {} }, undefined);
  t.after(() => dismissNotices({ dismiss: () => {} }, undefined));
  const h = harness();
  const undo = async () => ({ version: 9 });
  h.notices.success("statusUpdated", "POS-0012", undo, { ticketId, version: 5, status: "in_progress" });
  h.notices.success("statusUpdated", "POS-0013", undo, { ticketId: "ticket-2" as Id<"tickets">, version: 5, status: "done" });
  assert.deepEqual(h.dismissed, [], "another Ticket keeps its Undo");
  h.notices.success("statusUpdated", "POS-0012", undo, { ticketId, version: 6, status: "done" });
  assert.deepEqual(h.dismissed, ["ticket-status-ticket-1-5"]);
  // The older reward arrives now: its notice is gone and stays gone.
  const shown = h.toasts.length;
  h.notices.success("ticketUpdated", "POS-0012", undo);
  assert.deepEqual(h.dismissed, ["ticket-status-ticket-1-5", "ticket-status-ticket-1-6"], "an edit moves the version too");
  assert.equal(h.toasts.length, shown + 1);
});

test("a level-up offers See your shop", async () => {
  const h = harness();
  await h.operations.status(item, "done");
  await h.answer(5, award(3));
  const cancel = h.toasts[1].options?.cancel as unknown as { label: string; onClick: () => void };
  assert.equal(cancel.label, "See your shop");
  cancel.onClick();
  assert.equal(h.shopOpened(), 1);
});

test("an award that arrives after Undo was pressed is dropped", async () => {
  const h = harness();
  await h.operations.status(item, "done");
  press(h.toasts[0].options?.action);
  await settle();
  await h.answer(5, award());
  assert.equal(h.toasts.length, 1);
  // The undo still reports the reversal on its own toast.
  await h.answer(6, reversal);
  assert.deepEqual(h.toasts.map(toast => toast.title), ["POS-0012 · statusUpdated", "POS-0012 · Status undone"]);
});

test("a toast that was dismissed or closed itself is never brought back", async () => {
  for (const close of ["onDismiss", "onAutoClose"] as const) {
    const h = harness();
    await h.operations.status(item, "done");
    // A Project switch dismisses every toast, which reaches onDismiss.
    h.toasts[0].options![close]!(undefined as never);
    await h.answer(5, award(3));
    assert.equal(h.toasts.length, 1, close);
  }
});

test("a staff member who was not paid sees no line, after the change or after Undo", async () => {
  const h = harness();
  await h.operations.status(item, "done");
  await h.answer(5, null);
  assert.equal(h.toasts.length, 1);
  press(h.toasts[0].options?.action);
  await settle();
  await h.answer(6, null);
  assert.equal(h.toasts.length, 1);
});

test("a failed read leaves the notice as it is, and other changes never read the shop", async () => {
  const titles: string[] = [];
  const notices = createOperationNotices({ success: title => titles.push(title), error: title => titles.push(`error: ${title}`), dismiss: () => {} },
    { message: message => message, undo: "Undo", failure: () => "Failed" },
    { copy: rewardCopy.en, openShop: () => {}, read: () => Promise.reject(new Error("offline")) });
  notices.success("statusUpdated", "POS-0012", undefined, { ticketId, version: 5 });
  await settle();
  assert.deepEqual(titles, ["POS-0012 · statusUpdated"]);

  const h = harness();
  await h.operations.edit(item, "Title", "Description");
  assert.deepEqual(h.asked, []);
  assert.equal(h.toasts[0].options?.id, undefined);
});

test("a Project switch or sign-out is final: nothing started before it shows a toast afterwards", async () => {
  let dismissed = 0;
  const dismiss = () => dismissNotices({ dismiss: () => { dismissed++; } });

  // The reward read lands after the dismissal, even though sonner never reported onDismiss.
  const read = harness();
  await read.operations.status(item, "done");
  dismiss();
  await read.answer(5, award(3));
  assert.equal(read.toasts.length, 1);

  // Undo was pressed, then the Project changed before the reversal was read.
  const reversed = harness();
  await reversed.operations.status(item, "done");
  press(reversed.toasts[0].options?.action);
  await settle();
  dismiss();
  await reversed.answer(6, reversal);
  assert.equal(reversed.toasts.length, 1);

  // Undo failed after the user signed out.
  const failed = harness({ undoFails: true });
  await failed.operations.status(item, "done");
  press(failed.toasts[0].options?.action);
  dismiss();
  await settle();
  assert.deepEqual(failed.toasts.map(toast => toast.title), ["POS-0012 · statusUpdated"]);
  assert.equal(dismissed, 3);

  // Notices made after the dismissal work as before.
  const fresh = harness({ undoFails: true });
  await fresh.operations.status(item, "done");
  await fresh.answer(5, award());
  press(fresh.toasts[1].options?.action);
  await settle();
  assert.deepEqual(fresh.toasts.map(toast => toast.title), ["POS-0012 · statusUpdated", "POS-0012 · statusUpdated", "POS-0012 · Failed"]);
});

test("a change still saving when the Project switches shows no toast and reads no reward", async () => {
  const h = harness();
  const saving = h.operations.status(item, "done");
  dismissNotices({ dismiss: () => {} });
  await saving;
  await settle();
  assert.deepEqual([h.toasts.length, h.asked.length], [0, 0]);

  // It waited for a reply first, and the Project switched meanwhile.
  const live = currentNotices();
  dismissNotices({ dismiss: () => {} });
  await h.operations.status(item, "done", live);
  await settle();
  assert.deepEqual([h.toasts.length, lastChange(ticketId)], [0, undefined]);

  // The next change, started after the switch, shows its toast as usual.
  await h.operations.status(item, "done");
  assert.equal(h.toasts.length, 1);
});

test("a Project switch or sign-out hides the toasts on screen at once", () => {
  const shown = [{ dataset: {} as Record<string, string> }, { dataset: {} as Record<string, string> }];
  const page = { querySelectorAll: (selector: string) => (selector === "[data-sonner-toast]" ? shown : []) } as unknown as ParentNode;
  let dismissed = 0;
  dismissNotices({ dismiss: () => { dismissed++; } }, page);
  assert.deepEqual(shown.map(toast => toast.dataset.cleared), ["", ""]);
  assert.equal(dismissed, 1);
});

test("the latest status change can be undone beside the Ticket after its toast has gone", async t => {
  t.after(() => dismissNotices({ dismiss: () => {} }, undefined));
  const h = harness();
  let told = 0;
  t.after(onLastChange(() => { told++; }));
  await h.operations.status(item, "waiting");
  const change = lastChange(ticketId);
  assert.deepEqual([change?.kind, change?.version, h.toasts[0].options?.duration], ["status", 5, 10_000]);
  h.toasts[0].options!.onAutoClose!(undefined as never);
  assert.equal(lastChange(ticketId), change, "the toast closed itself, the offer stays");
  await change!.undo();
  await settle();
  assert.equal(h.undos(), 1);
  assert.deepEqual(h.asked.at(-1), { ticketId, version: 6 }, "the same undo as the toast");
  assert.equal(lastChange(ticketId), undefined, "one change, one undo");

  // Pressed in the toast instead: the line beside the Ticket goes, and nothing is undone twice.
  await h.operations.status(item, "waiting");
  press(h.toasts.at(-1)!.options?.action);
  await settle();
  assert.deepEqual([lastChange(ticketId), h.undos()], [undefined, 2]);

  // Undo in the toast of an older change leaves the newer change its own.
  await h.operations.status(item, "waiting");
  const older = h.toasts.at(-1)!;
  const newer = { kind: "assignment" as const, version: 9, undo: async () => {} };
  rememberChange(ticketId, newer);
  press(older.options?.action);
  await settle();
  assert.equal(lastChange(ticketId), newer);

  await h.operations.status(item, "waiting");
  assert.ok(lastChange(ticketId));
  dismissNotices({ dismiss: () => {} }, undefined);
  assert.equal(lastChange(ticketId), undefined, "a Project switch or sign-out ends the offer");
  assert.ok(told >= 4);
});
