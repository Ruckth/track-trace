// A phone's connection on this computer: one shared line with a round trip and a
// bandwidth, in front of the web files and the local Convex backend.
import { createServer, connect } from "node:net";
import { createSecureServer } from "node:http2";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";

const PIECE = 4096;

/** All connections share the line equally, as they would on a phone: a large download slows a message down, but does not hold it back until the end. */
export function slowLine({ rtt, down, up }) {
  const direction = bitsPerSecond => {
    let sending = false, clock = 0, last = 0;
    const flows = [], landing = [];
    // One timer for the first to land. A timer each would sometimes swap two pieces and break the connection.
    const land = () => {
      while (landing.length && landing[0].at <= performance.now()) landing.shift().run();
      if (landing.length) setTimeout(land, Math.max(0, landing[0].at - performance.now()));
    };
    const next = () => {
      const turn = flows.findIndex((flow, index) => index > last && flow.length);
      last = turn >= 0 ? turn : flows.findIndex(flow => flow.length);
      sending = last >= 0;
      if (!sending) return;
      const { bytes, run } = flows[last].shift();
      clock = Math.max(performance.now(), clock) + bytes * 8000 / bitsPerSecond;
      landing.push({ at: clock + rtt / 2, run });
      if (landing.length === 1) setTimeout(land, Math.max(0, landing[0].at - performance.now()));
      // Rounded timers would lose a little of the line each time, so the next piece is chosen just before this one ends.
      setTimeout(next, Math.max(0, clock - performance.now() - 1));
    };
    return () => {
      const flow = [];
      flows.push(flow);
      return (bytes, run) => { flow.push({ bytes, run }); if (!sending) { sending = true; next(); } };
    };
  };
  const toPhone = direction(down), toServer = direction(up);
  const counts = { toPhone: 0, toServer: 0, connections: 0 };
  /** `handshakes`: round trips before the first request, on top of what the protocol itself does here. */
  const open = (port, target, handshakes) => new Promise(resolve => {
    const server = createServer({ noDelay: true }, phone => {
      counts.connections++;
      const upstream = connect({ port: target, host: "127.0.0.1", noDelay: true });
      const ready = performance.now() + handshakes * rtt;
      const carry = (from, to, queue, name, wait) => {
        from.on("data", data => {
          counts[name] += data.length;
          for (let at = 0; at < data.length; at += PIECE) {
            const piece = data.subarray(at, at + PIECE);
            const send = () => queue(piece.length, () => { if (to.writable) to.write(piece); });
            const left = wait ? ready - performance.now() : 0;
            if (left > 0) setTimeout(send, left); else send();
          }
        });
        from.on("end", () => queue(0, () => to.end()));
        from.on("error", () => to.destroy());
        from.on("close", () => queue(0, () => to.destroy()));
      };
      carry(phone, upstream, toServer(), "toServer", true);
      carry(upstream, phone, toPhone(), "toPhone", false);
    });
    server.listen(port, "127.0.0.1", () => resolve(server));
  });
  return { open, counts };
}

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".webp": "image/webp" };

/** Serves builds the way the host does: HTTP/2, Brotli, and hashed files that a browser keeps. */
export function fileServer(extra) {
  const directory = mkdtempSync(join(tmpdir(), "speed-tls-"));
  const key = join(directory, "key.pem"), cert = join(directory, "cert.pem");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=127.0.0.1", "-keyout", key, "-out", cert], { stdio: "ignore" });
  const tls = { key: readFileSync(key), cert: readFileSync(cert) };
  rmSync(directory, { recursive: true, force: true });
  let files = new Map();
  const server = createSecureServer(tls, async (request, response) => {
    const url = new URL(request.url, "https://127.0.0.1");
    const answer = await extra?.(url, request);
    if (answer) { response.writeHead(answer.status ?? 200, answer.headers); response.end(answer.body); return; }
    if (url.pathname.startsWith("/api/")) { response.writeHead(404); response.end(); return; }
    const file = files.get(url.pathname) ?? files.get("/index.html");
    response.writeHead(200, { "content-type": file.type, ...(file.br ? { "content-encoding": "br" } : {}),
      "cache-control": url.pathname.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "public, max-age=0, must-revalidate" });
    response.end(file.br ?? file.body);
  });
  return {
    tls,
    listen: port => new Promise(resolve => server.listen(port, "127.0.0.1", resolve)),
    close: () => server.close(),
    use(folder) {
      files = new Map(readdirSync(folder, { recursive: true }).map(String).filter(name => statSync(join(folder, name)).isFile()).map(name => {
        const body = readFileSync(join(folder, name)), type = TYPES[extname(name)] ?? "application/octet-stream";
        const br = /text|json|svg/.test(type) ? brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } }) : undefined;
        return ["/" + name.replaceAll("\\", "/"), { type, body, br }];
      }));
    },
  };
}
