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

/** Asks an open tab to show the address itself, so what is half written there stays. */
const handOver = (tab, url) => new Promise(resolve => {
  const channel = new MessageChannel();
  const wait = setTimeout(() => resolve(false), 500);
  channel.port1.onmessage = () => { clearTimeout(wait); resolve(true); };
  tab.postMessage({ type: "open-ticket", url }, [channel.port2]);
});

async function openTicket(url) {
  // Only the staff workspace answers; any other tab is left alone.
  for (const tab of await self.clients.matchAll({ type: "window", includeUncontrolled: true })) {
    if (await handOver(tab, url)) return await tab.focus();
  }
  return await self.clients.openWindow(url);
}

self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil(openTicket(event.notification.data.url));
});
