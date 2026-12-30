import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { canUseProject, type LiveActor } from "../authz";
import { hasLegacyAccess, projectInDeployment, requirePilotAdmission } from "../pilot_access";
import { normalizeProjectKey } from "../../shared/ticket-numbers";

type Ctx = QueryCtx | MutationCtx;

export function publicProject(project: Doc<"projects">) {
  return { _id: project._id, name: project.name, key: project.key };
}

/** The row that puts this customer in this Project, or null. */
export function membershipOf(ctx: Pick<Ctx, "db">, projectId: Id<"projects">, customerId: Id<"customers">) {
  return ctx.db
    .query("projectMembers")
    .withIndex("by_project", (q) => q.eq("projectId", projectId).eq("customerId", customerId))
    .unique();
}

export async function isMember(ctx: Pick<Ctx, "db">, projectId: Id<"projects">, actor: Pick<LiveActor, "role" | "customerId">) {
  const { customerId } = actor;
  if (!customerId) return false;
  return await membershipOf(ctx, projectId, customerId) !== null;
}

/**
 * Denied and missing Projects are indistinguishable.
 * Optional reactive reads can clear their data after access is withdrawn.
 */
export async function findUsableProject(ctx: Ctx, actor: LiveActor, projectId: Id<"projects">) {
  const project = await ctx.db.get(projectId);
  return project && await projectInDeployment(ctx, projectId) && canUseProject(actor, project, await isMember(ctx, project._id, actor)) ? project : null;
}

export async function requireUsableProject(ctx: Ctx, actor: LiveActor, projectId: Id<"projects">) {
  const project = await findUsableProject(ctx, actor, projectId);
  if (!project) throw new Error("PROJECT_NOT_FOUND");
  return project;
}

export async function projectByKey(ctx: Ctx, key: string) {
  return await ctx.db
    .query("projects")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();
}

export async function activeProjects(ctx: Ctx) {
  if (await hasLegacyAccess(ctx)) {
    const projects = await ctx.db.query("projects").collect();
    return projects.filter(project => project.archivedAt === undefined);
  }
  const { projectIds } = await requirePilotAdmission(ctx);
  const projects = await Promise.all(projectIds.map(id => ctx.db.get(id)));
  return projects.filter((project): project is Doc<"projects"> => !!project && project.archivedAt === undefined);
}

/**
 * Resolve an active Project identity. Callers must check actor access before
 * comparing a request receipt.
 */
export async function resolveStaffProject(ctx: Ctx, key: string | undefined) {
  if (key !== undefined) {
    const project = await projectByKey(ctx, normalizeProjectKey(key));
    if (!project || project.archivedAt !== undefined || !await projectInDeployment(ctx, project._id)) throw new Error("PROJECT_NOT_FOUND");
    return project;
  }
  const projects = await activeProjects(ctx);
  if (projects.length !== 1) throw new Error(projects.length === 0 ? "PROJECT_NOT_FOUND" : "PROJECT_REQUIRED");
  return projects[0];
}

