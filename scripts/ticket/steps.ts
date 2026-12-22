/**
 * `ticket steps`: what an agent types to plan, update and read the steps of a
 * big Ticket. The grammar and limits live in `shared/ticket-steps.ts`; this
 * module only turns flags into one call and the result into one short object.
 */
import { readFile } from "node:fs/promises";
import { normalizeRequestId } from "../../convex/ticket_requests";
import { parsePlanFile, parseStepUpdates, resolveStepTarget, STEP_LIMITS, type PlanInput } from "../../shared/ticket-steps";
import type { Deployment } from "./deployment";
import { inputError, mapInputError, usageError, validated } from "./errors";
import type { StepChange, TicketSteps } from "./remote";

/** The checks the server makes on the step itself, made early so nothing is uploaded for a step that cannot take it. */
export function checkStepTarget({ plan, status }: TicketSteps, { updates }: StepChange) {
  const refused = status === "done" ? "TICKET_RESOLVED" : !plan ? "STEP_PLAN_MISSING" : plan.approvedAt === null ? "STEP_PLAN_NOT_APPROVED" : undefined;
  if (refused || !plan) throw mapInputError(new Error(refused));
  const named = validated(() => updates.map(item => resolveStepTarget(plan, item.target)));
  if (named.length !== 1 || !named[0].single) throw inputError("STEP_UPDATE_INVALID", "--page describes one step, for example receipt.test=check.");
}

export type StepsCommand = { kind: "steps"; plan?: string; change?: StepChange; code?: string[]; pages?: string[]; folder?: string; open: boolean; requestId?: string };

type Flags = {
  rest(index: number): string[];
  text(name: `--${string}`): string | undefined;
  texts(name: `--${string}`): string[];
  flag(name: `--${string}`): boolean;
};

export function stepsCommand(input: Flags): StepsCommand {
  const words = input.rest(1);
  const plan = input.text("--plan");
  const say = input.text("--say");
  const question = input.text("--ask");
  const choices = input.text("--choices")?.split(",").map(choice => choice.trim()).filter(Boolean);
  const code = input.texts("--code");
  const pages = input.texts("--page");
  const folder = input.text("--pages");
  const requestId = input.text("--request-id");
  if (plan !== undefined && words.length) throw usageError("STEPS_ONE_CHANGE", "Send a plan or updates, not both at once.");
  if (!words.length && (code.length || pages.length || (say ?? question ?? choices) !== undefined)) {
    throw usageError("STEPS_TARGET_REQUIRED", "--say, --ask, --choices, --page and --code need a step, for example receipt.test=check.");
  }
  if (folder !== undefined && !pages.length) throw usageError("STEPS_PAGE_REQUIRED", "--pages needs --page, for example --pages out --page receipt.html#total.");
  if (code.length + pages.length > STEP_LIMITS.links) throw usageError("STEPS_TOO_MANY_LINKS", `Link at most ${STEP_LIMITS.links} pages and pieces of code to one step.`);
  return {
    kind: "steps", open: input.flag("--open"),
    ...(code.length ? { code } : {}),
    ...(pages.length ? { pages } : {}),
    ...(folder === undefined ? {} : { folder }),
    ...(plan === undefined ? {} : { plan }),
    ...(words.length ? { change: {
      updates: validated(() => parseStepUpdates(words)),
      ...(say === undefined ? {} : { say }), ...(question === undefined ? {} : { question }), ...(choices === undefined ? {} : { choices }),
    } } : {}),
    ...(requestId === undefined ? {} : { requestId: validated(() => normalizeRequestId(requestId)) }),
  };
}

export async function readPlanFile(path: string): Promise<PlanInput> {
  let text: string;
  try { text = await readFile(path, "utf8"); } catch { throw inputError("PLAN_FILE_UNREADABLE", `The plan file "${path}" could not be read.`); }
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw inputError("PLAN_FILE_INVALID", `"${path}" is not valid JSON.`); }
  return validated(() => parsePlanFile(value));
}

type Plan = NonNullable<TicketSteps["plan"]>;
type Step = Plan["parts"][number]["steps"][number];

const next = (plan: Plan | null) => !plan ? "Send a plan with --plan steps.json."
  : plan.approvedAt === null ? "Waiting for staff to approve the plan."
    : plan.counts.done === plan.total ? "Every step is done. Staff resolve the Ticket."
      : undefined;

/** Words an agent needs for a step it still has to work on or is waiting for. */
function openStep(target: string, step: Step) {
  return {
    step: target, state: step.state,
    ...(step.question === undefined ? {} : { question: step.question }),
    ...(step.withCustomer ? { waitingFor: "customer" as const } : {}),
    ...(step.answer === undefined ? {} : { answer: step.answer }),
    ...(step.answerFrom ? { answerFrom: step.answerFrom } : {}),
    ...(step.note === undefined ? {} : { sentBack: step.note || true }),
  };
}

export function stepsOutput(deployment: Deployment, { ticket, title, plan }: TicketSteps,
  run: { open: boolean; requestId?: string; added?: number; removedByStaff?: string[]; changed?: number; replayed?: boolean }) {
  const hint = next(plan);
  return {
    ok: true as const, deployment, ticket, title,
    ...(run.requestId === undefined ? {} : { requestId: run.requestId }),
    ...(run.added === undefined ? {} : { added: run.added }),
    ...(run.removedByStaff ? { removedByStaff: run.removedByStaff } : {}),
    ...(run.changed === undefined ? {} : { changed: run.changed }),
    ...(run.replayed ? { replayed: true as const } : {}),
    ...(plan ? { approved: plan.approvedAt !== null, done: plan.counts.done, total: plan.total, check: plan.counts.check, stuck: plan.counts.stuck } : {}),
    ...(hint ? { next: hint } : {}),
    ...(!plan ? {} : run.open
      ? { open: plan.parts.flatMap(part => part.steps.filter(step => step.state !== "done" && step.state !== "skip")
        // What staff said comes first, then work in hand, then the rest.
        .map(step => ({ rank: step.state === "in_progress" ? Number(step.answer === undefined && step.note === undefined) : step.state === "todo" ? 2 : 3,
          row: openStep(`${part.key}.${step.key}`, step) }))).sort((a, b) => a.rank - b.rank).map(item => item.row) }
      : run.changed !== undefined || run.added !== undefined ? {}
        : { parts: Object.fromEntries(plan.parts.map(part => [part.key, { name: part.name, kind: part.kind, steps: Object.fromEntries(part.steps.map(step => [step.key, step.state])) }])) }),
  };
}
