import type { RoutingSettings } from "./adapters/convex";

type Policy = RoutingSettings["policy"];

/** What the owner edits. The rest of a policy only counts its versions. */
const edited = ({ areas, products, symptoms, rules, intake, backup }: Policy) => ({ areas, products, symptoms, rules, intake, backup: backup ?? "" });

export const sameSettings = (a: Policy, b: Policy) => a === b || JSON.stringify(edited(a)) === JSON.stringify(edited(b));

/** What the server accepts as a code (convex/domain/routing_policy.ts). */
const CODE = /^[a-z][a-z0-9_-]{0,31}$/;

export type DraftProblem = "intake" | "backup" | "empty" | "code" | "taken" | "choose" | "repeated";

/** What the server would refuse, by field, for example `areas.0.code`. */
export function draftProblems({ intake, backup, areas, products, symptoms, rules }: Policy) {
  const found: Record<string, DraftProblem> = {};
  if (!intake.length) found.intake = "intake";
  if (!backup) found.backup = "backup";
  const lists: Record<string, { code: string; en: string; th: string; meaning?: string }[]> = { areas, products, symptoms };
  for (const [list, entries] of Object.entries(lists)) entries.forEach((entry, index) => {
    const at = `${list}.${index}`;
    if (!entry.code) found[`${at}.code`] = "empty";
    else if (!CODE.test(entry.code)) found[`${at}.code`] = "code";
    else if (entries.findIndex(other => other.code === entry.code) < index) found[`${at}.code`] = "taken";
    if (!entry.en.trim()) found[`${at}.en`] = "empty";
    if (!entry.th.trim()) found[`${at}.th`] = "empty";
    if (list !== "areas" && !entry.meaning?.trim()) found[`${at}.meaning`] = "empty";
  });
  rules.forEach((rule, index) => {
    for (const [field, choices] of [["product", products], ["symptom", symptoms], ["area", areas]] as const) {
      if (!rule[field] || !choices.some(choice => choice.code === rule[field])) found[`rules.${index}.${field}`] = "choose";
    }
    const twin = rules.findIndex(other => other.product === rule.product && other.symptom === rule.symptom && other.area === rule.area);
    if (twin < index) found[`rules.${index}.area`] ??= "repeated";
  });
  return found;
}
