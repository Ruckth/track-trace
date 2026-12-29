import { Toaster } from "sonner";

/**
 * Notifications on a neutral surface: severity shows in the coloured icon, not
 * the background. Message text, roles, timeouts and actions stay with callers.
 * Bottom centre, because the actions of a row are at its end. Beside an open Ticket the list ends
 * near the middle, so there they stand under the Ticket. They keep clear of the reply box, which tells its height.
 */
export function AppToaster({ theme }: { theme: "light" | "dark" }) {
  return <Toaster theme={theme} position="bottom-center" className="lg:[body:has(#staff-ticket-detail,#customer-ticket-detail)_&]:!left-[71%]"
    offset={{ bottom: "calc(var(--dock-height, 0px) + 1.5rem)" }} mobileOffset={{ bottom: "calc(var(--dock-height, 0px) + 1rem)" }} toastOptions={{
    classNames: {
      toast: "app-toast",
      title: "app-toast-title",
      description: "app-toast-description",
      actionButton: "app-toast-action",
      cancelButton: "app-toast-cancel",
      success: "app-toast-success",
      error: "app-toast-error",
      warning: "app-toast-warning",
      info: "app-toast-info",
    },
  }} />;
}
