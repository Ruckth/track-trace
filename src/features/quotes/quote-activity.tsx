import { useCopy } from "@/lib/i18n";
import type { TicketEvent } from "@/lib/types";
import { baht } from "../../../shared/page-templates/client/sums";
import { quoteHistoryCopy } from "./history-copy";
import { quoteStaffCopy } from "./staff-copy";

/** What one price step did, read from the steps before and after it. */
function step(words: (typeof quoteHistoryCopy)["en"], before: TicketEvent["before"], after: TicketEvent["after"]) {
  const old = before?.quote, now = after?.quote;
  if (!now) return undefined;
  if (now.without && !old?.without) return words.without(now.without.reason);
  if (now.price && old?.price?.at !== now.price.at) return `${words.price(now.price.baht ? baht(now.price.baht * 100) : words.free, now.price.days)} · ${now.price.gets}`;
  if (now.change && !old?.change) return words.change(now.change.line);
  if (now.ok && !old?.ok) return words.ok;
  if (now.yes && !old?.yes) return words.yes;
  if (now.no && !old?.no) return now.no.reason ? `${words.no}: ${now.no.reason}` : words.no;
  if (now.askId && old?.askId !== now.askId) return words.sent;
  return undefined;
}

export function QuoteActivity({ event }: { event: TicketEvent }) {
  const words = useCopy(quoteHistoryCopy), kinds = useCopy(quoteStaffCopy);
  const action = event.action as "kind_changed" | "kind_undone" | "quote_changed" | "quote_undone";
  const kind = event.after?.kind;
  const line = action === "quote_changed" ? step(words, event.before, event.after) ?? words[action]
    : action === "kind_changed" && kind ? `${words[action]} · ${kinds[kind]}` : words[action];
  return <span className="font-medium text-foreground [overflow-wrap:anywhere]">{line}</span>;
}
