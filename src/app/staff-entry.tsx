import { getRouteApi, useMatch } from "@tanstack/react-router";
import { StaffWorkspace } from "@/features/tickets/staff-workspace";
import { TicketReplyDraftProvider } from "@/features/tickets/reply-drafts";
import { removePushDevice } from "@/features/tickets/adapters/inbox";
import { APP_PATHS, loginPathForRole } from "@/lib/app-routes";
import { useBackendClient, type BackendClient } from "./adapter";
import { useLeave, useSessionExpiry } from "./auth-store";
import { SessionBoundary } from "./session-boundary";
import type { WorkspacePart } from "./workspace-plan";
import { preloadStaffBoard } from "@/components/ticket-explorer";
import { preloadTicketDetail } from "@/features/tickets/ticket-detail-panel";

const route = getRouteApi("/staff");

/**
 * Ends this browser's notifications, for a member of staff who signs out. Never fails or hangs the sign-out.
 * A sign-in that the server ended needs nothing: it sends nothing any more.
 */
export const forgetAlerts = (client: BackendClient) => Promise.race([
  import("@/features/tickets/push-device").then(push => push.forgetDevice(endpoint => removePushDevice(client, endpoint))),
  new Promise(resolve => setTimeout(resolve, 2000)),
]).catch(() => undefined);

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
  const client = useBackendClient();
  const onExpired = useSessionExpiry(loginPathForRole("staff"));
  if (viewer?.kind !== "staff") return null;
  const onLogout = () => forgetAlerts(client).then(() => leave(loginPathForRole("staff")));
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
