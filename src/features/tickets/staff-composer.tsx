import { useEffect } from "react";
import type { DisposableTicketDraft } from "./draft";
import { TicketComposer } from "./ticket-composer-lazy";
import { Loading } from "@/components/ui/loading";
import { forgetAbout } from "@/features/customers/ticket-about";
import { lazyWithPreload } from "@/lib/lazy-with-preload";
import type { Id } from "@convex/_generated/dataModel";

const CustomerFields = lazyWithPreload(() => import("@/features/customers/screens").then(module => module.CustomerFields));

export function SubmitTicket({ onSubmissionComplete, ...props }: {
  draftOwner: DisposableTicketDraft; active: boolean; onSubmissionComplete: (id?: Id<"tickets">) => void; onDiscard?: () => void;
}) {
  const { draftOwner, active } = props;
  // A customer alone is no draft: a window that is closed with nothing written keeps nobody for the next Ticket.
  useEffect(() => {
    if (active) return () => { if (!draftOwner.hasContent()) forgetAbout(draftOwner); };
  }, [active, draftOwner]);
  return <TicketComposer {...props} role="staff" onSubmitted={onSubmissionComplete}
    about={form => <CustomerFields {...form} fallback={<Loading className="min-h-[calc(var(--control)+1.5rem)]" />} />} />;
}
