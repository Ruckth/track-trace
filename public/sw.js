// Notifications for staff, and nothing else: it shows one, and opens its Ticket on a tap.
// It caches nothing and has no fetch handler, so it never answers for a page.
self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("push", event => {
  let news = {};
  try { news = event.data.json(); } catch { /* A browser must show something for every push. */ }
  event.waitUntil(self.registration.showNotification(news.title || "Track Trace", {
    body: news.body, tag: news.tag, icon: "/icon-192.png", badge: "/badge-96.png", data: { url: news.url || "/staff" },
  }));
});

/**
 * Asks an open tab whether it can show the address itself, so what is half written there stays. A staff tab
 * answers "here" and waits to be chosen. One loaded before `ask` shows it at once and answers "ok".
 */
const handOver = (tab, url) => new Promise(resolve => {
  const channel = new MessageChannel();
  const wait = setTimeout(() => resolve(), 500);
  channel.port1.onmessage = event => { clearTimeout(wait); resolve(event.data); };
  tab.postMessage({ type: "open-ticket", url, ask: true }, [channel.port2]);
});

async function openTicket(url) {
  // Only the staff workspace answers; any other tab is left alone. All are asked at once: a browser lets a tap
  // open a window only for a short while, and asking them in turn took half a second for every silent tab.
  const tabs = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const answers = await Promise.all(tabs.map(tab => handOver(tab, url)));
  const chosen = answers.findIndex(Boolean);
  if (chosen < 0) return await self.clients.openWindow(url);
  if (answers[chosen] === "here") tabs[chosen].postMessage({ type: "open-ticket", url });
  return await tabs[chosen].focus();
}

self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil(openTicket(event.notification.data.url));
});
