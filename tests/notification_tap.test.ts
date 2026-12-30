/** A tap on a notification: which tab shows its Ticket, or whether a window opens. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

type Message = { type: string; url: string; ask?: boolean };
/** `silent`: a customer's tab. `staff`: asks first. `old`: a staff tab loaded before that, which goes at once. */
type Kind = "silent" | "staff" | "old";

function tap(kinds: Kind[]) {
  const log: string[] = [];
  const tabs = kinds.map((kind, index) => ({
    postMessage(message: Message, ports: MessagePort[] = []) {
      if (kind === "silent") return;
      if (!message.ask || kind === "old") log.push(`goes ${index}`);
      ports[0]?.postMessage(kind === "staff" && message.ask ? "here" : "ok");
    },
    focus: async () => { log.push(`focus ${index}`); },
  }));
  const self = { addEventListener() {}, clients: { matchAll: async () => tabs, openWindow: async () => { log.push("window"); } } };
  // Node stays up for as long as a port is open.
  const ports: MessagePort[] = [];
  class Channel extends MessageChannel { constructor() { super(); ports.push(this.port1, this.port2); } }
  const context = vm.createContext({ self, MessageChannel: Channel, setTimeout, clearTimeout });
  vm.runInContext(readFileSync(new URL("../public/sw.js", import.meta.url), "utf8"), context);
  const opened = (context as unknown as { openTicket(url: string): Promise<void> }).openTicket("/staff?ticket=t1");
  return { log, done: opened.finally(() => ports.forEach(port => port.close())) };
}

test("silent tabs are waited for together, so a window still opens soon after the tap", async () => {
  const started = Date.now(), { log, done } = tap(["silent", "silent", "silent", "silent"]);
  await done;
  assert.deepEqual(log, ["window"]);
  assert.ok(Date.now() - started < 1500);
});

test("of several staff tabs only the chosen one goes to the Ticket, and one loaded before still shows it", async () => {
  const several = tap(["silent", "staff", "staff"]);
  await several.done;
  assert.deepEqual(several.log, ["goes 1", "focus 1"]);
  const before = tap(["old"]);
  await before.done;
  assert.deepEqual(before.log, ["goes 0", "focus 0"]);

  // The page's side of it: asked, it answers and stays where it is.
  const gone: string[] = [], answers: unknown[] = [];
  let listener = (_event: unknown) => {};
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { serviceWorker: { addEventListener: (_type: string, heard: typeof listener) => { listener = heard; }, startMessages() {} } } });
  Object.defineProperty(globalThis, "window", { configurable: true, value: { history: { pushState: (_state: unknown, _title: string, url: string) => gone.push(url) } } });
  await import("../src/features/tickets/push-device");
  const send = (ask?: boolean) => listener({ data: { type: "open-ticket", url: "/staff?ticket=t1", ask }, ports: [{ postMessage: (answer: unknown) => answers.push(answer) }] });
  send(true);
  assert.deepEqual([gone, answers], [[], ["here"]]);
  send();
  assert.deepEqual(gone, ["/staff?ticket=t1"]);
});
