import { clockOptions, type Language } from "@/lib/language";

const DAY = 86_400_000;
const formatters: Partial<Record<string, Intl.DateTimeFormat>> = {};
function format(language: Language, kind: "time" | "day" | "year", timestamp: number) {
  const options: Intl.DateTimeFormatOptions = kind === "time" ? clockOptions(language)
    : kind === "day" ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" };
  return (formatters[`${language}-${kind}`] ??= new Intl.DateTimeFormat(language === "th" ? "th-TH" : "en-US", options)).format(timestamp);
}

/** A day of this year or the next, such as "22 Jan". */
export const dayLabel = (language: Language, timestamp: number) => format(language, "day", timestamp);

/** The time of day, such as "14:05". */
export const clockLabel = (language: Language, timestamp: number) => format(language, "time", timestamp);

/** Today shows the time, yesterday a word, this year the day, older the full date. `clock` adds the time to those days. */
export function activityLabel(language: Language, timestamp: number, yesterday: string, clock = false) {
  const now = Date.now();
  const day = (value: number) => { const date = new Date(value); date.setHours(0, 0, 0, 0); return date.getTime(); };
  const days = Math.round((day(now) - day(timestamp)) / DAY);
  const time = format(language, "time", timestamp);
  if (days <= 0) return time;
  const date = days === 1 ? yesterday
    : format(language, new Date(timestamp).getFullYear() === new Date(now).getFullYear() ? "day" : "year", timestamp);
  return clock ? `${date} ${time}` : date;
}
