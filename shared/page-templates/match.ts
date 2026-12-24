/** Whether every amount agrees. The rows come from two files; the page, the command and the server all count here. */
import type { MatchPart, MatchRow, MatchSide } from "./types";

/** `amount`: another amount. `twice`: more than once on one side. `here`, `there`: only on that side. */
export type RowKind = "same" | "amount" | "twice" | "here" | "there";
export type BadRow = { row: MatchRow; kind: Exclude<RowKind, "same">; /** How far the two sides are from each other, in satang. */ apart: number };

const amount = (side: MatchSide | null) => side?.[0] ?? 0;
const times = (side: MatchSide | null) => side?.[3] ?? 1;

export function kindOf([, here, there]: MatchRow): RowKind {
  if (times(here) > 1 || times(there) > 1) return "twice";
  if (!there) return "here";
  if (!here) return "there";
  return here[0] === there[0] ? "same" : "amount";
}

/** Sent twice is the worst case, then the largest difference. */
const WORST: Record<BadRow["kind"], number> = { twice: 0, amount: 1, here: 2, there: 2 };

export function countMatch({ read }: Pick<MatchPart, "read">) {
  const good = read.rows.filter(row => kindOf(row) === "same");
  const bad = read.rows.flatMap((row): BadRow[] => { const kind = kindOf(row); return kind === "same" ? [] : [{ row, kind, apart: Math.abs(amount(row[1]) - amount(row[2])) }]; })
    .sort((a, b) => WORST[a.kind] - WORST[b.kind] || b.apart - a.apart);
  const more = read.same ?? { count: 0, amount: 0 }, total = (side: 1 | 2) => read.rows.reduce((sum, row) => sum + amount(row[side]), more.amount);
  return {
    good, bad, same: good.length + more.count, of: read.rows.length + more.count,
    totals: [total(1), total(2)] as const,
    // Not the difference of the totals: two mistakes can hide each other there.
    apart: bad.reduce((sum, { apart }) => sum + apart, 0),
  };
}

/** 1075500 satang is ฿10,755.00. Written out here, so every computer draws the same page. */
export function baht(satang: number) {
  const size = Math.abs(satang), whole = String(Math.floor(size / 100)).replace(/\B(?=(\d{3})+$)/g, ",");
  return `${satang < 0 ? "-" : ""}฿${whole}.${String(size % 100).padStart(2, "0")}`;
}
