/** The groups of Today, in the order they are shown. `groupOf` (domain/today.ts) puts a Ticket in one of them; "price" is only an Owner's. */
export const TODAY_GROUP_IDS = ["wrote", "due", "price", "nobody", "quiet", "check"] as const;
export type TodayGroupId = typeof TODAY_GROUP_IDS[number];

export const TODAY_GROUP_TITLES: Record<TodayGroupId, string> = {
  wrote: "Customer wrote", due: "Due today or late", price: "Price waits for your OK", nobody: "Nobody has it",
  quiet: "Quiet for 3 workdays", check: "Waiting for their check over 3 workdays",
};
