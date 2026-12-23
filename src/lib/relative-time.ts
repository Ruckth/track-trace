const formats = new Map<string, Intl.RelativeTimeFormat>();
function relativeFormat(language: "en" | "th", style: "long" | "narrow") {
  const key = `${language} ${style}`;
  let format = formats.get(key);
  if (!format) formats.set(key, format = new Intl.RelativeTimeFormat(language === "th" ? "th-TH" : "en-US", { numeric: "auto", style }));
  return format;
}

const steps: [Intl.RelativeTimeFormatUnit, number][] = [["minute", 60], ["hour", 24], ["day", 7], ["week", 4.35], ["month", 12], ["year", Infinity]];

/** "3 hours ago" style text for a past or future timestamp; under a minute reads as now. `narrow` gives "3h ago". */
export function formatRelativeTime(timestamp: number, now: number, language: "en" | "th", style: "long" | "narrow" = "long") {
  const format = relativeFormat(language, style);
  let value = (timestamp - now) / 60_000;
  if (Math.abs(value) < 1) return format.format(0, "second");
  for (const [unit, size] of steps) {
    if (Math.abs(value) < size) return format.format(Math.round(value), unit);
    value /= size;
  }
  return format.format(Math.round(value), "year");
}
