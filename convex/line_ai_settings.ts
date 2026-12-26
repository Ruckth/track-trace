import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import type { Actor } from "./authz";
import { askLineChoice, lineAiModels, scanLineRequest, syntheticLineAiInput, lineChoiceModel, type LineChoiceModel } from "./adapters/line_ai_provider";
import { lineProject } from "./domain/line";
import {
  lineAiOwnerProject, lineAiReleaseEnabled, openLineAiKey, publicLineAiConnection, readLineAiConnection, sealLineAiKey,
} from "./domain/line_ai_settings";
import { internalActorMutation, lineStaffAction, ownerMutation, staffQuery } from "./functions";
import { lineAiProvider, lineChoiceModelName } from "./line_ai_provider_schema";

const project = { projectId: v.id("projects") };

/** Safe summary for staff: never the key or its ciphertext. */
export const get = staffQuery({
  name: "line_ai_settings:get", args: project,
  handler: async (ctx, { projectId }) => {
    await lineProject(ctx, projectId);
    const connection = await readLineAiConnection(ctx, projectId);
    return {
      releaseEnabled: await lineAiReleaseEnabled(ctx),
      canManage: ctx.actor.role === "staff" && ctx.actor.staffRole === "owner",
      models: lineAiModels,
      connection: publicLineAiConnection(connection),
      // The saved connection is to a model that was tried for answering chats by itself, and it answered the test.
      answersItself: !!connection && !!lineChoiceModel(connection.provider) && !connection.answersError,
      answersError: connection?.keyCipher ? connection.answersError : undefined,
    };
  },
});

function editor(ctx: Pick<MutationCtx, "db"> & { actor: Actor }) {
  return (ctx.actor.staffId && ctx.db.normalizeId("staff", ctx.actor.staffId)) || undefined;
}

async function recordConnectionChange(ctx: Pick<MutationCtx, "db">, connectionId: Id<"lineAiConnections">,
  action: Doc<"lineAiConnectionEvents">["action"]) {
  const row = await ctx.db.get(connectionId);
  if (!row) throw new Error("LINE_AI_NOT_CONFIGURED");
  const { projectId, provider, revision, enabled, updatedAt, updatedBy } = row;
  await ctx.db.insert("lineAiConnectionEvents", {
    projectId, provider, model: lineAiModels[provider], revision, enabled, action, createdAt: updatedAt, staffId: updatedBy,
  });
  return publicLineAiConnection(row);
}

export const disable = ownerMutation({
  name: "line_ai_settings:disable", args: { ...project, expectedRevision: v.optional(v.number()) },
  handler: async (ctx, { projectId, expectedRevision }) => {
    await lineAiOwnerProject(ctx, projectId);
    const row = await readLineAiConnection(ctx, projectId);
    if (!row) return null;
    // The confirmation was about the key it showed, not one saved since.
    if (expectedRevision !== undefined && row.revision !== expectedRevision) throw new Error("LINE_AI_CONNECTION_CHANGED");
    // The key is discarded; enabling again requires a new tested key.
    await ctx.db.patch(row._id, {
      enabled: false, keyCipher: undefined, keyHint: undefined, revision: row.revision + 1,
      authorizationRevision: row.authorizationRevision + 1,
      updatedAt: Date.now(), updatedBy: editor(ctx),
    });
    return recordConnectionChange(ctx, row._id, "disconnected");
  },
});

export const setPaused = ownerMutation({
  name: "line_ai_settings:setPaused",
  args: { ...project, paused: v.boolean(), expectedRevision: v.number() },
  handler: async (ctx, { projectId, paused, expectedRevision }) => {
    await lineAiOwnerProject(ctx, projectId);
    if (!paused && !await lineAiReleaseEnabled(ctx)) throw new Error("LINE_AI_DISABLED");
    const row = await readLineAiConnection(ctx, projectId);
    if (!row?.keyCipher) throw new Error("LINE_AI_NOT_CONFIGURED");
    if (row.revision !== expectedRevision) throw new Error("LINE_AI_CONNECTION_CHANGED");
    if (row.enabled !== paused) return publicLineAiConnection(row);
    await ctx.db.patch(row._id, {
      enabled: !paused, revision: row.revision + 1, updatedAt: Date.now(), updatedBy: editor(ctx),
      authorizationRevision: row.authorizationRevision + 1,
    });
    return recordConnectionChange(ctx, row._id, paused ? "paused" : "resumed");
  },
});

async function permitTest(ctx: Parameters<typeof lineAiOwnerProject>[0], projectId: Id<"projects">) {
  await lineAiOwnerProject(ctx, projectId);
  if (!await lineAiReleaseEnabled(ctx)) throw new Error("LINE_AI_DISABLED");
}

export const beginTest = internalActorMutation({
  name: "line_ai_settings:beginTest", args: project,
  handler: async (ctx, { projectId }) => {
    await permitTest(ctx, projectId);
    const row = await readLineAiConnection(ctx, projectId);
    return { revision: row?.revision ?? 0, picked: row?.choiceModel };
  },
});

export const commitTest = internalActorMutation({
  name: "line_ai_settings:commitTest",
  args: {
    ...project, provider: lineAiProvider, model: v.string(), keyCipher: v.string(), keyHint: v.string(), expectedRevision: v.number(),
    answersError: v.optional(v.string()),
  },
  handler: async (ctx, { projectId, expectedRevision, ...fields }) => {
    await permitTest(ctx, projectId);
    const row = await readLineAiConnection(ctx, projectId);
    // A change made while the test ran wins; this result is discarded.
    if ((row?.revision ?? 0) !== expectedRevision) throw new Error("LINE_AI_CONNECTION_CHANGED");
    const now = Date.now();
    const next = {
      ...fields, answersError: fields.answersError, enabled: row?.keyCipher ? row.enabled : true, revision: expectedRevision + 1,
      testedAt: now, updatedAt: now, updatedBy: editor(ctx),
    };
    if (row) {
      await ctx.db.patch(row._id, next);
      return recordConnectionChange(ctx, row._id, "saved");
    }
    const connectionId = await ctx.db.insert("lineAiConnections", { projectId, authorizationRevision: 0, ...next });
    return recordConnectionChange(ctx, connectionId, "saved");
  },
});

/** Answering by itself asks another model, so one small made-up message tries it too. Returns why it failed. */
async function tryAnswering(model: LineChoiceModel, apiKey: string) {
  try {
    await askLineChoice({ model, apiKey }, { text: "Synthetic connection test. Thank you.", replyTo: null, issues: [], answers: [], files: 0 });
  } catch (error) {
    return error instanceof Error ? error.message : "LINE_AI_PROVIDER_UNAVAILABLE";
  }
}

/**
 * Owner-only: proves the key with one synthetic text, image and PDF request, then saves it. Where the bot
 * could answer by itself with it, the answering model is tried too; a failure there still saves the key.
 */
export const testAndSave = lineStaffAction({
  name: "line_ai_settings:testAndSave",
  args: { ...project, provider: lineAiProvider, apiKey: v.string() },
  handler: async (ctx, { projectId, provider, apiKey }): Promise<ReturnType<typeof publicLineAiConnection>> => {
    const { revision, picked } = await ctx.runMutation(internal.line_ai_settings.beginTest, { projectId });
    const key = apiKey.trim();
    if (key.length < 8 || key.length > 512 || !/^[\x21-\x7e]+$/.test(key)) throw new Error("LINE_AI_KEY_INVALID");
    const model = lineAiModels[provider];
    // A failed test throws a stable code and leaves the saved connection untouched.
    await scanLineRequest({ provider, model, apiKey: key }, syntheticLineAiInput());
    const answering = lineChoiceModel(provider, picked);
    const answersError = answering ? await tryAnswering(answering, key) : undefined;
    return await ctx.runMutation(internal.line_ai_settings.commitTest, {
      projectId, provider, model, keyCipher: await sealLineAiKey(projectId, provider, key), keyHint: key.slice(-4),
      expectedRevision: revision, ...(answersError ? { answersError } : {}),
    });
  },
});

export const beginChoiceModel = internalActorMutation({
  name: "line_ai_settings:beginChoiceModel", args: project,
  handler: async (ctx, { projectId }) => {
    await permitTest(ctx, projectId);
    const row = await readLineAiConnection(ctx, projectId);
    if (!row?.keyCipher || !lineChoiceModel(row.provider)) throw new Error("LINE_AI_NOT_CONFIGURED");
    const { provider, keyCipher, revision } = row;
    return { provider, keyCipher, revision };
  },
});

export const commitChoiceModel = internalActorMutation({
  name: "line_ai_settings:commitChoiceModel", args: { ...project, model: lineChoiceModelName, expectedRevision: v.number() },
  handler: async (ctx, { projectId, model, expectedRevision }) => {
    await permitTest(ctx, projectId);
    const row = await readLineAiConnection(ctx, projectId);
    if (!row || row.revision !== expectedRevision) throw new Error("LINE_AI_CONNECTION_CHANGED");
    await ctx.db.patch(row._id, { choiceModel: model, answersError: undefined, updatedAt: Date.now(), updatedBy: editor(ctx) });
  },
});

/** Owner-only: the other approved model answers only once it has answered one made-up message with this key. */
export const setChoiceModel = lineStaffAction({
  name: "line_ai_settings:setChoiceModel", args: { ...project, model: lineChoiceModelName },
  handler: async (ctx, { projectId, model }): Promise<void> => {
    const { provider, keyCipher, revision } = await ctx.runMutation(internal.line_ai_settings.beginChoiceModel, { projectId });
    // A paused connection keeps its key, and the choice can be made before it is resumed.
    const failed = await tryAnswering(model, await openLineAiKey({ projectId, provider, keyCipher, enabled: true }));
    if (failed) throw new Error(failed);
    await ctx.runMutation(internal.line_ai_settings.commitChoiceModel, { projectId, model, expectedRevision: revision });
  },
});
