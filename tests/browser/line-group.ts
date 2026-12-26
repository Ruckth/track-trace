// A LINE group on the local backend, for flows that only show with one.
import assert from "node:assert/strict";
import { after } from "node:test";
import type { FunctionReference } from "convex/server";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { loadPorts } from "../../scripts/worktree-ports.mjs";
import { convex, localIdentityAdmin, seed } from "./harness";

export async function until(check: () => Promise<boolean>, label: string) {
  const deadline = Date.now() + 10_000;
  while (!await check()) {
    assert.ok(Date.now() < deadline, `timed out waiting for ${label}`);
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}

/** A Project of its own with a bot that has joined one group. */
export async function lineGroup(letter: string) {
  const key = `${letter}${crypto.randomUUID().replace(/-/g, "").slice(0, 7).toUpperCase()}`;
  const project = await convex.mutation(api.projects.createProject, { token: seed.sessions[0], name: `LINE ${key}`, key });
  const admin = localIdentityAdmin();
  const { slug } = await admin(internal.line_local.seed, { projectKey: key });
  await admin(internal.line_local.replay as unknown as FunctionReference<"mutation", "internal", { sitePort: number; botSelector: string; fixture: string }>, {
    sitePort: Number(loadPorts().CONVEX_SITE_PORT), botSelector: slug,
    fixture: JSON.stringify([{ webhookEventId: crypto.randomUUID(), timestamp: Date.now(), source: { type: "group", groupId: key }, replyToken: "fixture-reply-token", type: "join" }]),
  });
  const [bot] = await convex.query(api.line.listBots, { token: seed.sessions[0], projectId: project._id });
  const chat = async () => (await convex.query(api.line.listChats, { token: seed.sessions[0], botId: bot._id }))[0];
  await until(async () => Boolean(await chat()), "the group");
  after(async () => { await admin(internal.projects.setArchived, { projectId: project._id, archived: true }); });
  return { key, projectId: project._id, chat: await chat(), link: (ticketId: Id<"tickets">) => admin(internal.line_local.link, { ticketId }) };
}
