import assert from "node:assert/strict";
import test from "node:test";
import { forgetDevice } from "../src/features/tickets/push-device";

/** A browser with one subscription. `unsubscribe` is what its push service does. */
function browser(unsubscribe: () => Promise<boolean> = async () => true) {
  const calls: string[] = [];
  const subscription = { endpoint: "https://fcm.googleapis.com/fcm/send/a", unsubscribe: () => { calls.push("unsubscribed"); return unsubscribe(); } };
  const registration = { pushManager: { getSubscription: async () => subscription } };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { serviceWorker: { getRegistration: async () => registration } } });
  Object.defineProperty(globalThis, "window", { configurable: true, value: { PushManager: {}, Notification: {} } });
  Object.defineProperty(globalThis, "Notification", { configurable: true, value: {} });
  return { calls, subscription };
}
const never = () => new Promise<never>(() => {});

test("signing out removes the device and drops the browser's address", async () => {
  const { calls, subscription } = browser();
  await forgetDevice(async endpoint => { calls.push(`removed ${endpoint}`); });
  assert.deepEqual(calls, [`removed ${subscription.endpoint}`, "unsubscribed"]);
});

test("the address is dropped when the server call fails or does not answer, and sign-out goes on", async () => {
  for (const remove of [async () => { throw new Error("offline"); }, never]) {
    const { calls } = browser(), started = Date.now();
    await forgetDevice(remove);
    assert.deepEqual(calls, ["unsubscribed"]);
    assert.ok(Date.now() - started < 1500);
  }
  browser(never);
  const started = Date.now();
  await forgetDevice(async () => {});
  assert.ok(Date.now() - started < 1500);
});
