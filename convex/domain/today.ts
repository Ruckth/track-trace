/**
 * What needs the team today. Which group a Ticket is in depends on the Ticket and the day alone (`groupOf`),
 * and each group is an index range that holds its Tickets and no others, so what one group reads can never
 * hide a Ticket from another. A number is what was read within a limit; `more` says that there are others.
 */
import { getDocumentSize, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { addDays, bangkokDay, workdaysBefore } from "../../shared/planned-day";
import { todayKeys, type TodayLane } from "../../shared/ticket-queue";
import { TODAY_GROUP_IDS, type TodayGroupId } from "../../shared/ticket-today";
import { queryOperation } from "./operation";
import { requireUsableProject } from "./projects";
import { summaryReader } from "./reads";
import { requireRoutingStaff, routingStaffDirectory, routingStaffReader } from "./routing_identity";
import { ROUTING_LIMITS } from "../../shared/ticket-routing";
import { STAFF_DIRECTORY } from "./staff_list";
import { LOAD_COUNT } from "./staff_load";

type Ticket = Doc<"tickets">;
/** The day, and whether an Owner looks: only an Owner has prices to OK. */
type Clock = { today: number; quietBefore: number; owner: boolean };
/** Somebody's own view: theirs, and what nobody has for the intake team. */
export type Mine = { staffId: string; intake: boolean };

/** How many Tickets of a group are sent. */
export const GROUP_SHOWN = 10;
/** The most read of each group for the team. A group that reaches it reads as one less and "+". */
const TEAM: Record<TodayGroupId, number> = { wrote: 100, due: 100, price: 50, nobody: 100, quiet: 50, check: 50 };
/** And of what nobody has, beside somebody's own. Nobody's Tickets are never quiet: they are in "Nobody has it". */
const UNTAKEN: Partial<Record<TodayGroupId, number>> = { wrote: 30, due: 30, nobody: 60, check: 20 };
/** One person's own open Tickets, and their resolved ones that wait for a check. */
export const OWN_OPEN = 300;
const OWN_CHECK = 30;
/** A check that nobody answered for this long is not today's work any more. */
const CHECK_DAYS = 30;

/** The group a Ticket is in, if any. */
export function groupOf(row: Ticket, { today, quietBefore, owner }: Clock): TodayGroupId | undefined {
  if (row.status === "done") {
    return row.customerCheck === "asked" && row.doneAt !== undefined && row.doneAt >= addDays(today, -CHECK_DAYS) && row.doneAt < quietBefore ? "check" : undefined;
  }
  // Ahead of everything, also of what the customer wrote: everybody waits for this OK. Set only while a written price waits (domain/tickets.ts).
  if (owner && row.okWaits !== undefined) return "price";
  if (row.latestReply?.role === "customer") return "wrote";
  if (row.plannedFor !== undefined && row.plannedFor <= today) return "due";
  if (row.assigneeStaffId === undefined) return "nobody";
  // A day that is still to come says when it is looked at again.
  return row.plannedFor === undefined && todayKeys(row).quietSince < quietBefore ? "quiet" : undefined;
}

/** The order on the screen: the most urgent first, then the longest waiting, unless a group says otherwise. */
const byUrgency = (a: Ticket, b: Ticket) => b.queueKey! - a.queueKey!;
const ORDER: Record<TodayGroupId, (a: Ticket, b: Ticket) => number> = {
  wrote: byUrgency,
  due: (a, b) => b.plannedFor! - a.plannedFor! || byUrgency(a, b),
  // The longest waiting first.
  price: (a, b) => a.okWaits! - b.okWaits!,
  // What has a day of its own comes after what has none.
  nobody: (a, b) => Number(a.plannedFor !== undefined) - Number(b.plannedFor !== undefined) || byUrgency(a, b),
  quiet: (a, b) => todayKeys(a).quietSince - todayKeys(b).quietSince,
  check: (a, b) => a.doneAt! - b.doneAt!,
};

/** Ranges that are each in order, read as one in that order, a row only when it is wanted. */
async function* merged(ranges: AsyncIterable<Ticket>[], order: (a: Ticket, b: Ticket) => number) {
  const readers = ranges.map(range => range[Symbol.asyncIterator]());
  const heads = await Promise.all(readers.map(reader => reader.next()));
  for (;;) {
    let next = -1;
    for (const [index, head] of heads.entries()) if (!head.done && (next < 0 || order(head.value, heads[next].value as Ticket) < 0)) next = index;
    if (next < 0) return;
    yield heads[next].value as Ticket;
    heads[next] = await readers[next].next();
  }
}

/**
 * One transaction reads 16 MiB, and a Ticket with long text is heavy. Each group and one's own Tickets get a
 * share, so that what one reads never hides another. A cut reads as "+".
 */
const GROUP_BYTES = 1.5 * 1024 * 1024;
const OWN_BYTES = 4 * 1024 * 1024;

/** Up to `limit` rows of one source after another, or up to the bytes. `cut`: there may be more. */
async function firstOf(limit: number, maxBytes: number, sources: AsyncIterable<Ticket>[]) {
  const rows: Ticket[] = [];
  let bytes = 0;
  for (const source of sources) {
    for await (const row of source) {
      bytes += getDocumentSize(row);
      if (rows.push(row) >= limit) return { rows, cut: false };
      if (bytes >= maxBytes) return { rows, cut: true };
    }
  }
  return { rows, cut: false };
}

/** Where a group's Tickets are: the team's, or only what nobody has. */
function sources(ctx: QueryCtx, projectId: Id<"projects">, group: TodayGroupId, untaken: boolean, { today, quietBefore, owner }: Clock) {
  const tickets = () => ctx.db.query("tickets");
  const lane = (lane: TodayLane, planned: "due" | "none" | "later") => tickets().withIndex("by_project_today", q => {
    const at = q.eq("projectId", projectId).eq("lifecycle", "active").eq("todayLane", lane);
    return planned === "due" ? at.gt("plannedFor", 0).lte("plannedFor", today) : planned === "later" ? at.gt("plannedFor", today) : at.eq("plannedFor", undefined);
  }).order("desc");
  // For an Owner a waiting price has its own group; for everybody else it is a Ticket like any other.
  const free: TodayLane[] = owner ? ["free"] : ["free", "priceFree"];
  const taken: TodayLane[] = owner ? ["taken"] : ["taken", "price"];
  const lanes = untaken ? free : [...free, ...taken];
  const wroteFree: TodayLane[] = owner ? ["wroteFree"] : ["wroteFree", "priceWroteFree"];
  const wrote: TodayLane[] = untaken ? wroteFree : [...wroteFree, "wrote", ...(owner ? [] : ["priceWrote" as const])];
  switch (group) {
    case "wrote": return [merged(wrote.map(name => tickets().withIndex("by_project_lane_queue", q =>
      q.eq("projectId", projectId).eq("lifecycle", "active").eq("todayLane", name)).order("desc")), ORDER.wrote)];
    case "due": return [merged(lanes.map(name => lane(name, "due")), ORDER.due)];
    // Read in the order they are shown, so that a limit leaves out the newest and never the longest waiting.
    case "price": return [tickets().withIndex("by_project_ok_waits", q => q.eq("projectId", projectId).eq("lifecycle", "active").gt("okWaits", 0))];
    case "nobody": return (["none", "later"] as const).map(planned => merged(free.map(name => lane(name, planned)), ORDER.nobody));
    case "quiet": return untaken ? [] : [merged(taken.map(name => tickets().withIndex("by_project_quiet", q =>
      q.eq("projectId", projectId).eq("lifecycle", "active").eq("todayLane", name).eq("plannedFor", undefined).lt("quietSince", quietBefore))), ORDER.quiet)];
    case "check": {
      const range = [addDays(today, -CHECK_DAYS), quietBefore] as const;
      return [untaken
        ? tickets().withIndex("by_project_assignee_check", q => q.eq("projectId", projectId).eq("lifecycle", "active").eq("assigneeStaffId", undefined).eq("customerCheck", "asked").gte("doneAt", range[0]).lt("doneAt", range[1]))
        : tickets().withIndex("by_project_check", q => q.eq("projectId", projectId).eq("lifecycle", "active").eq("customerCheck", "asked").gte("doneAt", range[0]).lt("doneAt", range[1]))];
    }
  }
}

/** Somebody's own open Tickets and checks, and whether there are more open ones than were read. */
async function own(ctx: QueryCtx, projectId: Id<"projects">, staffId: string, { today, quietBefore }: Clock) {
  const { rows: open, cut } = await firstOf(OWN_OPEN + 1, OWN_BYTES, [ctx.db.query("tickets").withIndex("by_project_assignee_queue", q =>
    q.eq("projectId", projectId).eq("lifecycle", "active").eq("assigneeStaffId", staffId).gt("queueKey", 0)).order("desc")]);
  const check = await ctx.db.query("tickets").withIndex("by_project_assignee_check", q => q.eq("projectId", projectId).eq("lifecycle", "active")
    .eq("assigneeStaffId", staffId).eq("customerCheck", "asked").gte("doneAt", addDays(today, -CHECK_DAYS)).lt("doneAt", quietBefore)).take(OWN_CHECK);
  return { rows: [...open.slice(0, OWN_OPEN), ...check], more: cut || open.length > OWN_OPEN };
}

export type TodayFound = { id: TodayGroupId; rows: Ticket[]; count: number; more: boolean };

/** Reads the groups that have something. `day` is today in Bangkok, chosen by the caller so the answer can be cached. */
export async function todayGroups(ctx: QueryCtx, projectId: Id<"projects">, mine: Mine | null, day: number, owner: boolean): Promise<TodayFound[]> {
  const clock = { today: day, quietBefore: workdaysBefore(day, 3), owner };
  const theirs = mine ? await own(ctx, projectId, mine.staffId, clock) : null;
  const found: TodayFound[] = [];
  for (const id of TODAY_GROUP_IDS) {
    // Every price that waits is an Owner's to answer, whoever has the Ticket, so that group is the same on Me and Team.
    const price = id === "price";
    const rows = price ? [] : theirs?.rows.filter(row => groupOf(row, clock) === id) ?? [];
    let count = rows.length, more = theirs?.more === true && count > 0;
    const limit = price ? (owner ? TEAM.price : undefined) : !mine ? TEAM[id] : mine.intake ? UNTAKEN[id] : undefined;
    if (limit) {
      const { rows: read, cut } = await firstOf(limit, GROUP_BYTES, sources(ctx, projectId, id, mine !== null, clock));
      // The last one read only says that there are more.
      const kept = read.length >= limit ? read.slice(0, limit - 1) : read;
      rows.push(...kept);
      count += kept.length;
      more ||= cut || read.length >= limit;
    }
    rows.sort(ORDER[id]);
    if (count) found.push({ id, rows: rows.slice(0, GROUP_SHOWN), count, more });
  }
  return found;
}

export type PersonLoad = { staffId?: string; name?: string; inactive?: true; open: number; more: boolean; oldest?: number };

/**
 * How many each person has open and since when the oldest, then the same for what nobody has. Somebody who
 * is no longer active and still has open Tickets has a row too, so that somebody takes them over.
 */
export async function teamLoad(ctx: QueryCtx, projectId: Id<"projects">): Promise<PersonLoad[]> {
  const people = await routingStaffDirectory(ctx, STAFF_DIRECTORY);
  const counted = await ctx.db.query("staffLoad").withIndex("by_project_staff", q => q.eq("projectId", projectId)).take(STAFF_DIRECTORY + 1);
  const byStaff = new Map(counted.map(row => [row.staffId, row]));
  const load = (staffId: string | undefined) => {
    const row = byStaff.get(staffId), open = row?.open ?? 0;
    return { open: Math.min(open, LOAD_COUNT - 1), more: open >= LOAD_COUNT, ...(row?.oldest === undefined ? {} : { oldest: row.oldest }) };
  };
  const listed = new Set<string | undefined>([undefined, ...people.map(person => person.staffId)]);
  const reader = routingStaffReader(ctx);
  const gone = await Promise.all(counted.filter(row => !listed.has(row.staffId)).map(async row =>
    ({ staffId: row.staffId, name: (await reader(row.staffId!))?.name, inactive: true as const, ...load(row.staffId) })));
  return [...people.map(({ staffId, name }) => ({ staffId, name, ...load(staffId) })), ...gone, load(undefined)];
}

/** Whether this person takes what nobody has: the intake team does, and everybody while a Project has no such team. */
export async function onIntake(ctx: QueryCtx, projectId: Id<"projects">, staffId: string) {
  const intake = await ctx.db.query("projectIntakeStaff").withIndex("by_project_staff", q => q.eq("projectId", projectId)).take(ROUTING_LIMITS.staff);
  return !intake.length || intake.some(member => member.staffId === staffId);
}

export const today = queryOperation({
  args: {
    projectId: v.id("projects"),
    /** Today in Bangkok (shared/planned-day.ts). */
    day: v.number(),
    /** Everybody's, with how many each person has open. */
    team: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const project = await requireUsableProject(ctx, ctx.actor, args.projectId);
    const me = await requireRoutingStaff(ctx, ctx.session);
    if (args.day !== bangkokDay(args.day)) throw new Error("INVALID_INPUT");
    const mine = args.team ? null : { staffId: me.staffId, intake: await onIntake(ctx, project._id, me.staffId) };
    const groups = await todayGroups(ctx, project._id, mine, args.day, me.role === "owner");
    const toRow = summaryReader(ctx);
    return {
      groups: await Promise.all(groups.map(async ({ rows, ...group }) => ({ ...group, rows: await Promise.all(rows.map(toRow)) }))),
      ...(args.team ? { team: (await teamLoad(ctx, project._id)).map((row): PersonLoad & { me?: true } => ({ ...row, ...(row.staffId === me.staffId ? { me: true as const } : {}) })) } : {}),
    };
  },
});
