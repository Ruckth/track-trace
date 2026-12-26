/**
 * The monthly report of one customer: calendar months in Bangkok, the words for
 * its numbers and the two lines it starts with. Pure: the server and the browser
 * share it.
 */
import { addDays, isWorkday } from "./planned-day";

export type ReportLocale = "th" | "en";
export type ReportLines = Record<ReportLocale, string[]>;
export type ReportNumbers = { fixed: number; open: number; usualFixMs?: number };

const HOUR = 3_600_000, DAY = 24 * HOUR, BANGKOK = 7 * HOUR;
/** How long a press on Send can be taken back. */
export const REPORT_UNDO_MS = 10_000;
export const REPORT_LINE_LENGTH = 200;
/** What a list holds at most. The numbers count the rest too. */
export const REPORT_FIXED_LIST = 200, REPORT_OPEN_LIST = 100;

/** The start of the month `time` is in. */
export function monthStart(time: number) {
  const date = new Date(time + BANGKOK);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1) - BANGKOK;
}
export const previousMonth = (month: number) => monthStart(month - 1);
export const nextMonth = (month: number) => monthStart(month + 32 * DAY);
export function firstWorkday(month: number) {
  let day = month;
  while (!isWorkday(day)) day = addDays(day, 1);
  return day;
}

const MONTHS = {
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
  th: ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"],
} as const;

export const monthName = (month: number, locale: ReportLocale) => MONTHS[locale][new Date(month + BANGKOK).getUTCMonth()];
/** "January 2027", "มกราคม 2570". */
export const monthYear = (month: number, locale: ReportLocale) =>
  `${monthName(month, locale)} ${new Date(month + BANGKOK).getUTCFullYear() + (locale === "th" ? 543 : 0)}`;

/** The middle one, so that one very long issue does not bend it. */
export function middle(values: number[]) {
  if (!values.length) return undefined;
  const sorted = [...values].sort((a, b) => a - b), half = sorted.length >> 1;
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
}

/** Whole days, or hours under one day. */
export function usualTime(ms: number, locale: ReportLocale) {
  const hours = Math.max(1, Math.round(ms / HOUR));
  const [count, th, en] = hours < 24 ? [hours, "ชั่วโมง", "hour"] : [Math.max(1, Math.round(ms / DAY)), "วัน", "day"];
  return locale === "th" ? `${count} ${th}` : `${count} ${en}${count === 1 ? "" : "s"}`;
}

/** Plain facts from the numbers, for staff to keep or change. */
export function defaultLines(month: number, { fixed, open, usualFixMs }: ReportNumbers): ReportLines {
  const usual = usualFixMs ?? 0;
  return {
    th: [
      `เดือน${monthName(month, "th")} ทีมแก้ไขเสร็จ ${fixed} เรื่อง`,
      `โดยทั่วไปใช้เวลา ${usualTime(usual, "th")} ${open ? `สิ้นเดือนยังเหลือ ${open} เรื่อง` : "สิ้นเดือนไม่มีเรื่องค้าง"}`,
    ],
    en: [
      `We fixed ${fixed} ${fixed === 1 ? "issue" : "issues"} in ${monthName(month, "en")}.`,
      `The usual fix took ${usualTime(usual, "en")}. ${open ? `${open} still open at the end of the month.` : "Nothing was open at the end of the month."}`,
    ],
  };
}
