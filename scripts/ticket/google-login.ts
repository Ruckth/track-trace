/**
 * Named staff sign-in for the CLI: the same Clerk start/complete adapter as
 * the browser, returning to a loopback listener. The deployment must allow the
 * loopback origin in AUTH_REDIRECT_ORIGINS (default port 4271).
 */
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { platform } from "node:os";
import { SIGN_IN_MINUTES } from "./deployment";
import { authError } from "./errors";
import type { SessionTokens, TicketRemote } from "./remote";

export const DEFAULT_LOOPBACK_PORT = 4271;
const CODE_PARAM = "convexAuthCode";

function openInBrowser(url: string) {
  if (platform() === "darwin") spawn("/usr/bin/open", [url], { stdio: "ignore", detached: true }).unref();
  // Only the provider URL is printed; it carries no credential.
  process.stderr.write(`Waiting up to ${SIGN_IN_MINUTES} minutes for you to sign in with Clerk in your browser:\n${url}\n`);
}

export async function googleLoopbackSignIn(
  remote: Pick<TicketRemote, "startGoogle" | "completeGoogle">,
  url: string,
  options: { port?: number; timeoutMs?: number; open?: (url: string) => void } = {},
): Promise<SessionTokens | null> {
  const port = options.port ?? DEFAULT_LOOPBACK_PORT;
  const redirectTo = `http://127.0.0.1:${port}/`;
  const server = createServer();
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", resolve); }).catch((error: NodeJS.ErrnoException) => {
    throw error.code === "EADDRINUSE" ? authError("SIGN_IN_BUSY", "Another sign-in is already waiting on this computer.", "Finish it in the browser, then retry the original command.") : error;
  });
  try {
    const { redirect, state } = await remote.startGoogle(url, redirectTo).catch((error: unknown) => {
      if (!(error instanceof Error) || !error.message.includes("is not in allowedRedirectOrigins")) throw error;
      throw authError("SIGN_IN_NOT_ENABLED", "This deployment does not accept sign-in from the command line yet.",
        `Its operator adds ${new URL(redirectTo).origin} to AUTH_REDIRECT_ORIGINS, as described in docs/identity.md.`);
    });
    const code = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(authError("SIGN_IN_TIMEOUT", "Nobody finished signing in.", "Run the same command again when a person can use the browser.")), options.timeoutMs ?? SIGN_IN_MINUTES * 60_000);
      server.on("request", (request, response) => {
        const received = new URL(request.url ?? "/", redirectTo);
        if (received.pathname !== "/") { response.writeHead(404).end(); return; }
        const value = received.searchParams.get(CODE_PARAM);
        response.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
        response.end(value ? "Signed in. Return to the terminal. / เข้าสู่ระบบแล้ว กลับไปที่เทอร์มินัล" : "Sign-in did not finish. Return to the terminal.");
        clearTimeout(timer);
        if (value) resolve(value);
        else reject(authError("SIGN_IN_FAILED", "The browser sign-in was cancelled or refused.", "Run the same command again to retry."));
      });
    });
    (options.open ?? openInBrowser)(redirect);
    return await remote.completeGoogle(url, await code, state);
  } finally {
    server.close();
  }
}

/** Disposable local backend: a seeded staff account instead of Google. */
export function isLoopbackDeployment(url: string) {
  try { return ["127.0.0.1", "localhost", "[::1]"].includes(new URL(url).hostname); } catch { return false; }
}
