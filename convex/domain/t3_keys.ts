import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { activeProjects, publicProject } from "./projects";
import { t3Identity, type T3Admission, type T3Staff } from "../t3_identity";
import { t3Digest, t3EpochTag, t3Hex, t3Runtime, ticketKeyRuntime } from "../t3_config";
import { constantTimeEquals } from "../identity_rules";
import { keyAuditSession, keySelector } from "./key_audit";
import { namedIdentityEpoch, requireNamedEpoch } from "../pilot_access";
import {
  T3_DAY_MS, T3_DOCTOR_AUDIENCE, T3_DOCTOR_SCOPE, T3_KEY_LIMIT, T3_MAX_KEY_DAYS, T3_TICKET_AUDIENCE, t3HostPattern, type TicketKeyPermission,
} from "../../shared/t3-doctor";

type Runtime = NonNullable<ReturnType<typeof t3Runtime>>;
type TicketRuntime = NonNullable<ReturnType<typeof ticketKeyRuntime>>;
type Key = Doc<"t3DoctorKeys">;
export type DoctorKey = Extract<Key, { audience: typeof T3_DOCTOR_AUDIENCE }>;
export type TicketKey = Extract<Key, { audience: typeof T3_TICKET_AUDIENCE }>;

export const isTicketKey = (row: Key): row is TicketKey => row.audience === T3_TICKET_AUDIENCE;

async function availableProject(ctx: QueryCtx, staff: T3Staff, projectId: Id<"projects">) {
  const project = await ctx.db.get(projectId);
  return project && project.archivedAt === undefined && await t3Identity.project(ctx, staff, projectId) ? project : null;
}

export async function t3Projects(ctx: QueryCtx, staff: T3Staff) {
  const projects = await activeProjects(ctx);
  const allowed = await Promise.all(projects.map(project => t3Identity.project(ctx, staff, project._id)));
  return projects.filter((_, index) => allowed[index]).map(publicProject).sort((a, b) => a.name.localeCompare(b.name));
}

/** The secret a key must have been issued under, when its deployment and setup are still current. */
function currentEpoch(row: Key) {
  if (isTicketKey(row)) {
    const runtime = ticketKeyRuntime();
    return runtime && row.deployment === runtime.deployment ? runtime.epoch : null;
  }
  const runtime = t3Runtime();
  return runtime && row.deployment === runtime.release.deployment && row.releaseId === runtime.release.id
    && runtime.release.combinations.some(combo => combo.id === row.combinationId) ? runtime.epoch : null;
}

/** Everything that can end a key, read again on every use. */
async function liveKey(ctx: QueryCtx, row: Key) {
  const epoch = currentEpoch(row);
  if (row.revokedAt !== undefined || row.expiresAt <= Date.now() || !epoch || row.epochTag !== await t3EpochTag(epoch)) return null;
  const staff = await t3Identity.staff(ctx, row.staffId);
  if (!staff || staff.generation !== row.generation) return null;
  if (isTicketKey(row) && !await liveSession(ctx, row)) return null;
  const project = await availableProject(ctx, staff, row.projectId);
  return project ? { staff, project } : null;
}

/** A Ticket key's own session follows the rules of a browser session: not revoked, and issued under the current pilot epoch. */
async function liveSession(ctx: QueryCtx, row: TicketKey) {
  const session = await ctx.db.get(row.sessionId);
  if (!session || session.revokedAt !== undefined || session.staffId !== row.staffId || session.generation !== row.generation) return null;
  try { requireNamedEpoch(session.pilotEpoch, await namedIdentityEpoch(ctx)); } catch { return null; }
  return session;
}

export async function describeKey(ctx: QueryCtx, row: Key) {
  const project = await ctx.db.get(row.projectId);
  const holder = await t3Identity.staff(ctx, row.staffId);
  const state = row.revokedAt !== undefined ? "revoked" : row.expiresAt <= Date.now() ? "expired"
    : await liveKey(ctx, row) ? "available" : "unavailable";
  return {
    keyId: row._id, staffId: row.staffId, machineLabel: row.machineLabel, project: project?.key ?? null,
    /** What a Ticket key may do; null for a T3 Code connection key, which opens no Tickets. */
    permission: isTicketKey(row) ? row.permission : null,
    account: holder?.account ?? null, createdAt: row.createdAt, expiresAt: row.expiresAt, state,
  } as const;
}

function expireAfter(days: number, now: number) {
  if (!Number.isInteger(days) || days < 1 || days > T3_MAX_KEY_DAYS) throw new Error("DOCTOR_INVALID_EXPIRY");
  return now + days * T3_DAY_MS;
}

const invalidLabelCharacter = new RegExp("[\\p{Cc}\\p{Cf}]", "u");

/** The name, Project and expiry rules every key follows. A replacement never outlives the key it replaces. */
async function prepareKey(
  ctx: MutationCtx, staff: T3Staff, input: { projectId: Id<"projects">; machineLabel: string; days?: number }, previous?: Key,
) {
  const machineLabel = input.machineLabel.trim();
  if (machineLabel.length < 1 || machineLabel.length > 64 || invalidLabelCharacter.test(machineLabel)) throw new Error("DOCTOR_INVALID_HOST");
  if (!await availableProject(ctx, staff, input.projectId)) throw new Error("PROJECT_NOT_FOUND");
  const expiresAt = input.days === undefined && previous ? previous.expiresAt : expireAfter(input.days ?? 0, Date.now());
  if (previous && expiresAt > previous.expiresAt) throw new Error("DOCTOR_INVALID_EXPIRY");
  return { projectId: input.projectId, machineLabel, expiresAt };
}

type DoctorInput = Pick<DoctorKey, "projectId" | "hostId" | "machineLabel" | "releaseId" | "combinationId"> & { days?: number };

export async function prepareDoctorKey(ctx: MutationCtx, staff: T3Staff, runtime: Runtime, input: DoctorInput, previous?: DoctorKey) {
  const { hostId, releaseId, combinationId } = input;
  if (!t3HostPattern.test(hostId)) throw new Error("DOCTOR_INVALID_HOST");
  const key = await prepareKey(ctx, staff, input, previous);
  if (releaseId !== runtime.release.id || !runtime.release.combinations.some(combo => combo.id === combinationId)) {
    throw new Error("DOCTOR_RELEASE_UNAVAILABLE");
  }
  return { ...key, hostId, releaseId, combinationId };
}

export async function prepareTicketKey(
  ctx: MutationCtx, staff: T3Staff, input: { projectId: Id<"projects">; machineLabel: string; permission: TicketKeyPermission; days?: number }, previous?: TicketKey,
) {
  return { ...await prepareKey(ctx, staff, input, previous), permission: input.permission };
}

/** Counts the active keys a new one would join, then makes the secret. Only its digest is stored. */
async function newSecret(ctx: MutationCtx, staff: T3Staff, runtime: { epoch: string; deployment: string }, audience: Key["audience"], previous?: Key) {
  const now = Date.now();
  const epochTag = await t3EpochTag(runtime.epoch);
  const rows = await ctx.db.query("t3DoctorKeys").withIndex("by_staff_active", q => q.eq("staffId", staff.id)
    .eq("generation", staff.generation).eq("epochTag", epochTag).eq("revokedAt", undefined).gt("expiresAt", now))
    .take(T3_KEY_LIMIT + 1);
  const others = rows.filter(row => row._id !== previous?._id);
  if (others.length >= T3_KEY_LIMIT) throw new Error("DOCTOR_KEY_LIMIT");
  const selector = t3Hex(crypto.getRandomValues(new Uint8Array(16)));
  const bearer = `ted1_${selector}.${t3Hex(crypto.getRandomValues(new Uint8Array(32)))}`;
  return { others, bearer, fields: {
    selector, digest: await t3Digest(runtime.epoch, audience, runtime.deployment, bearer), epochTag, deployment: runtime.deployment,
    staffId: staff.id, generation: staff.generation, createdAt: now,
  } };
}

export async function issueDoctorKey(
  ctx: MutationCtx, staff: T3Staff, runtime: Runtime, input: Awaited<ReturnType<typeof prepareDoctorKey>>, previous?: DoctorKey,
) {
  const { others, bearer, fields } = await newSecret(ctx, staff, { epoch: runtime.epoch, deployment: runtime.release.deployment }, T3_DOCTOR_AUDIENCE, previous);
  if (others.some(row => !isTicketKey(row) && row.hostId === input.hostId)) throw new Error("DOCTOR_HOST_ALREADY_ENROLLED");
  const keyId = await ctx.db.insert("t3DoctorKeys", { ...input, ...fields, audience: T3_DOCTOR_AUDIENCE });
  if (previous) await revokeKey(ctx, previous, staff, keyId);
  return { ok: true as const, keyId, bearer, expiresAt: input.expiresAt };
}

export async function issueTicketKey(
  ctx: MutationCtx, staff: T3Admission, runtime: TicketRuntime, input: Awaited<ReturnType<typeof prepareTicketKey>>, previous?: TicketKey,
) {
  const { bearer, fields } = await newSecret(ctx, staff, runtime, T3_TICKET_AUDIENCE, previous);
  const sessionId = await keyAuditSession(ctx, staff, fields.selector);
  const keyId = await ctx.db.insert("t3DoctorKeys", { ...input, ...fields, audience: T3_TICKET_AUDIENCE, sessionId });
  if (previous) await revokeKey(ctx, previous, staff, keyId);
  return { ok: true as const, keyId, bearer, expiresAt: input.expiresAt };
}

export async function ownedKey(ctx: QueryCtx, keyId: Id<"t3DoctorKeys">, staff: T3Staff, allowOwnerOverride: boolean) {
  const row = await ctx.db.get(keyId);
  if (!row || (row.staffId !== staff.id && !(allowOwnerOverride && staff.role === "owner"))) {
    throw new Error("DOCTOR_KEY_UNAVAILABLE");
  }
  return row;
}

export async function rotatableKey(ctx: QueryCtx, keyId: Id<"t3DoctorKeys">, staff: T3Staff) {
  const row = await ownedKey(ctx, keyId, staff, false);
  if (!await liveKey(ctx, row)) throw new Error("DOCTOR_KEY_UNAVAILABLE");
  return row;
}

export async function revokeKey(ctx: MutationCtx, row: Key, staff: T3Staff, replacedKeyId?: Id<"t3DoctorKeys">) {
  if (row.revokedAt !== undefined) return;
  const revokedAt = Date.now();
  await ctx.db.patch(row._id, { revokedAt, revokedBy: staff.id, replacedKeyId });
  if (isTicketKey(row)) await ctx.db.patch(row.sessionId, { revokedAt });
}

async function presentedKey(ctx: QueryCtx, selector: string, digest: string) {
  const row = await ctx.db.query("t3DoctorKeys").withIndex("by_selector", q => q.eq("selector", selector)).unique();
  return row && constantTimeEquals(row.digest, digest) ? row : null;
}

/** The staff member and the one Project behind the session of a Ticket key that still works. */
export async function ticketKeyReader(ctx: QueryCtx, session: Doc<"sessionAdmissions">) {
  // A key's session is named after its selector (key_audit.ts).
  const selector = keySelector(session);
  const row = selector ? await ctx.db.query("t3DoctorKeys").withIndex("by_selector", q => q.eq("selector", selector)).unique() : null;
  if (!row || !isTicketKey(row) || row.sessionId !== session._id || !session.staffId || !await liveKey(ctx, row)) return null;
  return { actor: { role: "staff" as const, staffId: session.staffId, staffRole: "staff" as const }, onlyProjectId: row.projectId };
}

/**
 * The staff member behind a Ticket key, checked in the same transaction as the
 * work it allows. Every way to fail reads the same to the caller. A key never
 * carries Owner authority, and reaches only its own Project.
 */
export async function requireTicketKey(ctx: QueryCtx, presented: { selector: string; digest: string }, needs: TicketKeyPermission) {
  const row = await presentedKey(ctx, presented.selector, presented.digest);
  if (!row || !isTicketKey(row)) throw new Error("KEY_REJECTED");
  const session = await liveKey(ctx, row) && await ctx.db.get(row.sessionId);
  if (!session?.staffId) throw new Error("KEY_REJECTED");
  if (needs === "change" && row.permission !== "change") throw new Error("KEY_READ_ONLY");
  return {
    actor: { role: "staff" as const, staffId: session.staffId, staffRole: "staff" as const },
    session, onlyProjectId: row.projectId, permission: row.permission,
  };
}

export async function verifyDoctor(ctx: QueryCtx, selector: string, digest: string) {
  const runtime = t3Runtime();
  const row = runtime && await presentedKey(ctx, selector, digest);
  if (!row || isTicketKey(row)) return null;
  const access = await liveKey(ctx, row);
  if (!access) return null;
  const { staff, project } = access;
  const { id, provider, macOS, architecture, t3, cli, skill } = runtime.release.combinations.find(combo => combo.id === row.combinationId)!;
  return {
    deployment: runtime.release.deployment, releaseId: row.releaseId,
    account: { id: staff.id, name: staff.account },
    projects: [{ key: project.key, name: project.name }],
    scope: T3_DOCTOR_SCOPE, expiresAt: row.expiresAt,
    host: { id: row.hostId, label: row.machineLabel },
    compatibility: { id, provider, macOS, architecture, t3, cli, skill },
  };
}
