/** Hours in Bangkok: when the team works, and when no phone is rung. */
import { addDays, bangkokDay, isWorkday } from "./planned-day";

const HOUR = 3_600_000;
/** Monday to Friday. The app knows no holidays. */
export const WORKING_HOURS = { from: 9, to: 18 } as const;
export const WORKING_DAY_MS = (WORKING_HOURS.to - WORKING_HOURS.from) * HOUR;

/** How much of the time between two moments was working time. */
export function workingTime(from: number, to: number) {
  let total = 0;
  for (let day = bangkokDay(from); day < to; day = addDays(day, 1)) {
    if (!isWorkday(day)) continue;
    total += Math.max(0, Math.min(to, day + WORKING_HOURS.to * HOUR) - Math.max(from, day + WORKING_HOURS.from * HOUR));
  }
  return total;
}

/** Nothing is pushed from 21:00 until 8:00. */
export const NIGHT = { from: 21, to: 8 } as const;
export function isNight(time: number) {
  const hour = (time - bangkokDay(time)) / HOUR;
  return hour >= NIGHT.from || hour < NIGHT.to;
}
/** When the night that `time` falls in ends. */
export const morningAfter = (time: number) => {
  const today = bangkokDay(time) + NIGHT.to * HOUR;
  return time < today ? today : addDays(today, 1);
};
/** When the night that ends on the morning of `time` began. */
export const nightBefore = (time: number) => addDays(bangkokDay(time), -1) + NIGHT.from * HOUR;
