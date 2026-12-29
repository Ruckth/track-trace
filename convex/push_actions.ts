"use node";

import { generateRequestDetails } from "web-push";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalJobAction } from "./functions";
import { pushConfig, quiet } from "./domain/push";
import { morningAfter } from "../shared/working-hours";

/** Waits before the next try of a push service that is busy or out of reach. */
const RETRY_AFTER_MS = [30_000, 5 * 60_000];

/**
 * One push to one device. The encryption and our signature come from the web-push
 * library; the request is ours, so that it has a time limit and follows no redirect.
 * A retry carries the same tag, so a phone that did get the first one shows it once.
 */
export const send = internalJobAction({
  name: "push_actions:send", args: { itemId: v.id("staffInbox"), deviceId: v.id("pushDevices"), attempt: v.number() },
  handler: async (ctx, { itemId, deviceId, attempt }): Promise<void> => {
    // A send or a retry that meets the night waits for 8:00 and is checked again then. The morning run leaves
    // these alone: it takes only rows that were made at night.
    if (quiet(Date.now())) {
      await ctx.scheduler.runAt(morningAfter(Date.now()), internal.push_actions.send, { itemId, deviceId, attempt: 0 });
      return;
    }
    const config = pushConfig();
    const made = config && await ctx.runQuery(internal.push.prepare, { itemId, deviceId });
    if (!config || !made) return;
    let status = 0;
    try {
      const request = generateRequestDetails(made.subscription, JSON.stringify(made.message), {
        vapidDetails: config, TTL: made.ttl, urgency: "high", topic: made.message.tag.slice(0, 32),
      });
      const headers = Object.fromEntries(Object.entries(request.headers).filter(([name]) => name !== "Content-Length").map(([name, value]) => [name, String(value)]));
      status = (await fetch(request.endpoint, { method: "POST", headers, body: new Uint8Array(request.body!), redirect: "manual", signal: AbortSignal.timeout(10_000) })).status;
    } catch (error) {
      console.warn("push not sent", error instanceof Error ? error.name : typeof error);
    }
    if (status >= 200 && status < 300) return;
    if (status === 404 || status === 410) await ctx.runMutation(internal.push.gone, { deviceId });
    else if ((status === 0 || status === 429 || status >= 500) && attempt < RETRY_AFTER_MS.length) {
      await ctx.scheduler.runAfter(RETRY_AFTER_MS[attempt], internal.push_actions.send, { itemId, deviceId, attempt: attempt + 1 });
    } else console.warn("push refused", status);
  },
});
