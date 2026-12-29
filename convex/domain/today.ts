/**
 * What needs the team today. Each group reads its own Tickets from an index, so the page stays fast however many
 * Tickets there are. A number is what was found within a limit, and `more` says that there may be others.
 */
import { getDocumentSize, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { addDays, bangkokDay, workdaysBefore } from "../../shared/planned-day";
import type { TodayGroupId } from "../../shared/ticket-today";
import { queryOperation } from "./operation";
import { requireUsableProject } from "./projects";
import { summaryReader } from "./reads";
import { requireRoutingStaff, routingStaffDirectory } from "./routing_identity";
import { ROUTING_LIMITS } from "../../shared/ticket-routing";
import { STAFF_DIRECTORY } from "./staff_list";

type Ticket = Doc<"tickets">;
/** Rows and bytes one group looks through: five groups stay well inside what one query may read. */
export const GROUP_ROWS = 400;
const GROUP_BYTES = 1.5 * 1024 * 1024;
/** How many Tickets of a group are sent. Its number counts all that were found. */
export const GROUP_SHOWN = 20;
/** A check that nobody answered for this long is not today's work any more. */
const CHECK_DAYS = 30;
/** The most open Tickets counted for one person, and the bytes for the whole team. */
export const PERSON_COUNT = 200;
const TEAM_BYTES = 4 * 1024 * 1024;
const OPEN = ["new", "acknowledged", "in_progress", "waiting"] as const;

/** Whose Tickets. Null: everybody's. An undefined id stands for nobody. */
type Who = ReadonlySet<string | undefined> | null;
type Clock = { today: number; quietBefore: number };

const open = (row: Ticket) => row.status !== "done";

type Group = {
  id: TodayGroupId;
  fits(row: Ticket, clock: Clock): boolean;
  /** Where its Tickets are, one index range each. A range may hold rows that do not fit. */
  ranges(ctx: QueryCtx, projectId: Id<"projects">, who: Who, clock: Clock): AsyncIterable<Ticket>[];
  /** The order of what was found, when the ranges do not already give it. */
  order?(a: Ticket, b: Ticket): number;
};

const byPerson = (ctx: QueryCtx, projectId: Id<"projects">, who: ReadonlySet<string | undefined>) => [...who].map(id =>
  ctx.db.query("tickets").withIndex("by_project_assignee_queue", q => q.eq("projectId", projectId).eq("lifecycle", "active").eq("assigneeStaffId", id)
    .gt("queueKey", 0)).order("desc"));

/** The order here is the order on the screen, and a Ticket is shown in the first group it fits. A new group goes here. */
const GROUPS: readonly Group[] = [
  {
    id: "wrote",
    fits: row => open(row) && row.latestReply?.role === "customer",
    ranges: (ctx, projectId) => [ctx.db.query("tickets").withIndex("by_project_wrote", q => q.eq("projectId", projectId).eq("lifecycle", "active")
      .eq("latestReply.role", "customer").gt("queueKey", 0)).order("desc")],
  },
  {
    id: "due",
    fits: (row, { today }) => open(row) && row.plannedFor !== undefined && row.plannedFor <= today,
    ranges: (ctx, projectId, _who, { today }) => OPEN.map(status => ctx.db.query("tickets").withIndex("by_project_status_planned", q =>
      q.eq("projectId", projectId).eq("lifecycle", "active").eq("status", status).gt("plannedFor", 0).lte("plannedFor", today))),
    order: (a, b) => a.plannedFor! - b.plannedFor! || b.queueKey! - a.queueKey!,
  },
  {
    id: "nobody",
    fits: row => open(row) && row.assigneeStaffId === undefined,
    // Somebody's own view asks only when it includes what nobody has.
    ranges: (ctx, projectId, who) => who && !who.has(undefined) ? [] : byPerson(ctx, projectId, new Set([undefined])),
  },
  {
    id: "quiet",
    fits: (row, { quietBefore }) => open(row) && row.updatedAt < quietBefore && (row.latestReply?.at ?? 0) < quietBefore,
    // One person's open Tickets are few; everybody's are found by how long ago they changed.
    ranges: (ctx, projectId, who, { quietBefore }) => who ? byPerson(ctx, projectId, who) : OPEN.map(status =>
      ctx.db.query("tickets").withIndex("by_project_status_updated", q => q.eq("projectId", projectId).eq("lifecycle", "active")
        .eq("status", status).lt("updatedAt", quietBefore))),
    order: (a, b) => a.updatedAt - b.updatedAt,
  },
  {
    id: "check",
    fits: (row, { today, quietBefore }) => row.status === "done" && row.customerCheck === "asked"
      && row.doneAt !== undefined && row.doneAt >= addDays(today, -CHECK_DAYS) && row.doneAt < quietBefore,
    ranges: (ctx, projectId, _who, { today, quietBefore }) => [ctx.db.query("tickets").withIndex("by_project_check", q =>
      q.eq("projectId", projectId).eq("lifecycle", "active").eq("customerCheck", "asked").gte("doneAt", addDays(today, -CHECK_DAYS)).lt("doneAt", quietBefore))],
  },
];

export type TodayFound = { id: TodayGroupId; rows: Ticket[]; count: number; more: boolean };

/** Reads the groups that have something. `day` is today in Bangkok, chosen by the caller so the answer can be cached. */
export async function todayGroups(ctx: QueryCtx, projectId: Id<"projects">, who: Who, day: number): Promise<TodayFound[]> {
  const clock = { today: day, quietBefore: workdaysBefore(day, 3) };
  const found: TodayFound[] = [];
  for (const [index, group] of GROUPS.entries()) {
    const earlier = GROUPS.slice(0, index);
    const rows: Ticket[] = [];
    const ranges = group.ranges(ctx, projectId, who, clock);
    let more = false;
    for (const range of ranges) {
      let read = 0, bytes = 0;
      for await (const row of range) {
        if (group.fits(row, clock) && (!who || who.has(row.assigneeStaffId)) && !earlier.some(other => other.fits(row, clock))) rows.push(row);
        bytes += getDocumentSize(row);
        if (++read >= GROUP_ROWS / ranges.length || bytes >= GROUP_BYTES / ranges.length) {
          more = true;
          break;
        }
      }
    }
    if (group.order) rows.sort(group.order);
    else if (ranges.length > 1) rows.sort((a, b) => b.queueKey! - a.queueKey!);
    if (rows.length || more) found.push({ id: group.id, rows: rows.slice(0, GROUP_SHOWN), count: rows.length, more });
  }
  return found;
}

export type PersonLoad = { staffId?: string; name?: string; open: number; more: boolean; oldest?: number };

/** How many each person has open and since when the oldest, then the same for what nobody has. */
export async function teamLoad(ctx: QueryCtx, projectId: Id<"projects">): Promise<PersonLoad[]> {
  const people = await routingStaffDirectory(ctx, STAFF_DIRECTORY);
  let bytes = 0;
  const load = async (staffId: string | undefined) => {
    let open = 0, more = false, oldest: number | undefined;
    for (const status of OPEN) {
      // Numbers rise with age, so the first of each status is the oldest one there.
      const range = ctx.db.query("tickets").withIndex("by_project_assignee_lane", q =>
        q.eq("projectId", projectId).eq("lifecycle", "active").eq("assigneeStaffId", staffId).eq("status", status));
      let first = true;
      for await (const row of range) {
        if (first) oldest = Math.min(oldest ?? row.createdAt, row.createdAt);
        first = false;
        bytes += getDocumentSize(row);
        open++;
        // Past the limit, each status is still asked for its oldest.
        if (open >= PERSON_COUNT || bytes >= TEAM_BYTES) { more = true; break; }
      }
    }
    return { open: Math.min(open, PERSON_COUNT), more, ...(oldest === undefined ? {} : { oldest }) };
  };
  const rows: PersonLoad[] = [];
  for (const { staffId, name } of people) rows.push({ staffId, name, ...await load(staffId) });
  rows.push(await load(undefined));
  return rows;
}

/** Whether this person is on the intake team, who also take what nobody has. */
export async function onIntake(ctx: QueryCtx, projectId: Id<"projects">, staffId: string) {
  const intake = await ctx.db.query("projectIntakeStaff").withIndex("by_project_staff", q => q.eq("projectId", projectId)).take(ROUTING_LIMITS.staff);
  return intake.some(member => member.staffId === staffId);
}

export const today = queryOperation({
  args: {
    projectId: v.id("projects"),
    /** Today in Bangkok (shared/planned-day.ts). */
    day: v.number(),
    /** "me", "team", "none" for what nobody has, or a member of staff. */
    person: v.string(),
  },
  handler: async (ctx, args) => {
    const project = await requireUsableProject(ctx, ctx.actor, args.projectId);
    const me = await requireRoutingStaff(ctx, ctx.session);
    if (args.day !== bangkokDay(args.day)) throw new Error("INVALID_INPUT");
    const who: Who = args.person === "team" ? null : args.person === "none" ? new Set([undefined])
      : args.person !== "me" ? new Set([args.person])
      : new Set(await onIntake(ctx, project._id, me.staffId) ? [me.staffId, undefined] : [me.staffId]);
    const groups = await todayGroups(ctx, project._id, who, args.day);
    const toRow = summaryReader(ctx);
    return {
      groups: await Promise.all(groups.map(async ({ rows, ...group }) => ({ ...group, rows: await Promise.all(rows.map(toRow)) }))),
      // The team's numbers come with every view but your own, so a tap on a person keeps the list of people.
      ...(args.person === "me" ? {} : { team: await teamLoad(ctx, project._id) }),
    };
  },
});

