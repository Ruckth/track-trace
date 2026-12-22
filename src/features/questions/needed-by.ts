const DAY = 86_400_000;
const startOfDay = (value: number) => new Date(value).setHours(0, 0, 0, 0);

/** Late, Today, Tomorrow, the weekday within a week, otherwise the date. */
export function neededByLabel(at: number, language: "en" | "th", words: { late: string; today: string; tomorrow: string },
  now = Date.now()): { text: string; late: boolean } {
  if (at < now) return { text: words.late, late: true };
  const days = Math.round((startOfDay(at) - startOfDay(now)) / DAY);
  if (days <= 0) return { text: words.today, late: false };
  if (days === 1) return { text: words.tomorrow, late: false };
  const format = new Intl.DateTimeFormat(language === "th" ? "th-TH" : "en-US",
    days < 7 ? { weekday: "long" } : { day: "numeric", month: "short" });
  return { text: format.format(at), late: false };
}
