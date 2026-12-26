import type { DisposableTicketDraft } from "./draft";
import type { Id } from "@convex/_generated/dataModel";
import { TicketComposer } from "./ticket-composer-lazy";

/** Both the direct form and the optional guide use the shared Ticket draft. */
export function CustomerTicketWizard(props: {
  draftOwner: DisposableTicketDraft; active: boolean; onSubmitted: (id?: Id<"tickets">) => void; onDiscard?: () => void;
}) {
  return <TicketComposer {...props} role="customer" />;
}
