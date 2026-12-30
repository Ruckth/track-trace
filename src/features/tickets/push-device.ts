/** This browser's side of notifications. The server decides what is sent to whom (convex/push.ts). */

export const canNotify = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

/** On an iPhone or iPad only an app on the Home Screen may ask. */
export function needsHomeScreen() {
  const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  return apple && !window.matchMedia("(display-mode: standalone)").matches && !(navigator as { standalone?: boolean }).standalone;
}

export function deviceName() {
  const agent = navigator.userAgent;
  const system = /iPhone/.test(agent) ? "iPhone" : /iPad/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1) ? "iPad"
    : /Android/.test(agent) ? "Android" : /Macintosh/.test(agent) ? "Mac" : /Windows/.test(agent) ? "Windows" : "Computer";
  const browser = /Edg\//.test(agent) ? "Edge" : /SamsungBrowser/.test(agent) ? "Samsung Internet" : /Firefox|FxiOS/.test(agent) ? "Firefox"
    : /Chrome|CriOS/.test(agent) ? "Chrome" : "Safari";
  return `${system} · ${browser}`;
}

export async function currentSubscription() {
  if (!canNotify()) return null;
  const registration = await navigator.serviceWorker.getRegistration("/");
  return await registration?.pushManager.getSubscription() ?? null;
}

const bytes = (key: string) => Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), char => char.charCodeAt(0));

/** Registering the worker asks the person nothing, so it is done before the press that does. */
export const prepareWorker = () => navigator.serviceWorker.register("/sw.js").then(() => navigator.serviceWorker.ready);

export async function subscribe(publicKey: string) {
  const registration = await prepareWorker();
  const key = bytes(publicKey);
  let subscription = await registration.pushManager.getSubscription();
  // One made for other keys of ours would be refused by its push service.
  const made = subscription?.options.applicationServerKey;
  if (subscription && made && String(new Uint8Array(made)) !== String(key)) { await subscription.unsubscribe(); subscription = null; }
  subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const { endpoint, keys } = subscription.toJSON();
  return { endpoint: endpoint!, p256dh: keys!.p256dh, auth: keys!.auth };
}

/** A tap on a notification opens its Ticket in the tab that is already here. */
function listenForTaps() {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  navigator.serviceWorker.addEventListener("message", event => {
    const data = event.data as { type?: string; url?: string; ask?: boolean } | null;
    if (data?.type !== "open-ticket" || !data.url?.startsWith("/staff")) return;
    // Asked together with the other tabs: only the one chosen next goes there.
    if (data.ask) { event.ports[0]?.postMessage("here"); return; }
    // The router follows the address bar.
    window.history.pushState(null, "", data.url);
    event.ports[0]?.postMessage("ok");
  });
  navigator.serviceWorker.startMessages();
}
// Once, when the staff workspace loads.
listenForTaps();

/** Tells the server this browser is signed in now. It never asks for anything. */
export async function keepDevice(renew: (endpoint: string) => Promise<unknown>) {
  const subscription = await currentSubscription();
  if (subscription && Notification.permission === "granted") await renew(subscription.endpoint);
}

const within = (ms: number, work: Promise<unknown>) => Promise.race([work, new Promise(resolve => setTimeout(resolve, ms))]);

/**
 * Signing out ends notifications in this browser, whichever sign-in turned them on: sign-ins are per tab, and
 * an earlier one may still be alive. The browser drops its address whatever the server call does, which alone
 * stops the pushes. Neither is allowed to hold the sign-out for long.
 */
export async function forgetDevice(remove: (endpoint: string) => Promise<unknown>) {
  const subscription = await currentSubscription();
  if (!subscription) return;
  // Asked first, while the sign-in still stands.
  const removed = (async () => await remove(subscription.endpoint))().catch(() => undefined);
  await within(1000, Promise.all([removed, subscription.unsubscribe().catch(() => false)]));
}
