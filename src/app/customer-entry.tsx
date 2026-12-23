import { getRouteApi } from "@tanstack/react-router";
import { CustomerPortal } from "@/features/tickets/customer-portal";
import { TicketReplyDraftProvider } from "@/features/tickets/reply-drafts";
import { loginPathForRole } from "@/lib/app-routes";
import { useLeave, useSessionExpiry } from "./auth-store";
import { SessionBoundary } from "./session-boundary";
import type { WorkspacePart } from "./workspace-preload";
import { preloadAnswerView } from "@/features/tickets/customer-ticket-dialog";
import { preloadTicketDetail } from "@/features/tickets/ticket-detail-panel";

const route = getRouteApi("/customer");

export function preloadParts(parts: WorkspacePart[]) {
  if (parts.includes("ticket")) void preloadTicketDetail();
  if (parts.includes("answer")) void preloadAnswerView();
}

/** Lazy customer chunk, independent of the staff board. */
export function CustomerEntry() {
  const { viewer } = route.useRouteContext();
  const leave = useLeave();
  const onExpired = useSessionExpiry(loginPathForRole("customer"));
  if (viewer?.kind !== "customer") return null;
  const onLogout = () => leave(loginPathForRole("customer"));
  return (
    <SessionBoundary key={viewer.customerId} onExpired={onExpired}>
      <TicketReplyDraftProvider>
        <CustomerPortal viewer={viewer} onLogout={onLogout} />
      </TicketReplyDraftProvider>
    </SessionBoundary>
  );
}
