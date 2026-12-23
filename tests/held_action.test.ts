import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { finishHeldActions, HeldAction, HOLD_MS } from "../src/lib/held-action";

/** Just enough of a page to leave it. */
function fakePage() {
  const page = Object.assign(new EventTarget(), { visibilityState: "visible" });
  const window = new EventTarget();
  Object.assign(globalThis, { window, document: page });
  return {
    hide() { page.visibilityState = "hidden"; page.dispatchEvent(new Event("visibilitychange")); },
    asksBeforeClosing() {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    },
  };
}

test("a held action runs once, after the wait, and can be stopped or sent at once", async t => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  t.after(() => { mock.timers.reset(); Reflect.deleteProperty(globalThis, "window"); Reflect.deleteProperty(globalThis, "document"); });
  const page = fakePage();
  const ran: string[] = [];
  const held = new HeldAction();
  const seen: boolean[] = [];
  held.subscribe(() => seen.push(held.getUntil() !== undefined));
  const run = (name: string) => async () => { ran.push(name); };

  held.start(run("first"));
  held.start(run("second"));
  assert.equal(held.getUntil(), HOLD_MS);
  assert.equal(page.asksBeforeClosing(), true);
  mock.timers.tick(HOLD_MS - 1);
  assert.deepEqual(ran, []);
  mock.timers.tick(1);
  assert.deepEqual(ran, ["first"], "one at a time");
  assert.equal(page.asksBeforeClosing(), true, "it is on its way, not there yet");
  await held.now();
  assert.equal(page.asksBeforeClosing(), false);
  assert.deepEqual([held.isActive(), seen[0], seen.at(-1)], [false, true, false]);

  held.start(run("stopped"));
  assert.equal(held.isActive(), true);
  held.stop();
  assert.equal(page.asksBeforeClosing(), false);
  mock.timers.tick(HOLD_MS);
  await held.now();
  assert.deepEqual(ran, ["first"]);

  held.start(run("now"));
  await held.now();
  mock.timers.tick(HOLD_MS);
  assert.deepEqual(ran, ["first", "now"]);
});

test("a message on its way counts until it has arrived, and signing out waits for every one", async () => {
  const [first, second] = [new HeldAction(), new HeldAction()];
  let arrive = (_: string) => {};
  first.start(() => new Promise<string>(resolve => { arrive = resolve; }), { name: "reply" });
  void first.now();
  assert.deepEqual([first.getUntil(), first.isActive(), first.getName()], [undefined, true, "reply"]);
  first.start(async () => assert.fail("one at a time"));
  second.start(async () => { throw new Error("offline"); });
  const all = finishHeldActions();
  assert.equal(second.isActive(), true);
  arrive("sent");
  assert.equal(await first.now(), "sent");
  assert.equal(await all, false, "one failed");
  assert.deepEqual([first.isActive(), second.isActive()], [false, false]);

  first.start(async () => false);
  assert.equal(await finishHeldActions(), false, "one said it did not go");
  first.start(async () => true);
  second.start(async () => {});
  assert.equal(await finishHeldActions(), true);
  assert.equal(await finishHeldActions(), true, "nothing waits");

  // Sent while signing out waits for another one.
  const sent: string[] = [];
  first.start(async () => { second.start(async () => { sent.push("second"); }); });
  assert.equal(await finishHeldActions(), true);
  assert.deepEqual([sent, second.isActive()], [["second"], false]);
  // One that fails before the other has arrived counts too.
  first.start(() => new Promise<string>(resolve => { arrive = resolve; }));
  const leaving = finishHeldActions();
  second.start(async () => { throw new Error("offline"); });
  await second.now().catch(() => {});
  assert.equal(second.isActive(), false);
  arrive("sent");
  assert.equal(await leaving, false);
});

test("leaving the page sends a message that waits, and leaves other held actions alone", async t => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  t.after(() => { mock.timers.reset(); Reflect.deleteProperty(globalThis, "window"); Reflect.deleteProperty(globalThis, "document"); });
  const page = fakePage();
  const ran: string[] = [];
  const [message, other, dismissal] = [new HeldAction(), new HeldAction(), new HeldAction()];
  message.start(async () => { ran.push("message"); });
  other.start(async () => { ran.push("other"); });
  dismissal.start(async () => { ran.push("dismissal"); }, { wait: 10_000, mustRun: false });
  message.stop();
  assert.equal(page.asksBeforeClosing(), true, "the other message still waits");
  page.hide();
  assert.deepEqual(ran, ["other"]);
  await other.now();
  assert.equal(page.asksBeforeClosing(), false);
  mock.timers.tick(10_000);
  assert.deepEqual(ran, ["other", "dismissal"]);
});
