/** The groups of Today, in the order a Ticket is tried against them: it is shown in the first one it fits. */
export const TODAY_GROUP_IDS = ["wrote", "due", "nobody", "quiet", "check"] as const;
export type TodayGroupId = typeof TODAY_GROUP_IDS[number];

export const TODAY_GROUP_TITLES: Record<TodayGroupId, string> = {
  wrote: "Customer wrote", due: "Due today or late", nobody: "Nobody has it",
  quiet: "Quiet for 3 workdays", check: "Waiting for their check over 3 workdays",
};
