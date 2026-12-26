import { ConvexHttpClient } from "convex/browser";
import type { SessionTokens } from "../ticket/remote";
import { seedDevelopment } from "./seed";
import { verifyResetCli } from "./verify-cli";

/**
 * Seeds and verifies with the Owner's fresh post-clear session. The tokens stay
 * in this process: never printed, written or passed through the environment.
 */
export async function seedAsOwner(url: string, owner: SessionTokens) {
  const client = new ConvexHttpClient(url, { logger: false });
  client.setAuth(owner.accessToken);
  const result = await seedDevelopment(client);
  // The CLI check rotates this same session like a saved login, then signs it out.
  result.checks.push(...await verifyResetCli(url, owner.refreshToken));
  return result;
}
