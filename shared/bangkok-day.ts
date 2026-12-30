/** A module of its own: the first script needs today, and nothing else about planned days. */
const DAY = 86_400_000, BANGKOK = 7 * 3_600_000;
/** The start of the day in Bangkok, in ms. Thailand has no summer time. */
export const bangkokDay = (time: number) => Math.floor((time + BANGKOK) / DAY) * DAY - BANGKOK;
