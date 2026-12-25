/** A workflow move can arrive in separate paginated lane subscriptions.
 * Use the latest version while the source and destination pages overlap. */
export function mergeQueueLanes<T extends { _id: string; version: number }>(rows: readonly T[]): T[] {
  const newest = new Map<string, T>();
  for (const row of rows) {
    const existing = newest.get(row._id);
    if (!existing || row.version > existing.version) newest.set(row._id, row);
  }
  return [...newest.values()];
}
