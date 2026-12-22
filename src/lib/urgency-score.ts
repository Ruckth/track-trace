type UrgencyBand = "unscored" | "low" | "medium" | "high" | "critical";

/** Stable visual bands for the staff board's 1-100 urgency scale. */
export function urgencyBand(score: number | undefined): UrgencyBand {
  if (score === undefined) return "unscored";
  if (score <= 25) return "low";
  if (score <= 50) return "medium";
  if (score <= 75) return "high";
  return "critical";
}

/** An urgency field draft: blank clears; otherwise a whole number from 1 to 100. */
export function parseUrgencyDraft(value: string): { valid: true; score: number | undefined } | { valid: false } {
  const text = value.trim();
  if (text === "") return { valid: true, score: undefined };
  if (!/^\d+$/.test(text)) return { valid: false };
  const score = Number(text);
  return score >= 1 && score <= 100 ? { valid: true, score } : { valid: false };
}
