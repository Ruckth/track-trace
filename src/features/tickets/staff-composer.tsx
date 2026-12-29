import type { DisposableTicketDraft } from "./draft";
import { TicketComposer } from "./ticket-composer-lazy";
import type { Id } from "@convex/_generated/dataModel";

export function SubmitTicket({ onSubmissionComplete, ...props }: {
  draftOwner: DisposableTicketDraft; active: boolean; onSubmissionComplete: (id?: Id<"tickets">) => void; onDiscard?: () => void;
}) {
  return <TicketComposer {...props} role="staff" onSubmitted={onSubmissionComplete} />;
}
