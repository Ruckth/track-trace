import { getRouteApi, useMatch } from "@tanstack/react-router";
import { StaffWorkspace } from "@/features/tickets/staff-workspace";
import { TicketReplyDraftProvider } from "@/features/tickets/reply-drafts";
import { APP_PATHS, loginPathForRole } from "@/lib/app-routes";
import { useLeave, useSessionExpiry } from "./auth-store";
import { SessionBoundary } from "./session-boundary";
import type { WorkspacePart } from "./workspace-plan";
import { preloadStaffBoard } from "@/components/ticket-explorer";
import { preloadTicketDetail } from "@/features/tickets/ticket-detail-panel";

const route = getRouteApi("/staff");

export function preloadParts(parts: WorkspacePart[]) {
  if (parts.includes("board")) void preloadStaffBoard();
  if (parts.includes("ticket")) void preloadTicketDetail();
}

/** Lazy staff chunk: the board and drag-and-drop never load for customers. */
export function StaffEntry() {
  const { viewer } = route.useRouteContext();
  const navigate = route.useNavigate();
  const t3Settings = useMatch({ from: "/staff/settings/t3", shouldThrow: false }) !== undefined;
  const lineSettings = useMatch({ from: "/staff/settings/line", shouldThrow: false });
  const shop = useMatch({ from: "/staff/shop", shouldThrow: false }) !== undefined;
  const leave = useLeave();
  const onExpired = useSessionExpiry(loginPathForRole("staff"));
  if (viewer?.kind !== "staff") return null;
  const onLogout = () => leave(loginPathForRole("staff"));
  return (
    <SessionBoundary key={viewer.staffId} onExpired={onExpired}>
      <TicketReplyDraftProvider person={viewer.staffId}>
        <StaffWorkspace viewer={viewer} onLogout={onLogout} t3Settings={t3Settings}
          lineSettings={lineSettings?.search}
          onLineSettings={(open, bot) => {
            if (open) void navigate({ to: APP_PATHS.staffLineSettings, search: previous => ({ ...previous, bot }), state: true, resetScroll: false });
            else void navigate({ to: APP_PATHS.staffHome, search: true, state: true, resetScroll: false });
          }}
          onT3Settings={open => void navigate({ to: open ? APP_PATHS.staffT3Settings : APP_PATHS.staffHome, search: true, state: true, resetScroll: false })}
          shop={shop} onShop={open => void navigate({ to: open ? APP_PATHS.staffShop : APP_PATHS.staffHome, search: true, state: true, resetScroll: false })} />
      </TicketReplyDraftProvider>
    </SessionBoundary>
  );
}
