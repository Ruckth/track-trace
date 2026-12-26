import { getRouteApi } from "@tanstack/react-router";
import { lazy, Suspense, useState } from "react";
import { CustomerPortal } from "@/features/tickets/customer-portal";
import { hasOutgoing } from "@/features/tickets/kept-outgoing";
import { TicketReplyDraftProvider } from "@/features/tickets/reply-drafts";
import { loginPathForRole } from "@/lib/app-routes";
import { useLeave, useSessionExpiry } from "./auth-store";
import { SessionBoundary } from "./session-boundary";
import type { WorkspacePart } from "./workspace-plan";
import { preloadAnswerView } from "@/features/tickets/customer-ticket-dialog";
import { preloadCustomerIssue } from "@/features/tickets/customer-issue-panel";

const route = getRouteApi("/customer");
const CustomerReport = lazy(() => import("@/features/reports/customer-report").then(module => ({ default: module.CustomerReport })));
const SendKept = lazy(() => import("@/features/tickets/chat/send-kept").then(module => ({ default: module.SendKept })));

export function preloadParts(parts: WorkspacePart[]) {
  if (parts.includes("ticket")) void preloadCustomerIssue();
  if (parts.includes("answer")) void preloadAnswerView();
}

/** Lazy customer chunk, independent of the staff board. */
export function CustomerEntry() {
  const { viewer } = route.useRouteContext();
  const leave = useLeave();
  // A page without a Ticket is a monthly report.
  const { ticket, page } = route.useSearch();
  const report = !ticket && page;
  const onExpired = useSessionExpiry(loginPathForRole("customer"));
  if (viewer?.kind !== "customer") return null;
  const onLogout = () => leave(loginPathForRole("customer"));
  return (
    <SessionBoundary key={viewer.customerId} onExpired={onExpired}>
      <TicketReplyDraftProvider person={viewer.customerId}>
        <KeptMessages person={viewer.customerId} />
        {report ? <Suspense><CustomerReport id={report} /></Suspense> : <CustomerPortal viewer={viewer} onLogout={onLogout} />}
      </TicketReplyDraftProvider>
    </SessionBoundary>
  );
}

/** Before a reload something was on its way: it goes on, whatever is open now. */
function KeptMessages({ person }: { person: string }) {
  const [any] = useState(() => hasOutgoing(person));
  return any && <Suspense><SendKept /></Suspense>;
}
