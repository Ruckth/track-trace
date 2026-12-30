/**
 * The push services of the browsers we know. A device names the address we post to,
 * so any other address is refused: nobody can point the server somewhere else.
 */
const SERVICES = [/^fcm\.googleapis\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/];

export function pushAddressAllowed(endpoint: string, local: boolean) {
  let url: URL;
  try { url = new URL(endpoint); } catch { return false; }
  if (endpoint.length > 1000 || url.username || url.password) return false;
  // The fake push service of the browser test, on this computer only.
  if (local && url.protocol === "http:" && url.hostname === "127.0.0.1") return true;
  return url.protocol === "https:" && !url.port && SERVICES.some(service => service.test(url.hostname));
}
