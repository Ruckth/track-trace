/**
 * The day a Ticket will be ready: the start of one day in Bangkok, in ms.
 * Thailand has no summer time, so a day is always 24 hours. Pure: the server,
 * the browser and the CLI share it.
 */
export type DayLocale = "th" | "en";

const DAY = 86_400_000, HOUR = 3_600_000, BANGKOK = 7 * HOUR;
/** How far ahead a day may be. */
export const PLANNED_DAYS_AHEAD = 366;
export const PLANNED_REASON_LENGTH = 200;

export const bangkokDay = (time: number) => Math.floor((time + BANGKOK) / DAY) * DAY - BANGKOK;
export const bangkokHour = (time: number) => Math.floor((time - bangkokDay(time)) / HOUR);
export const addDays = (day: number, count: number) => day + count * DAY;
/** 0 is Sunday. */
const weekday = (day: number) => new Date(day + BANGKOK).getUTCDay();
/** Monday to Friday. The app knows no holidays. */
export const isWorkday = (day: number) => weekday(day) !== 0 && weekday(day) !== 6;

export function nextWorkday(day: number) {
  let next = addDays(day, 1);
  while (!isWorkday(next)) next = addDays(next, 1);
  return next;
}

/** The start of the `count`th workday before `day`. */
export function workdaysBefore(day: number, count: number) {
  let found = day;
  for (let left = count; left > 0;) {
    found = addDays(found, -1);
    if (isWorkday(found)) left--;
  }
  return found;
}

export function plannable(day: number, now: number) {
  const today = bangkokDay(now);
  return day === bangkokDay(day) && day >= today && day <= addDays(today, PLANNED_DAYS_AHEAD);
}

/** `2027-01-14`, as commands and date fields write it. */
export const isoDay = (day: number) => new Date(day + BANGKOK).toISOString().slice(0, 10);

export function readIsoDay(text: string) {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(text) ? Date.parse(`${text}T00:00:00+07:00`) : NaN;
  // The parser rolls 31 February over into March.
  return Number.isFinite(day) && isoDay(day) === text ? day : undefined;
}

const NAMES = {
  en: { days: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], months: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] },
  th: { days: ["อา.", "จ.", "อ.", "พ.", "พฤ.", "ศ.", "ส."], months: ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."] },
} as const;

/** "14 Jan", "14 ม.ค.". Written by hand, so a LINE message and a screen say the same on every machine. */
export function shortDay(day: number, locale: DayLocale) {
  const date = new Date(day + BANGKOK);
  return `${date.getUTCDate()} ${NAMES[locale].months[date.getUTCMonth()]}`;
}

/** "Thu 14 Jan", "พฤ. 14 ม.ค.". */
export const dayName = (day: number, locale: DayLocale) => `${NAMES[locale].days[weekday(day)]} ${shortDay(day, locale)}`;

/** The clock time in Bangkok, as 14:30. */
export const bangkokClockTime = (time: number) => new Date(time + 7 * 3_600_000).toISOString().slice(11, 16);

/** This week's Friday while it is later than tomorrow, else undefined. */
export function laterFriday(today: number) {
  const left = 5 - weekday(today);
  return weekday(today) >= 1 && left > 1 ? addDays(today, left) : undefined;
}
