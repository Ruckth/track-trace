import type { Id } from "@convex/_generated/dataModel";
import { TEMPLATE_SANDBOX } from "../../../shared/ticket-pages";
import { usePageAhead } from "./adapters/pages";

/** Loads the newest page while its Ticket is being read, so it opens at once. Nobody sees or hears this frame. */
export function PageAhead({ ticketId, pageId }: { ticketId: Id<"tickets">; pageId: Id<"ticketPages"> }) {
  const url = usePageAhead(ticketId, pageId);
  return url ? <iframe data-page-ahead title="" aria-hidden tabIndex={-1} src={url} sandbox={TEMPLATE_SANDBOX} referrerPolicy="no-referrer" className="hidden" /> : null;
}
