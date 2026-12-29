/** A customer is whoever the work is for. The people who sign in for them are its people. */
export const CUSTOMERS_LIMIT = {
  name: 80,
  /** People of one customer that are read at once. */
  people: 100,
  /** Customers of one Project that the list and the picker show. */
  list: 500,
} as const;

/** How a customer told us, when staff write the Ticket for them. */
export const TOLD_VIA = ["phone", "visit", "chat"] as const;

/** The name as it is kept: one line, no spaces around it. */
export function businessName(input: string) {
  const name = input.normalize("NFC").replace(/[\s\p{Cc}]+/gu, " ").trim();
  if (!name || Array.from(name).length > CUSTOMERS_LIMIT.name) throw new Error("INVALID_CUSTOMER_NAME");
  return name;
}

/** Two names that people would call the same. */
export const businessNameKey = (name: string) => name.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();

const pairs = (name: string) => {
  const letters = Array.from(businessNameKey(name).replace(/[^\p{L}\p{M}\p{N}]/gu, ""));
  return letters.slice(1).map((letter, index) => letters[index] + letter);
};

/**
 * The names most like what somebody typed, best first. It compares pairs of letters, because Thai puts no spaces
 * between words and a mistake is mostly one letter.
 */
export function nearNames<Row extends { name: string }>(typed: string, rows: Row[], limit = 8): Row[] {
  const wanted = pairs(typed), part = businessNameKey(typed);
  const alike = (name: string) => {
    if (part && businessNameKey(name).includes(part)) return 1;
    const left = pairs(name), total = wanted.length + left.length;
    const shared = wanted.filter(pair => { const at = left.indexOf(pair); if (at >= 0) left.splice(at, 1); return at >= 0; }).length;
    return total ? 2 * shared / total : 0;
  };
  return rows.map(row => ({ row, alike: alike(row.name) })).filter(item => item.alike >= 0.3).sort((a, b) => b.alike - a.alike).slice(0, limit).map(item => item.row);
}
