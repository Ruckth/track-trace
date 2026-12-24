/** Fills the tasks of a page from the steps of its Ticket, so an agent keeps one list and not two. */
import { ConvexError } from "convex/values";
import type { PageProblem } from "../../shared/page-templates/types";
import { countSteps, resolveStepTarget, stepTotal } from "../../shared/ticket-steps";
import type { TicketSteps } from "./remote";

type Follower = { step?: unknown; done?: unknown; of?: unknown; sub?: unknown };
/** Whether a content file follows the steps of a Ticket. Nothing is asked from the server otherwise. */
export const followsSteps = (source: string) => /"step"\s*:/.test(source);

const objects = (value: unknown): Follower[] => Array.isArray(value) ? value.map((item: unknown) => item && typeof item === "object" ? item as Follower : {}) : [];

/**
 * Writes `done`, and `of` where there are several steps, into the copy that is sent. A skipped step does not count, as in
 * `./ticket steps`. A step that waits for a check or an answer is not done. The agent's own file never changes.
 */
export function fillFromSteps(source: string, steps: TicketSteps | undefined): { source: string; warnings: PageProblem[]; problems: PageProblem[] } {
  const warnings: PageProblem[] = [], problems: PageProblem[] = [];
  let page: { parts?: unknown };
  try { page = JSON.parse(source) as { parts?: unknown }; } catch { return { source, warnings, problems }; }
  objects(page?.parts).forEach((part, index) => {
    const { type, items } = part as { type?: unknown; items?: unknown }, at = `parts[${index}]`;
    if (type !== "tasks") return;
    const all = objects(items).flatMap((item, i) => [{ at: `${at}.items[${i}]`, item, small: false }, ...objects(item.sub).map((sub, s) => ({ at: `${at}.items[${i}].sub[${s}]`, item: sub, small: true }))]).filter(({ item }) => typeof item.step === "string");
    if (!all.length) return;
    if (!steps) { warnings.push({ at, problem: `${all.length === 1 ? "one thing follows" : `${all.length} things follow`} the steps of a Ticket. Add --ticket <TICKET> to fill in what is done` }); return; }
    const { plan } = steps;
    if (!plan) { problems.push({ at, problem: `follows the steps of ${steps.ticket}, but it has none. Save them first: ./ticket steps ${steps.ticket} --plan steps.json` }); return; }
    if (plan.approvedAt === null) warnings.push({ at, problem: `the steps of ${steps.ticket} still wait for staff to approve them` });
    for (const { at: place, item, small } of all) {
      try {
        const named = resolveStepTarget(plan, (item.step as string).normalize("NFC").toLowerCase()).steps;
        const counts = countSteps(named.map(({ part: key, step }) => ({ state: plan.parts.find(entry => entry.key === key)!.steps.find(entry => entry.key === step)?.state ?? "skip" }))), total = stepTotal(counts);
        delete item.of;
        if (small && total > 1) Object.assign(item, { done: counts.done, of: total }); else item.done = counts.done === total;
      } catch (error) { if (!(error instanceof ConvexError)) throw error; problems.push({ at: `${place}.step`, problem: String((error.data as { detail?: string }).detail) }); }
    }
  });
  return { source: JSON.stringify(page), warnings, problems };
}
