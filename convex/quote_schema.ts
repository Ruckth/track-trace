import { v } from "convex/values";

/** A Request's price and the answers to it. See docs/requests.md. */
export const ticketKind = v.union(v.literal("problem"), v.literal("request"));
export const askPriceValidator = v.object({ baht: v.number(), days: v.number(), gets: v.string() });

export const quoteValidator = v.object({
  price: v.optional(v.object({ ...askPriceValidator.fields, at: v.number(), by: v.id("staff") })),
  ok: v.optional(v.object({ at: v.number(), by: v.id("staff") })),
  // An Owner wants the price changed.
  change: v.optional(v.object({ at: v.number(), by: v.id("staff"), line: v.string() })),
  // The question that asks the customer for this price.
  askId: v.optional(v.id("customerAsks")),
  yes: v.optional(v.object({ at: v.number(), by: v.id("customers") })),
  no: v.optional(v.object({ at: v.number(), reason: v.optional(v.string()) })),
  // An Owner lets work start without the marks above.
  without: v.optional(v.object({ at: v.number(), by: v.id("staff"), reason: v.string() })),
});
