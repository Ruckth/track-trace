/** A customer is whoever the work is for. The people who sign in for them are its people. */
export const CUSTOMERS_LIMIT = {
  name: 80,
  /** People of one customer that are read at once. */
  people: 100,
  /** Customers of one Project that the list and the picker show. */
  list: 500,
} as const;

/** The name as it is kept: one line, no spaces around it. */
export function businessName(input: string) {
  const name = input.normalize("NFC").replace(/[\s\p{Cc}]+/gu, " ").trim();
  if (!name || Array.from(name).length > CUSTOMERS_LIMIT.name) throw new Error("INVALID_CUSTOMER_NAME");
  return name;
}

/** Two names that people would call the same. */
export const businessNameKey = (name: string) => name.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();
