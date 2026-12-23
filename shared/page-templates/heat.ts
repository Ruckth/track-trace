/** The order of the problems in a Check. The table, the pictures and the list all count from here. */
import type { HeatItem, HeatLevel, HeatPart } from "./types";

export const HEAT_WEIGHT: Record<HeatLevel, number> = { small: 1, medium: 2, serious: 3 };

export const worstFirst = (items: readonly HeatItem[]) => [...items].sort((a, b) => HEAT_WEIGHT[b.level] - HEAT_WEIGHT[a.level]);
export const isLeft = (item: HeatItem) => item.status !== "fixed";

export type HeatRow = { place: HeatPart["places"][number]; /** One list per kind, the worst first. */ cells: HeatItem[][] };

/** The screen that hurts most comes first. Screens without a problem keep their order at the end. */
export function heatRows({ places, kinds, items }: HeatPart): HeatRow[] {
  const rows = places.map(place => ({ place, cells: kinds.map(kind => worstFirst(items.filter(item => item.place === place.id && item.kind === kind.id))) }));
  const weight = (row: HeatRow) => row.cells.flat().reduce((sum, item) => sum + HEAT_WEIGHT[item.level], 0);
  return rows.sort((a, b) => weight(b) - weight(a));
}

/** Every problem in the order a reader walks through them: row by row, cell by cell. */
export const heatOrder = (part: HeatPart) => heatRows(part).flatMap(row => row.cells.flat());
