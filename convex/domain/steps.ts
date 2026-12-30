/**
 * Steps of a big Ticket: planning, approval, agent updates, staff decisions and
 * Undo. Staff only; no customer operation reads these rows. A step change never
 * moves the Ticket version, so it cannot make an open Ticket edit stale.
 */
import { v } from "convex/values";
import { startNeeds } from "../../shared/request";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { actorFields, type LiveActor } from "../authz";
import { hashTicketRequest, normalizeRequestId } from "../ticket_requests";
import { stepKind, stepLink, stepState } from "../steps_schema";
import { validateStepCode } from "../../shared/step-code";
import { isPageHtml, isPageSpot } from "../../shared/ticket-pages";
import { formatTicketNumber, parseTicketReference } from "../../shared/ticket-numbers";
import { agentMayChange, countSteps, NO_STEPS, resolveStepTarget, STARTER_KINDS, STEP_LIMITS, stepError, stepKey, stepName,
  stepTotal, stepWords, uniqueStepKey, validateKinds, validatePlan, type StepState } from "../../shared/ticket-steps";
import { askForStep, endStepAsk, resumeStepAsk, stepAskState, type StaffWrite } from "./asks";
import { mutationOperation, queryOperation } from "./operation";
import { readableTicket, requireWritableTicket } from "./operations";
import { retireUnlinkedPages } from "./pages";
import { applyTicketChange } from "./tickets";

type Ctx = QueryCtx | MutationCtx;
type Plan = Doc<"ticketStepPlans">;
type Part = Doc<"ticketParts">;
type Step = Part["steps"][number];
type Event = Omit<Doc<"ticketStepEvents">, "_id" | "_creationTime" | "ticketId" | "actorStaffId" | "createdAt">;
type AnyActor = LiveActor;

const HISTORY = 20;

const planOf = (ctx: Ctx, ticketId: Id<"tickets">) =>
  ctx.db.query("ticketStepPlans").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).unique();
const partsOf = (ctx: Ctx, ticketId: Id<"tickets">) =>
  ctx.db.query("ticketParts").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).take(STEP_LIMITS.parts);

async function ticketByReference(ctx: Ctx, reference: string) {
  const ref = parseTicketReference(reference);
  const doc = ref && await ctx.db.query("tickets")
    .withIndex("by_project_ticket", q => q.eq("projectKey", ref.projectKey).eq("ticketNumber", ref.ticketNumber)).unique();
  if (!doc) throw new Error("TICKET_UNAVAILABLE");
  return doc._id;
}

/** Steps of a Resolved Ticket stay readable; reopening makes them editable again. */
async function changeableTicket(ctx: MutationCtx, actor: AnyActor, id: Id<"tickets">) {
  const ticket = await requireWritableTicket(ctx, actor, id);
  if (ticket.status === "done") throw new Error("TICKET_RESOLVED");
  return ticket;
}

async function requirePlan(ctx: MutationCtx, ticketId: Id<"tickets">) {
  const plan = await planOf(ctx, ticketId);
  if (!plan) throw new Error("STEP_PLAN_MISSING");
  return plan;
}

function requireApproved(plan: Plan) {
  if (plan.approvedAt === undefined) throw new Error("STEP_PLAN_NOT_APPROVED");
}

async function record(ctx: MutationCtx, ticketId: Id<"tickets">, actor: AnyActor, event: Event) {
  const { actorStaffId } = actorFields(actor) as { actorStaffId?: Id<"staff"> };
  return await ctx.db.insert("ticketStepEvents", { ticketId, ...event, ...(actorStaffId === undefined ? {} : { actorStaffId }), createdAt: Date.now() });
}

/** Repeating a request returns the first result; other content under the same id is refused. */
async function replayed(ctx: MutationCtx, ticketId: Id<"tickets">, requestId: string | undefined, input: unknown) {
  if (requestId === undefined) return { request: {}, done: false };
  const id = normalizeRequestId(requestId);
  const { inputDigest } = await hashTicketRequest(JSON.stringify(input));
  const before = await ctx.db.query("ticketStepEvents").withIndex("by_ticket_request", q => q.eq("ticketId", ticketId).eq("requestId", id)).first();
  if (before && before.inputDigest !== inputDigest) throw new Error("REQUEST_ID_CONFLICT");
  return { request: { requestId: id, inputDigest }, done: Boolean(before), changed: before?.changes.length ?? 0 };
}

/** Revisions start at the clock, so a part removed and added again never repeats one an old Undo remembers. */
const fresh = (key: string, state: StepState, now: number): Step => ({ key, state, revision: now, updatedAt: now });

const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function labelOf(plan: Pick<Plan, "kinds">, part: Pick<Part, "name" | "kind">, step?: string) {
  const name = plan.kinds.find(item => item.key === part.kind)?.steps.find(item => item.key === step)?.name;
  return name ? `${part.name}, ${name}` : part.name;
}

const asksOf = (steps: Step[]) => steps.flatMap(step => step.askId ?? []);

/** Writes changed parts and moves the plan's totals by exactly the difference. A question a step let go of ends too. */
async function saveSteps(ctx: StaffWrite, plan: Plan, changed: Array<{ part: Part; steps: Step[] }>, now: number) {
  let { counts } = plan;
  const before = changed.flatMap(({ part }) => asksOf(part.steps));
  const after = changed.flatMap(({ steps }) => asksOf(steps));
  for (const { part, steps } of changed) {
    counts = countSteps(steps, countSteps(part.steps, counts, -1));
    await ctx.db.patch(part._id, { steps });
  }
  const asks = [...(plan.asks ?? []).filter(id => !before.includes(id)), ...after];
  await ctx.db.patch(plan._id, { counts, asks: asks.length ? asks : undefined, updatedAt: now });
  for (const id of before) if (!after.includes(id)) await endStepAsk(ctx, plan.ticketId, id);
  for (const id of after) if (!before.includes(id)) await resumeStepAsk(ctx, plan.ticketId, id);
}

/** The next value of a step. Words, and a question passed on, never outlive the state they explain; links stay. */
function moved(step: Step, state: StepState, now: number, words: Partial<Step> = {}): Step {
  return { key: step.key, state, revision: step.revision + 1, updatedAt: now, ...(step.links ? { links: step.links } : {}), ...words };
}

const withStep = (steps: Step[], index: number, next: Step) => steps.map((step, at) => at === index ? next : step);

async function readSteps(ctx: Ctx, ticketId: Id<"tickets">) {
  const plan = await planOf(ctx, ticketId);
  if (!plan) return null;
  const parts = await partsOf(ctx, ticketId);
  return {
    revision: plan.revision, approvedAt: plan.approvedAt ?? null, kinds: plan.kinds, counts: plan.counts, total: stepTotal(plan.counts),
    parts: await Promise.all(parts.map(async ({ key, name, kind, steps }) => ({ key, name, kind, steps: await Promise.all(steps.map(async ({ askId, ...step }) => {
      const ask = askId && await stepAskState(ctx, askId);
      return { ...step, ...(ask ? { ask } : {}) };
    })) }))),
  };
}

/** The agent learns that the customer was asked. The step gets an answer once staff give or use one. */
const forAgent = (plan: NonNullable<Awaited<ReturnType<typeof readSteps>>>) => ({ ...plan, parts: plan.parts.map(part => ({ ...part, steps: part.steps.map(({ ask, ...step }) =>
  ({ ...step, ...(ask?.state === "open" ? { withCustomer: true as const } : {}) })) })) });

export const forTicket = queryOperation({
  args: { id: v.id("tickets") },
  handler: async (ctx, args) => await readableTicket(ctx, ctx.actor, args.id) ? await readSteps(ctx, args.id) : null,
});

export const history = queryOperation({
  args: { id: v.id("tickets") },
  handler: async (ctx, args) => {
    if (!await readableTicket(ctx, ctx.actor, args.id)) return [];
    const events = await ctx.db.query("ticketStepEvents").withIndex("by_ticket", q => q.eq("ticketId", args.id)).order("desc").take(HISTORY);
    const ids = [...new Set(events.flatMap(event => event.actorStaffId ?? []))];
    const names = new Map(await Promise.all(ids.map(async id => [id, (await ctx.db.get(id))?.name ?? null] as const)));
    return events.map(event => ({
      _id: event._id, action: event.action, agent: event.agent, by: (event.actorStaffId && names.get(event.actorStaffId)) ?? null,
      changed: event.changes.length, to: event.changes[0]?.to ?? null, removed: event.undo !== undefined && "removed" in event.undo, label: event.label ?? null, text: event.text ?? null, createdAt: event.createdAt,
    }));
  },
});

const linksOf = (ctx: Ctx, ticketId: Id<"tickets">, part: string, step: string) =>
  ctx.db.query("ticketStepLinks").withIndex("by_ticket", q => q.eq("ticketId", ticketId).eq("part", part).eq("step", step)).take(STEP_LIMITS.links);

type Link = Doc<"ticketStepLinks">["link"];

/** Code is checked for secrets; a page must be a staff-only page of this Ticket. */
async function checkedLink(ctx: MutationCtx, ticketId: Id<"tickets">, link: Link): Promise<Link> {
  if (link.kind === "code") return validateStepCode(link);
  const page = await ctx.db.get(link.pageId);
  if (page?.ticketId !== ticketId || page.audience !== "staff" || page.state !== "published"
    || !isPageHtml(link.path) || !page.files.some(file => file.path === link.path)) throw stepError("STEP_PAGE_INVALID", `"${link.path}" is not a page sent with this step.`);
  if (link.spot !== undefined && !isPageSpot(link.spot)) throw stepError("STEP_PAGE_INVALID", `"#${link.spot}" is not a place in a page.`);
  return link;
}

/** What to look at for one step, read only when somebody opens it. */
export const links = queryOperation({
  args: { id: v.id("tickets"), part: v.string(), step: v.string() },
  handler: async (ctx, args) => {
    if (!await readableTicket(ctx, ctx.actor, args.id)) return [];
    return (await linksOf(ctx, args.id, args.part, args.step)).sort((a, b) => a.order - b.order).map(row => ({ _id: row._id, ...row.link }));
  },
});

/** One read by Ticket reference, for the CLI. */
export const read = queryOperation({
  args: { ticket: v.string() },
  handler: async (ctx, args) => {
    const id = await ticketByReference(ctx, args.ticket);
    const ticket = await readableTicket(ctx, ctx.actor, id);
    if (!ticket) throw new Error("TICKET_UNAVAILABLE");
    const plan = await readSteps(ctx, id);
    return { ticket: formatTicketNumber(ticket.ticketNumber, ticket.projectKey), title: ticket.title, status: ticket.status, plan: plan && forAgent(plan) };
  },
});

const planParts = v.array(v.object({ key: v.string(), name: v.string(), kind: v.string(), skip: v.array(v.string()) }));

/**
 * Saves the agent's plan. Until staff approve it, a new plan replaces the last
 * one. After that it can only add parts; existing work is never touched.
 */
export const savePlan = mutationOperation({
  args: { ticket: v.string(), kinds: v.array(stepKind), parts: planParts, requestId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const ticket = await changeableTicket(ctx, ctx.actor, await ticketByReference(ctx, args.ticket));
    const input = validatePlan(args);
    const { request, done, changed = 0 } = await replayed(ctx, ticket._id, args.requestId, ["plan", input]);
    if (done) return { added: changed, replayed: true };
    const now = Date.now();
    const plan = await planOf(ctx, ticket._id);
    const existing = plan ? await partsOf(ctx, ticket._id) : [];
    const approved = plan?.approvedAt !== undefined;
    if (!approved) for (const part of existing) await ctx.db.delete(part._id);
    const kept = approved ? existing : [];
    const kinds = approved ? [...plan.kinds] : input.kinds;
    if (approved) {
      for (const item of input.kinds) {
        const current = kinds.find(known => known.key === item.key);
        if (!current) {
          if (existing.some(part => part.key === item.key)) throw stepError("STEP_PLAN_INVALID", `"${item.key}" is already the name of a part.`);
          kinds.push(item);
        }
        else if (current.steps.map(step => step.key).join() !== item.steps.map(step => step.key).join()) {
          throw stepError("STEP_KIND_FIXED", `"${current.name}" already has the steps ${current.steps.map(step => step.name).join(", ")}. Add a new kind instead.`);
        }
      }
      validateKinds(kinds);
    }
    const known = new Set(kept.map(part => part.name.toLowerCase()));
    const wanted = input.parts.filter(part => !known.has(part.name.toLowerCase()));
    const isRemoved = (part: { name: string }) => approved && Boolean(plan.removed?.some(name => sameName(name, part.name)));
    const added = wanted.filter(part => !isRemoved(part));
    if (kept.length + added.length > STEP_LIMITS.parts) throw stepError("STEP_PLAN_INVALID", `A plan has at most ${STEP_LIMITS.parts} parts.`);
    const taken = [...kinds.map(item => item.key), ...kept.map(part => part.key)];
    let order = kept.reduce((last, part) => Math.max(last, part.order + 1), 0);
    let counts = approved ? plan.counts : NO_STEPS;
    for (const part of added) {
      const key = uniqueStepKey(stepKey(part.name), taken);
      taken.push(key);
      const steps = kinds.find(item => item.key === part.kind)!.steps.map(step => fresh(step.key, part.skip.includes(step.key) ? "skip" : "todo", now));
      counts = countSteps(steps, counts);
      await ctx.db.insert("ticketParts", { ticketId: ticket._id, key, name: part.name, kind: part.kind, order: order++, steps });
    }
    if (plan) await ctx.db.patch(plan._id, { kinds, counts, revision: plan.revision + Number(!approved || added.length > 0), updatedAt: now });
    else await ctx.db.insert("ticketStepPlans", { ticketId: ticket._id, kinds, revision: 1, counts, createdAt: now, updatedAt: now });
    if (!ticket.hasSteps) await ctx.db.patch(ticket._id, { hasSteps: true });
    await record(ctx, ticket._id, ctx.actor, {
      action: "planned", agent: true, changes: added.map(part => ({ part: part.name })), ...request,
      ...(added.length === 1 ? { label: added[0].name } : {}),
    });
    const left = wanted.filter(isRemoved).map(part => part.name);
    return { added: added.length, replayed: false, ...(left.length ? { removedByStaff: left } : {}) };
  },
});

/** Everything the agent sends in one call is saved, or nothing is. */
export const update = mutationOperation({
  args: {
    ticket: v.string(),
    updates: v.array(v.object({ target: v.string(), state: stepState })),
    say: v.optional(v.string()), question: v.optional(v.string()), choices: v.optional(v.array(v.string())),
    links: v.optional(v.array(stepLink)),
    requestId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const ticket = await changeableTicket(ctx, ctx.actor, await ticketByReference(ctx, args.ticket));
    const { ticket: _reference, requestId, ...input } = args;
    const { request, done, changed: before = 0 } = await replayed(ctx, ticket._id, requestId, ["update", input]);
    if (done) return { changed: before, replayed: true };
    if (!args.updates.length || args.updates.length > STEP_LIMITS.updates) throw stepError("STEP_UPDATE_INVALID", "Name at least one step, for example screens.design=done.");
    const plan = await requirePlan(ctx, ticket._id);
    requireApproved(plan);
    const parts = await partsOf(ctx, ticket._id);
    const say = stepWords(args.say, STEP_LIMITS.say, "--say");
    const question = stepWords(args.question, STEP_LIMITS.question, "--ask");
    const choices = args.choices?.flatMap(choice => stepWords(choice, STEP_LIMITS.choice, "A choice") ?? []);
    if (choices && (choices.length < 2 || choices.length > STEP_LIMITS.choices || new Set(choices).size !== choices.length)) {
      throw stepError("STEP_UPDATE_INVALID", `--choices needs 2 to ${STEP_LIMITS.choices} different answers.`);
    }
    const targets = args.updates.map(item => ({ ...item, ...resolveStepTarget({ kinds: plan.kinds, parts }, item.target) }));
    if (args.links && (!args.links.length || args.links.length > STEP_LIMITS.links)) throw stepError("STEP_UPDATE_INVALID", `Link at most ${STEP_LIMITS.links} things to one step.`);
    const linked: Link[] | undefined = args.links && [];
    for (const link of args.links ?? []) linked!.push(await checkedLink(ctx, ticket._id, link));
    if ((say || question || choices || linked) && (targets.length !== 1 || !targets[0].single)) {
      throw stepError("STEP_UPDATE_INVALID", "--say, --ask, --choices, --page and --code describe one step, for example receipt.test=check.");
    }
    const single = targets.filter(item => item.single).map(item => item.target);
    // Two changes of one step in a call would jump over the staff check between them.
    if (new Set(single).size !== single.length) throw stepError("STEP_UPDATE_INVALID", "Name each step once in a call.");
    if (question && targets[0].state !== "stuck") throw stepError("STEP_UPDATE_INVALID", "--ask goes with stuck, for example totals.build=stuck.");
    if (choices && !question) throw stepError("STEP_UPDATE_INVALID", "--choices needs --ask.");
    const asked = (at: { part: string; step: string }) => parts.find(part => part.key === at.part)?.steps.find(step => step.key === at.step)?.question;
    if (!question && targets.some(item => item.state === "stuck" && !((linked || say) && asked(item.steps[0])))) throw stepError("STEP_QUESTION_REQUIRED", 'A stuck step needs a question: --ask "What should happen?"');
    const now = Date.now();
    const steps = new Map(parts.map(part => [part.key, [...part.steps]]));
    const changes: Event["changes"] = [];
    for (const { state, single, steps: named } of targets) {
      for (const at of named) {
        const row = steps.get(at.part)!;
        const index = row.findIndex(step => step.key === at.step);
        const current = row[index];
        const again = single && current.state === state && (say !== undefined || question !== undefined || linked !== undefined);
        if (!again && !agentMayChange(current.state, state, single)) continue;
        row[index] = moved(current, state, now, {
          // Adding a page or better words to a waiting step keeps the rest of what it says.
          ...(again && current.say !== undefined ? { say: current.say } : {}),
          ...(again && current.question !== undefined && question === undefined ? { question: current.question, ...(current.choices ? { choices: current.choices } : {}) } : {}),
          // The same question again, or better words around it, leaves it with the customer.
          ...(again && current.askId && (question === undefined || (question === current.question && String(choices) === String(current.choices))) ? { askId: current.askId } : {}),
          ...(say === undefined ? {} : { say }), ...(question === undefined ? {} : { question }), ...(choices === undefined ? {} : { choices }),
          // Staff see their own words beside the fix; the agent keeps the answer while it works.
          ...(state !== "done" && current.note !== undefined ? { note: current.note } : {}),
          ...(state !== "done" && current.answer !== undefined ? { answer: current.answer, ...(current.answerFrom ? { answerFrom: current.answerFrom } : {}) } : {}),
          ...(linked ? { links: linked.length } : {}),
        });
        if (linked) {
          const before = await linksOf(ctx, ticket._id, at.part, at.step);
          for (const old of before) await ctx.db.delete(old._id);
          for (const [order, link] of linked.entries()) {
            await ctx.db.insert("ticketStepLinks", { ticketId: ticket._id, ...at, order, link, ...(link.kind === "page" ? { pageId: link.pageId } : {}), createdAt: now });
          }
          const replaced = [...new Set(before.flatMap(old => old.pageId ?? []))];
          await retireUnlinkedPages(ctx, await Promise.all(replaced.map(pageId => ctx.db.get(pageId))));
        }
        changes.push({ part: at.part, step: at.step, from: current.state, to: state });
      }
    }
    const touched = parts.filter(part => changes.some(change => change.part === part.key));
    await saveSteps(ctx, plan, touched.map(part => ({ part, steps: steps.get(part.key)! })), now);
    const only = changes.length === 1 ? touched[0] : undefined;
    await record(ctx, ticket._id, ctx.actor, { action: "updated", agent: true, changes, ...request, ...(only ? { label: labelOf(plan, only, changes[0].step) } : {}) });
    return { changed: changes.length, replayed: false };
  },
});

/** Staff approve exactly the plan they saw. Work starts, so the Ticket does too. */
export const approve = mutationOperation({
  args: { id: v.id("tickets"), revision: v.number() },
  handler: async (ctx, args) => {
    const ticket = await changeableTicket(ctx, ctx.actor, args.id);
    const plan = await requirePlan(ctx, ticket._id);
    if (plan.approvedAt !== undefined) return { approved: false };
    if (plan.revision !== args.revision) throw new Error("STEP_PLAN_CHANGED");
    if (!stepTotal(plan.counts)) throw new Error("STEP_PLAN_EMPTY");
    const now = Date.now();
    const author = actorFields(ctx.actor) as { actorRole: "staff"; actorStaffId?: Id<"staff"> };
    await ctx.db.patch(plan._id, { approvedAt: now, approvedByStaffId: author.actorStaffId, revision: plan.revision + 1, updatedAt: now });
    await record(ctx, ticket._id, ctx.actor, { action: "approved", agent: false, changes: [] });
    // A Request that is not agreed keeps its status: the plan is approved, the work has not started.
    if ((ticket.status === "new" || ticket.status === "acknowledged") && !startNeeds(ticket)) {
      await applyTicketChange(ctx, { doc: ticket, expectedVersion: ticket.version, changes: { status: "in_progress" },
        action: "status_changed", author: { sessionId: ctx.session._id, ...author }, now });
    }
    return { approved: true };
  },
});

const editValidator = v.union(
  v.object({ kind: v.literal("skip"), part: v.string(), step: v.string(), skip: v.boolean() }),
  v.object({ kind: v.literal("add"), name: v.string(), of: v.string() }),
  v.object({ kind: v.literal("remove"), part: v.string() }),
);

/** Staff shape the plan by hand, before or after approval. The first part creates the plan. */
export const edit = mutationOperation({
  args: { id: v.id("tickets"), edit: editValidator },
  handler: async (ctx, args) => {
    const ticket = await changeableTicket(ctx, ctx.actor, args.id);
    const now = Date.now();
    let plan = await planOf(ctx, ticket._id);
    const change = args.edit;
    if (!plan) {
      if (change.kind !== "add") throw new Error("STEP_PLAN_MISSING");
      plan = (await ctx.db.get(await ctx.db.insert("ticketStepPlans", {
        ticketId: ticket._id, kinds: STARTER_KINDS.map(item => ({ ...item, steps: [...item.steps] })), revision: 0, counts: NO_STEPS, createdAt: now, updatedAt: now,
      })))!;
      await ctx.db.patch(ticket._id, { hasSteps: true });
    }
    const parts = await partsOf(ctx, ticket._id);
    const event: Event = { action: "edited", agent: false, changes: [] };
    let counts = plan.counts;
    let ended: Id<"customerAsks">[] = [];
    let { kinds, removed: removedNames = [] } = plan;
    if (change.kind === "add") {
      const name = stepName(change.name);
      if (parts.some(part => part.name.toLowerCase() === name.toLowerCase())) throw new Error("STEP_PART_EXISTS");
      if (parts.length >= STEP_LIMITS.parts) throw new Error("STEP_PART_LIMIT");
      let of = kinds.find(item => item.key === change.of);
      if (!of) {
        const starter = STARTER_KINDS.find(item => item.key === change.of);
        if (!starter || kinds.length >= STEP_LIMITS.kinds || parts.some(part => part.key === starter.key)) throw new Error("STEP_KIND_UNKNOWN");
        of = { ...starter, steps: [...starter.steps] };
        kinds = [...kinds, of];
      }
      const key = uniqueStepKey(stepKey(name), [...kinds.map(item => item.key), ...parts.map(part => part.key)]);
      const steps = of.steps.map(step => fresh(step.key, "todo", now));
      counts = countSteps(steps, counts);
      await ctx.db.insert("ticketParts", { ticketId: ticket._id, key, name, kind: of.key, order: parts.reduce((last, part) => Math.max(last, part.order + 1), 0), steps });
      removedNames = removedNames.filter(item => !sameName(item, name));
      event.changes.push({ part: key });
      event.label = name;
    } else {
      const part = parts.find(item => item.key === change.part);
      if (!part) throw new Error("STEP_PART_MISSING");
      if (change.kind === "remove") {
        const { _id, _creationTime, ticketId: _ticket, ...removed } = part;
        ended = asksOf(part.steps);
        counts = countSteps(part.steps, counts, -1);
        await ctx.db.delete(_id);
        if (plan.approvedAt !== undefined) removedNames = [...removedNames, part.name].slice(-STEP_LIMITS.parts);
        Object.assign(event, { changes: [{ part: part.key }], label: part.name, undo: { removed } });
      } else {
        const index = part.steps.findIndex(step => step.key === change.step);
        const current = part.steps[index];
        if (!current) throw new Error("STEP_PART_MISSING");
        const to = change.skip ? "skip" : "todo";
        if (current.state === to) return { eventId: null };
        // Work that started is never hidden by a tap on the plan.
        if (current.state !== "todo" && current.state !== "skip") throw new Error("STEP_CHANGED");
        const steps = withStep(part.steps, index, moved(current, to, now));
        counts = countSteps(steps, countSteps(part.steps, counts, -1));
        await ctx.db.patch(part._id, { steps });
        Object.assign(event, { changes: [{ part: part.key, step: current.key, from: current.state, to }], label: labelOf(plan, part, current.key) });
      }
    }
    const asks = plan.asks?.filter(id => !ended.includes(id));
    await ctx.db.patch(plan._id, { kinds, counts, asks: asks?.length ? asks : undefined, removed: removedNames.length ? removedNames : undefined, revision: plan.revision + 1, updatedAt: now });
    for (const id of ended) await endStepAsk(ctx, ticket._id, id);
    return { eventId: await record(ctx, ticket._id, ctx.actor, event) };
  },
});

const decisionValidator = v.union(
  v.object({ kind: v.literal("ok") }),
  v.object({ kind: v.literal("back"), note: v.string() }),
  v.object({ kind: v.literal("answer"), answer: v.string() }),
  // Pass the question on to the customer, and use what they said. `at` is the answer staff saw.
  v.object({ kind: v.literal("ask") }),
  v.object({ kind: v.literal("customer"), at: v.number() }),
  v.object({ kind: v.literal("set"), state: stepState }),
);

/** One staff decision on the step they were looking at. */
export const decide = mutationOperation({
  args: { id: v.id("tickets"), part: v.string(), step: v.string(), revision: v.number(), decision: decisionValidator },
  handler: async (ctx, args) => {
    const ticket = await changeableTicket(ctx, ctx.actor, args.id);
    const plan = await requirePlan(ctx, ticket._id);
    requireApproved(plan);
    const part = await ctx.db.query("ticketParts").withIndex("by_ticket_key", q => q.eq("ticketId", ticket._id).eq("key", args.part)).unique();
    const index = part?.steps.findIndex(step => step.key === args.step) ?? -1;
    if (!part || index < 0) throw new Error("STEP_PART_MISSING");
    const current = part.steps[index];
    if (current.revision !== args.revision) throw new Error("STEP_CHANGED");
    const now = Date.now();
    const { decision } = args;
    let next: Step;
    let action: Event["action"];
    let said: string | undefined;
    if (decision.kind === "ok" || decision.kind === "back") {
      if (current.state !== "check") throw new Error("STEP_CHANGED");
      said = decision.kind === "back" ? stepWords(decision.note, STEP_LIMITS.note, "The note") ?? "" : undefined;
      next = decision.kind === "ok" ? moved(current, "done", now) : moved(current, "in_progress", now, { note: said });
      action = decision.kind === "ok" ? "checked" : "sent_back";
    } else if (decision.kind === "answer") {
      if (current.state !== "stuck") throw new Error("STEP_CHANGED");
      said = stepWords(decision.answer, STEP_LIMITS.answer, "The answer");
      if (!said) throw new Error("STEP_ANSWER_REQUIRED");
      next = moved(current, "in_progress", now, { question: current.question, answer: said });
      action = "answered";
    } else if (decision.kind === "ask") {
      const asked = current.askId && await stepAskState(ctx, current.askId);
      if (current.state !== "stuck" || !current.question || asked) throw new Error("STEP_CHANGED");
      said = current.question;
      next = { ...current, revision: current.revision + 1, updatedAt: now,
        askId: await askForStep(ctx, ticket._id, { prompt: current.question, choices: current.choices, requestId: `step:${part._id}:${current.key}:${current.revision}` }) };
      action = "asked";
    } else if (decision.kind === "customer") {
      const asked = current.state === "stuck" && current.askId ? await stepAskState(ctx, current.askId) : undefined;
      if (asked?.state !== "answered" || asked.at !== decision.at || asked.unsure) throw new Error("STEP_CHANGED");
      said = asked.said;
      next = moved(current, "in_progress", now, { question: current.question, answer: said, answerFrom: "customer" });
      action = "answered";
    } else {
      if (current.state === decision.state) return { eventId: null };
      next = moved(current, decision.state, now, decision.state === "check" && current.say ? { say: current.say } : {});
      action = "set";
    }
    await saveSteps(ctx, plan, [{ part, steps: withStep(part.steps, index, next) }], now);
    return { eventId: await record(ctx, ticket._id, ctx.actor, {
      action, agent: false, changes: [{ part: part.key, step: current.key, from: current.state, to: next.state }],
      label: labelOf(plan, part, current.key), ...(said ? { text: Array.from(said).slice(0, STEP_LIMITS.answer).join("") } : {}),
      undo: { part: part.key, step: current, revision: next.revision },
    }) };
  },
});

/** Puts one decision back, unless anything has happened to that step since. */
export const undo = mutationOperation({
  args: { eventId: v.id("ticketStepEvents") },
  handler: async (ctx, args) => {
    const event = await ctx.db.get(args.eventId);
    if (!event) throw new Error("STEP_CHANGED");
    const ticket = await changeableTicket(ctx, ctx.actor, event.ticketId);
    const plan = await requirePlan(ctx, ticket._id);
    if (!event.undo || event.undoneAt !== undefined) throw new Error("STEP_CHANGED");
    const now = Date.now();
    if ("removed" in event.undo) {
      const { removed } = event.undo;
      const parts = await partsOf(ctx, ticket._id);
      // A newer plan may give this kind other steps; the old part would not fit in it.
      const fits = plan.kinds.find(item => item.key === removed.kind)?.steps.map(step => step.key).join() === removed.steps.map(step => step.key).join();
      if (parts.length >= STEP_LIMITS.parts || !fits || plan.kinds.some(item => item.key === removed.key)
        || parts.some(part => part.key === removed.key || part.name.toLowerCase() === removed.name.toLowerCase())) throw new Error("STEP_CHANGED");
      await ctx.db.insert("ticketParts", { ticketId: ticket._id, ...removed });
      const names = plan.removed?.filter(name => !sameName(name, removed.name));
      const back = asksOf(removed.steps);
      await ctx.db.patch(plan._id, { counts: countSteps(removed.steps, plan.counts), ...(back.length ? { asks: [...plan.asks ?? [], ...back] } : {}), removed: names?.length ? names : undefined, revision: plan.revision + 1, updatedAt: now });
      for (const id of back) await resumeStepAsk(ctx, ticket._id, id);
    } else {
      const { part: key, step, revision } = event.undo;
      const part = await ctx.db.query("ticketParts").withIndex("by_ticket_key", q => q.eq("ticketId", ticket._id).eq("key", key)).unique();
      const index = part?.steps.findIndex(item => item.key === step.key) ?? -1;
      if (!part || part.steps[index]?.revision !== revision) throw new Error("STEP_CHANGED");
      // Taking a question back is for one still open. An answer the customer gave stays on the step.
      const asked = event.action === "asked" && part.steps[index].askId && await stepAskState(ctx, part.steps[index].askId);
      if (asked && asked.state === "answered") throw new Error("STEP_CHANGED");
      await saveSteps(ctx, plan, [{ part, steps: withStep(part.steps, index, { ...step, revision: revision + 1, updatedAt: now }) }], now);
    }
    await ctx.db.patch(event._id, { undoneAt: now });
    await record(ctx, ticket._id, ctx.actor, { action: "undone", agent: false, changes: [], ...(event.label ? { label: event.label } : {}) });
    return { undone: true };
  },
});
