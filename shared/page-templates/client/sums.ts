/** Counts a price. The server and the page use the same lines, so both always say the same. Everything is in satang. */
export type PriceRow = { price: number; per?: string };
export function countPrice(rows: readonly PriceRow[], vat: number, shares: readonly number[]) {
  const add = (per?: string) => rows.filter(row => row.per === per).reduce((sum, row) => sum + row.price * 100, 0);
  const work = add(), tax = Math.round(work * vat / 100), total = work + tax;
  // The last part takes what rounding leaves, so the parts are always the total.
  const parts = shares.map(share => Math.floor(total * share / 100));
  if (parts.length) parts[parts.length - 1] += total - parts.reduce((sum, part) => sum + part, 0);
  return { work, tax, total, month: add("month"), year: add("year"), parts };
}
/** `฿1,284` or `฿69.93`. Written out, so every phone shows the same. */
export function baht(satang: number) {
  const [whole, rest] = (Math.round(satang) / 100).toFixed(2).split(".");
  return `฿${whole.replace(/\B(?=(\d{3})+$)/g, ",")}${rest === "00" ? "" : `.${rest}`}`;
}
