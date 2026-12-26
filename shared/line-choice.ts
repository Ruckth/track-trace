/**
 * What the AI is asked about one message to the LINE bot, and the only answers it may give. It picks
 * from lists; code checks the choice here and writes every word the chat reads. Pure: no network, no
 * database. The app and the trial script (scripts/line-ai-trial.ts) check answers with the same function.
 */

export const lineIntents = ["report", "add", "when", "status", "story", "again", "how", "agree", "agreed", "works", "skip"] as const;
export const linePeriods = ["today", "this_week", "last_week", "this_month"] as const;
export type LineIntent = typeof lineIntents[number];
export type LinePeriod = typeof linePeriods[number];

export type LineChoiceIssue = { ref: string; title: string; status: "open" | "your_turn" | "fixed"; fixedDaysAgo?: number };
export type LineChoiceInput = {
  text: string; replyTo: string | null; issues: LineChoiceIssue[]; answers: { id: string; question: string }[]; files: number;
};
export type LineChoice = {
  intent: LineIntent; ref: string | null; answerId: string | null; period: LinePeriod | null;
  title: string | null; summary: string | null; points: string[]; sure: boolean;
  /** What the second answer was, where it differed from the first. */
  other?: { intent: LineIntent; ref: string | null };
};

export const lineChoiceLimits = { issues: 20, title: 80, summary: 500, points: 5, point: 120 } as const;

/**
 * Whether to ask the AI once more: the same question now and then gets two answers. Every sure choice
 * may be acted on, and acting erases the words, a question's answer too.
 */
export const needsSecondLook = (choice: LineChoice) => choice.sure;
/**
 * The first choice, sure only when the second one would do the same. Where they differ, the second is kept
 * beside it, and a title either gave to a new problem is kept, for the person who looks.
 */
export function agreedChoice(first: LineChoice, second: LineChoice): LineChoice {
  const differ = first.intent !== second.intent || first.ref !== second.ref || first.period !== second.period;
  const report = [first, second].find(choice => choice.intent === "report");
  return {
    ...first, sure: first.sure && second.sure && !differ,
    // Two answers that pick another ready answer pick none: a person writes one, or finds it.
    ...(first.answerId === second.answerId ? {} : { answerId: null }),
    ...(report ? { title: report.title, summary: report.summary } : {}),
    ...(differ ? { other: { intent: second.intent, ref: second.ref } } : {}),
  };
}

const nullable = { type: ["string", "null"] };
export const lineChoiceSchema = {
  type: "object", additionalProperties: false,
  required: ["intent", "ref", "answerId", "period", "title", "summary", "points", "sure"],
  properties: {
    intent: { type: "string", enum: [...lineIntents] }, ref: nullable, answerId: nullable, period: nullable, title: nullable, summary: nullable,
    points: { type: "array", items: { type: "string" } }, sure: { type: "boolean" },
  },
};

const invalid = (): never => { throw new Error("LINE_AI_RESPONSE_INVALID"); };
const optional = (value: unknown) => value === null ? null : typeof value === "string" ? value.trim() || null : invalid();
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f\u2028\u2029]/;

/**
 * The answer as code may use it. Anything that is not the schema throws. An answer that is the schema but
 * does not fit what was sent is kept, so a person sees what the AI understood, and is never sure.
 */
export function checkLineChoice(raw: string, input: LineChoiceInput): LineChoice {
  let value: unknown;
  try { value = JSON.parse(raw); }
  catch { return invalid(); }
  if (!value || typeof value !== "object" || Array.isArray(value)) return invalid();
  const fields = value as Record<string, unknown>;
  if (Object.keys(fields).sort().join() !== [...lineChoiceSchema.required].sort().join()) return invalid();
  const { intent, points, sure: said } = fields;
  if (!lineIntents.includes(intent as LineIntent) || typeof said !== "boolean" || !Array.isArray(points)
    || points.some(point => typeof point !== "string")) return invalid();
  const kind = intent as LineIntent;
  const ref = optional(fields.ref), answerId = optional(fields.answerId), written = optional(fields.period);
  let sure = said;
  const doubt = () => { sure = false; };

  const issue = input.issues.find(item => item.ref === ref);
  if (ref !== null && !issue) doubt();
  if (answerId !== null && !input.answers.some(item => item.id === answerId)) doubt();
  if (["again", "works", "add"].includes(kind) && (!issue || input.replyTo && ref !== input.replyTo)) doubt();
  if (kind === "again" && issue?.status !== "fixed") doubt();
  if (kind === "add" && issue?.status === "fixed") doubt();
  // These are about no single issue. One that names one anyway was read some other way.
  if (["report", "status", "skip"].includes(kind) && ref !== null) doubt();
  const period = kind === "story" && ref === null ? linePeriods.find(item => item === written) ?? null : null;
  if (kind === "story" && ref === null && !period) doubt();

  // Words that do not belong to the intent are dropped unread: models often add a summary to an addition.
  let cut = false;
  const short = (text: string, limit: number) => {
    const characters = Array.from(text);
    if (characters.length <= limit) return text;
    cut = true;
    return characters.slice(0, limit).join("");
  };
  const worded = (text: string | null, limit: number) => text === null ? null : short(text, limit);
  // Should "No, something new" follow, a problem that came back is filed under this title. One that does not fit is left out, without doubt.
  const offered = kind === "again" ? optional(fields.title) : null;
  const title = kind === "report" ? worded(optional(fields.title), lineChoiceLimits.title)
    : offered && !CONTROL.test(offered) && Array.from(offered).length <= lineChoiceLimits.title ? offered : null;
  const summary = kind === "report" ? worded(optional(fields.summary), lineChoiceLimits.summary) : null;
  const listed = kind === "agree" ? (points as string[]).map(point => point.trim()).filter(Boolean) : [];
  if (listed.length > lineChoiceLimits.points) cut = true;
  const kept = listed.slice(0, lineChoiceLimits.points).map(point => short(point, lineChoiceLimits.point));
  if (kind === "report" && (!title || CONTROL.test(title))) doubt();
  if (kind === "agree" && !kept.length) doubt();
  if (cut) doubt();

  return {
    intent: kind, ref: issue?.ref ?? null, answerId: input.answers.some(item => item.id === answerId) ? answerId : null,
    period, title, summary, points: kept, sure,
  };
}
