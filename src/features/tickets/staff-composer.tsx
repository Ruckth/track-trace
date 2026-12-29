import type { DisposableTicketDraft } from "./draft";
import { TicketComposer } from "./ticket-composer-lazy";
import { Loading } from "@/components/ui/loading";
import { lazyWithPreload } from "@/lib/lazy-with-preload";
import type { Id } from "@convex/_generated/dataModel";

const CustomerFields = lazyWithPreload(() => import("@/features/customers/screens").then(module => module.CustomerFields));

export function SubmitTicket({ onSubmissionComplete, ...props }: {
  draftOwner: DisposableTicketDraft; active: boolean; onSubmissionComplete: (id?: Id<"tickets">) => void; onDiscard?: () => void;
}) {
  return <TicketComposer {...props} role="staff" onSubmitted={onSubmissionComplete}
    about={form => <CustomerFields {...form} fallback={<Loading className="min-h-[calc(var(--control)+1.5rem)]" />} />} />;
}
