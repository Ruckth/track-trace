/** Questions people have, and what to do then: an answer, the steps, one place on a screen, and what nobody knows yet. */
import { PAGE_ICONS } from "./icon-names";
import { TEMPLATE_LIMITS as LIMIT } from "./limits";
import type { PlanReader } from "./parse-plan";
import type { HelpPart, Look } from "./types";

/** What this part needs from the reader of the whole file. */
export interface HelpReader extends PlanReader {
  /** Whether this template can have steps, so an answer can lead to them. */
  readonly canHaveSteps: boolean;
  look(at: string, value: unknown, ownScreen: boolean): Look | undefined;
  toSection(at: string, value: unknown): string;
}

export function readHelp(check: HelpReader, at: string, input: Record<string, unknown>): Omit<HelpPart, "type" | "heading"> {
  return { items: check.list(`${at}.items`, input.items, { max: LIMIT.helps }, (value, place) => {
    const item = check.fields(place, value, ["ask", "answer", "icon", "tested", "steps", "look", "open", "section"]);
    const steps = item.steps === undefined ? undefined : check.list(`${place}.steps`, item.steps, { max: LIMIT.helpSteps }, (step, where) => check.words(where, step, LIMIT.stepDo));
    const look = item.look === undefined ? undefined : check.look(`${place}.look`, item.look, false);
    const open = item.open === undefined ? undefined : check.fields(`${place}.open`, item.open, ["ask", "who"]);
    // Nobody knows yet: then the open question stands alone, and no answer has to be made up.
    const answer = item.answer === undefined && open ? undefined : item.answer === undefined ? (check.fail(`${place}.answer`, 'is missing. Nobody knows it yet? Write "open" with who can say'), "") : check.words(`${place}.answer`, item.answer, LIMIT.answer);
    if (answer === undefined && item.tested === true) check.fail(`${place}.tested`, "cannot be true without an answer");
    if (item.section !== undefined && !check.canHaveSteps) check.fail(`${place}.section`, 'a Plan has no steps to jump to. Use "look"');
    return {
      ask: check.words(`${place}.ask`, item.ask, LIMIT.ask), ...(answer === undefined ? {} : { answer }),
      ...(item.icon === undefined ? {} : { icon: check.choice(`${place}.icon`, item.icon, PAGE_ICONS, "icon") ?? "circle-help" }),
      ...(item.tested === undefined ? {} : { tested: check.flag(`${place}.tested`, item.tested) }),
      ...(steps ? { steps } : {}), ...(look ? { look } : {}),
      ...(open ? { open: { ask: check.words(`${place}.open.ask`, open.ask, LIMIT.openAsk), who: check.words(`${place}.open.who`, open.who, LIMIT.person) } } : {}),
      ...(item.section === undefined || !check.canHaveSteps ? {} : { section: check.toSection(`${place}.section`, item.section) }),
    };
  }) };
}
