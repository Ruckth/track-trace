/**
 * What a template page and the app tell each other. The page runs in a locked frame:
 * it cannot store anything, and nothing it says can do more than what is written here.
 */
export type PageMessage = {
  page: 1;
  /** The reader is at this step, of so many. */
  step?: number;
  steps?: number;
  /** The reader chose this language on the page. */
  language?: string;
  /** From the page: a picture did not load, so the address may have ended. From the app: it has more time now. */
  renew?: true;
};

/** A message of a page, or undefined for anything else. The frame it came from is checked by the caller. */
export function readPageMessage(data: unknown): PageMessage | undefined {
  if (!data || typeof data !== "object" || (data as { page?: unknown }).page !== 1) return undefined;
  const { step, steps, language, renew } = data as Record<string, unknown>;
  const count = (value: unknown) => typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 1000 ? value : undefined;
  return {
    page: 1, step: count(step), steps: count(steps),
    language: language === "th" || language === "en" ? language : undefined, renew: renew === true ? true : undefined,
  };
}

/** Where a page begins. It stands behind `#`, so no server sees it and the stored page still fits. */
export type PagePlace = { step?: number; language?: string; theme?: "light" | "dark" };
export function placeHash(place: PagePlace) {
  const entries = Object.entries(place).filter(([, value]) => value !== undefined).map(([key, value]) => [key, String(value)]);
  return entries.length ? `#${new URLSearchParams(entries)}` : "";
}
